import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { WebSocket, WebSocketServer } from 'ws';

const WINDOW = 65536;

function openMock(onData) {
  const lines = { cts: false, dsr: false, dcd: false, ri: false };
  return {
    async write(bytes) {
      onData(bytes);
    },
    async set({ dtr, rts }) {
      if (dtr !== undefined) lines.dsr = dtr;
      if (rts !== undefined) lines.cts = rts;
    },
    async get() {
      return { ...lines };
    },
    async close() {},
  };
}

async function openSerial(path, settings, onData, onFault) {
  let SerialPort;
  try {
    ({ SerialPort } = await import('serialport'));
  } catch {
    throw Error('Install serialport or use --mock');
  }
  const { baudRate, dataBits, stopBits, parity, flowControl } = settings;
  const port = new SerialPort({
    path,
    baudRate,
    dataBits,
    stopBits,
    parity,
    rtscts: flowControl === 'hardware',
    autoOpen: false,
  });
  const call = (method, ...args) =>
    new Promise((resolve, reject) =>
      port[method](...args, (error, result) => (error ? reject(error) : resolve(result))),
    );
  let closing = false;
  let outputs = { dtr: false, rts: false, brk: false };
  port.on('error', onFault);
  port.on('close', () => {
    if (!closing) onFault();
  });
  await call('open');
  port.on('data', onData);
  return {
    async write(bytes) {
      await call('write', bytes);
      await call('drain');
    },
    async set(signals) {
      if (flowControl === 'hardware' && signals.rts !== undefined)
        throw Error('RTS owned by hardware flow control');
      const next = { ...outputs, ...signals };
      if (flowControl === 'hardware') delete next.rts;
      await call('set', next);
      outputs = next;
    },
    async get() {
      const { cts, dsr, dcd, ri } = await call('get');
      return { cts: !!cts, dsr: !!dsr, dcd: !!dcd, ri: !!ri };
    },
    async close() {
      closing = true;
      port.off('data', onData);
      if (port.isOpen) await call('close');
    },
  };
}
function validateSerial(s) {
  if (
    !s ||
    !Number.isInteger(s.baudRate) ||
    s.baudRate < 1 ||
    s.baudRate > 12000000 ||
    ![7, 8].includes(s.dataBits) ||
    ![1, 2].includes(s.stopBits) ||
    !['none', 'odd', 'even'].includes(s.parity) ||
    !['none', 'hardware'].includes(s.flowControl)
  )
    throw Error('Invalid serial options');
}

// One server owns one configured physical path. The client cannot supply a path.
export async function createBridgeServer({
  host = '127.0.0.1',
  port = 8787,
  token = randomBytes(24).toString('base64url'),
  allowOrigin = ['http://localhost:5173'],
  allowObservers = false,
  mock = false,
  path = '',
  backend = undefined,
  listen = true,
} = {}) {
  if (!token || typeof token !== 'string') throw Error('Pairing token required');
  if (!mock && !path && !backend) throw Error('Specify --path or --mock');
  const origins = new Set([allowOrigin].flat());
  const server = createServer((_, res) => res.writeHead(404).end());
  const wss = new WebSocketServer({
    server,
    maxPayload: WINDOW,
    perMessageDeflate: false,
    verifyClient: ({ origin }) => !!origin && origins.has(origin),
  });
  const clients = new Set();
  let writer, uart;
  // Serialize ownership changes with physical writes, including abrupt peer exits.
  let tail = Promise.resolve();
  function schedule(task) {
    tail = tail.then(task).catch(() => fault('UART I/O failed'));
  }
  function fault(reason) {
    for (const peer of clients) if (peer.open || peer === writer) peer.fail(reason);
  }
  function broadcast(bytes) {
    if (!bytes.length) return;
    for (const peer of clients) {
      if (!peer.open || peer.socket.readyState !== WebSocket.OPEN) continue;
      if (peer.rx < bytes.length || peer.socket.bufferedAmount + bytes.length > WINDOW * 2) {
        peer.fail('RX backpressure: FLOW_CREDIT exhausted');
        continue;
      }
      peer.rx -= bytes.length;
      peer.socket.send(bytes, { binary: true });
    }
  }
  async function release(peer) {
    peer.open = false;
    if (peer !== writer) return;
    writer = undefined;
    for (const observer of clients) if (observer.open) observer.fail('Writer closed');
    const active = uart;
    uart = undefined;
    await active?.close();
  }
  wss.on('connection', (socket) => {
    socket.on('error', () => socket.terminate());
    if (clients.size >= 16) return socket.close(1013);
    const send = (type, requestId, fields = {}) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > WINDOW * 2) return socket.terminate();
      socket.send(JSON.stringify({ type, requestId, ...fields }));
    };
    const peer = {
      socket,
      open: false,
      authenticated: false,
      rx: 0,
      tx: 0,
      fail(message, requestId = null) {
        peer.open = false;
        send('ERROR', requestId, { message });
        socket.close(1008);
      },
    };
    clients.add(peer);
    const deadline = setTimeout(() => peer.fail('Pairing timeout'), 10000);
    socket.on('close', () => {
      peer.open = false;
      clearTimeout(deadline);
      clients.delete(peer);
      schedule(() => release(peer));
    });
    async function control(msg) {
      const { type, requestId, bytes, signals } = msg;
      if (typeof requestId !== 'string' || !requestId || requestId.length > 64)
        throw Error('Invalid requestId');
      if (!peer.authenticated) {
        if (type !== 'HELLO' || msg.protocolVersion !== 1 || msg.token !== token)
          throw Error('Authentication failed');
        peer.authenticated = true;
        return send('CAPABILITIES', requestId, { protocolVersion: 1, allowObservers, windowBytes: WINDOW });
      }
      if (type === 'OPEN' && !peer.open) {
        if (typeof msg.readOnly !== 'boolean' || !Number.isInteger(bytes) || bytes < 1 || bytes > WINDOW)
          throw Error('Invalid OPEN');
        if (msg.readOnly) {
          if (!allowObservers || !writer?.open)
            throw Error('Read-only observer requires active writer and --allow-observers');
        } else {
          if (writer) throw Error('Exclusive writer already connected');
          validateSerial(msg.serialOptions);
          writer = peer;
          // A backend can still fire a late event after close. Never pass it
          // to another writer or to that writer's observers.
          const onFault = () => {
            if (writer === peer) fault('UART disconnected');
          };
          const onData = (bytes) => {
            if (writer === peer && peer.open) broadcast(bytes);
          };
          uart = backend
            ? await backend(msg.serialOptions, onData, onFault)
            : mock
              ? openMock(onData)
              : await openSerial(path, msg.serialOptions, onData, onFault);
          peer.tx = WINDOW;
        }
        clearTimeout(deadline);
        peer.open = true;
        peer.rx = bytes;
        return send('OPENED', requestId, { readOnly: msg.readOnly, bytes: peer.tx });
      }
      if (!peer.open) throw Error('Port is not open');
      switch (type) {
        case 'SET_SIGNALS':
          if (peer !== writer) throw Error('Read-only observer');
          if (
            !signals ||
            !Object.keys(signals).length ||
            !Object.entries(signals).every(
              ([key, value]) => ['dtr', 'rts', 'brk'].includes(key) && typeof value === 'boolean',
            )
          )
            throw Error('Invalid signals');
          await uart.set(signals);
          return send(type, requestId);
        case 'GET_SIGNALS':
          return send(type, requestId, { signals: await uart.get() });
        case 'FLOW_CREDIT':
          if (!Number.isInteger(bytes) || bytes <= 0 || peer.rx + bytes > WINDOW)
            throw Error('Invalid FLOW_CREDIT');
          peer.rx += bytes;
          return;
        case 'CLOSE':
          await release(peer);
          send('CLOSED', requestId);
          return socket.close(1000);
        default:
          throw Error('Unknown control');
      }
    }
    let queued = 0,
      queuedBytes = 0,
      seq = 0;
    socket.on('message', (data, binary) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (++queued > 256 || (queuedBytes += data.length) > 2 * WINDOW || (!binary && data.length > 4096))
        return peer.fail('Input backpressure');
      if (binary) {
        if (!peer.open || peer !== writer) return peer.fail('Exclusive writer required');
        if (!data.length || data.length > peer.tx) return peer.fail('TX FLOW_CREDIT exhausted');
        peer.tx -= data.length;
      }
      schedule(async () => {
        let msg;
        try {
          if (socket.readyState !== WebSocket.OPEN) return;
          if (binary) {
            await uart.write(data);
            peer.tx += data.length;
            send('FLOW_CREDIT', 'server-' + ++seq, { bytes: data.length });
          } else {
            msg = JSON.parse(data.toString());
            await control(msg);
          }
        } catch (e) {
          peer.fail(e instanceof SyntaxError ? 'Invalid JSON' : e.message, msg?.requestId);
        } finally {
          queued--;
          queuedBytes -= data.length;
        }
      });
    });
  });
  if (listen) {
    await new Promise((resolve, reject) => {
      wss.once('error', reject);
      server.listen(port, host, resolve);
    });
  }
  return {
    server,
    wss,
    token,
    port: server.address()?.port,
    async close() {
      for (const peer of clients) peer.socket.terminate();
      await new Promise((resolve) => wss.close(resolve));
      if (server.listening) await new Promise((resolve) => server.close(resolve));
      await tail;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      host: { type: 'string' },
      port: { type: 'string' },
      path: { type: 'string' },
      mock: { type: 'boolean' },
      token: { type: 'string' },
      'allow-origin': { type: 'string', multiple: true },
      'allow-observers': { type: 'boolean' },
    },
  });
  const bridge = await createBridgeServer({
    ...values,
    port: Number(values.port ?? 8787),
    allowOrigin: values['allow-origin'],
    allowObservers: values['allow-observers'],
  });
  console.log('SerialForge listening on port', bridge.port);
  if (values.token === undefined) console.log('Session pairing token:', bridge.token);
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void bridge.close());
}
