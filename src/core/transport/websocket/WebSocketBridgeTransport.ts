import {
  TransportBase,
  serialDefaults,
  type ITransportAdapter,
  type Signals,
  type TransportConnectOptions,
} from '../types';

export interface BridgeOptions {
  url: string;
  protocol: 'sforge-v1' | 'raw';
  token: string;
  readOnly: boolean;
  maxBufferedAmount: number;
}
type Control = {
  type: string;
  requestId: string;
  message?: string;
  protocolVersion?: number;
  bytes?: number;
  signals?: { cts: boolean; dsr: boolean; dcd: boolean; ri: boolean };
};
const windowBytes = 65536;
const timeoutMs = 5000;
export function checkBridgeUrl(url: string, protocol = globalThis.location?.protocol) {
  const target = new URL(url);
  if (!['ws:', 'wss:'].includes(target.protocol) || target.username || target.password || target.hash)
    throw Error('请输入有效的 ws:// 或 wss:// 地址');
  if (
    protocol === 'https:' &&
    target.protocol === 'ws:' &&
    !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(target.hostname)
  )
    throw Error('HTTPS 混合内容 (Mixed Content)：局域网请使用 wss://，本机可使用 ws://127.0.0.1');
  return target.href;
}

export class WebSocketBridgeTransport extends TransportBase implements ITransportAdapter {
  readonly id = 'websocket';
  readonly kind = 'websocket';
  readonly options: BridgeOptions;
  get label() {
    return 'WebSocket · ' + this.options.protocol + (this.readOnly ? ' · 只读' : '');
  }
  get readOnly() {
    return this.options.readOnly;
  }
  get capabilities() {
    const bridge = this.options.protocol === 'sforge-v1';
    return {
      baudChangeMode: bridge ? 'reopen' : 'unsupported',
      canControlSignals: bridge && !this.readOnly,
      canReadSignals: bridge,
      supportsRawBinary: true,
      configuredChunkBytes: null,
      verifiedChunkBytes: null,
      negotiatedMtu: null,
    } as const;
  }
  private socket?: WebSocket;
  private sequence = 0;
  private credit = 0;
  private pending = new Map<string, { accept: (msg: Control) => void; reject: (error: Error) => void }>();
  constructor(options: Partial<BridgeOptions> = {}) {
    super();
    this.options = {
      url: 'ws://127.0.0.1:8787',
      protocol: 'sforge-v1',
      token: '',
      readOnly: false,
      maxBufferedAmount: 262144,
      ...options,
    };
  }
  private send(data: string | ArrayBuffer) {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) throw Error('WebSocket 未连接');
    const length = typeof data === 'string' ? new TextEncoder().encode(data).length : data.byteLength;
    if (socket.bufferedAmount + length > this.options.maxBufferedAmount)
      throw Error('WebSocket 背压：bufferedAmount 超限');
    socket.send(data);
  }
  private request(type: string, expected: string, fields: object = {}) {
    const requestId = String(++this.sequence);
    return new Promise<Control>((resolve, reject) => {
      if (this.pending.size >= 32) return reject(Error('控制队列已满'));
      const done = () => {
        clearTimeout(timer);
        this.pending.delete(requestId);
      };
      const timer = setTimeout(() => {
        done();
        reject(Error(type + ' 请求超时'));
      }, timeoutMs);
      this.pending.set(requestId, {
        reject: (e) => {
          done();
          reject(e);
        },
        accept: (msg) => {
          done();
          if (msg.type === expected) resolve(msg);
          else reject(Error(msg.type === 'ERROR' ? msg.message : '桥接响应不匹配'));
        },
      });
      try {
        this.send(JSON.stringify({ type, requestId, ...fields }));
      } catch (e) {
        done();
        reject(e);
      }
    });
  }
  private message(data: unknown) {
    const raw = this.options.protocol === 'raw';
    if (data instanceof ArrayBuffer) {
      if (this.state !== 'connected') return;
      this.receive(new Uint8Array(data));
      if (!raw && data.byteLength)
        this.send(
          JSON.stringify({ type: 'FLOW_CREDIT', requestId: String(++this.sequence), bytes: data.byteLength }),
        );
      return;
    }
    if (typeof data !== 'string' || raw) throw Error('UART 仅接受二进制帧');
    const msg: Control = JSON.parse(data);
    if (msg.type === 'FLOW_CREDIT') {
      const n = msg.bytes ?? 0;
      if (!Number.isSafeInteger(n) || n <= 0 || this.credit + n > windowBytes)
        throw Error('无效 FLOW_CREDIT');
      this.credit += n;
    } else if (this.pending.has(msg.requestId)) this.pending.get(msg.requestId)!.accept(msg);
    else if (msg.type === 'ERROR') throw Error(msg.message || '桥接失败');
  }
  private clear(error: Error) {
    const socket = this.socket;
    this.socket = undefined;
    this.pending.forEach((p) => p.reject(error));
    socket?.close();
  }
  async connect({ sessionEpoch = this.epoch + 1, ...settings }: TransportConnectOptions = {}) {
    if (this.state !== 'disconnected') throw Error('请先断开 WebSocket');
    this.epoch = sessionEpoch;
    this.transition('connecting');
    this.credit = 0;
    try {
      const { url, protocol, token, readOnly } = this.options;
      const socket = new WebSocket(checkBridgeUrl(url));
      this.socket = socket;
      socket.binaryType = 'arraybuffer';
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => fail(Error('WebSocket 连接超时')), timeoutMs);
        const fail = (error: Error) => {
          clearTimeout(timer);
          if (this.socket !== socket) return;
          reject(error);
          this.clear(error);
          if (this.state === 'connected') {
            this.report(error);
            this.transition('fault');
          }
        };
        socket.onopen = () => {
          clearTimeout(timer);
          resolve();
        };
        socket.onclose = socket.onerror = () =>
          fail(Error('WebSocket 连接中断，请检查 Origin、证书和本地网络访问权限'));
        socket.onmessage = (event) => {
          if (this.socket !== socket) return;
          try {
            this.message(event.data);
          } catch (e) {
            fail(e instanceof Error ? e : Error('桥接协议错误'));
          }
        };
      });
      if (protocol === 'sforge-v1') {
        const hello = await this.request('HELLO', 'CAPABILITIES', { protocolVersion: 1, token });
        if (hello.protocolVersion !== 1) throw Error('桥接协议版本不匹配');
        const opened = await this.request('OPEN', 'OPENED', {
          serialOptions: { ...serialDefaults, ...settings },
          readOnly,
          bytes: windowBytes,
        });
        this.credit = opened.bytes ?? 0;
        if (!Number.isSafeInteger(this.credit) || this.credit < 0 || this.credit > windowBytes)
          throw Error('无效发送窗口');
      }
      if (socket !== this.socket) throw Error('WebSocket 已关闭');
      this.transition('connected');
    } catch (e) {
      this.clear(Error('连接失败'));
      this.transition('disconnected');
      throw e;
    }
  }
  async write(bytes: Uint8Array, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.state !== 'connected' || this.readOnly) throw Error('WebSocket 未连接或只读');
    const bridge = this.options.protocol === 'sforge-v1';
    if (bridge && bytes.length > this.credit) throw Error('WebSocket 背压：FLOW_CREDIT 不足');
    if (!bytes.length) return;
    this.send(bytes.slice().buffer);
    if (bridge) this.credit -= bytes.length;
  }
  async setSignals(s: Signals) {
    if (!this.capabilities.canControlSignals || this.state !== 'connected')
      throw Error('只读或不支持信号控制');
    await this.request('SET_SIGNALS', 'SET_SIGNALS', {
      signals: {
        dtr: s.dtr ?? s.dataTerminalReady,
        rts: s.rts ?? s.requestToSend,
        brk: s.brk ?? s.break,
      },
    });
  }
  async getSignals() {
    if (!this.capabilities.canReadSignals || this.state !== 'connected') throw Error('不支持信号读取');
    const { signals } = await this.request('GET_SIGNALS', 'GET_SIGNALS');
    if (!signals) throw Error('未返回信号状态');
    return signals;
  }
  async disconnect() {
    const graceful = this.state === 'connected' && this.options.protocol === 'sforge-v1';
    this.transition('closing');
    try {
      if (graceful) await this.request('CLOSE', 'CLOSED');
    } finally {
      this.clear(Error('WebSocket 已关闭'));
      this.transition('disconnected');
    }
  }
}
