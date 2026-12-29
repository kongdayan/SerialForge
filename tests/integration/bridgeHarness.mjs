import { duplexPair } from 'node:stream';
import WebSocket from 'ws';
import { createBridgeServer } from '../../tools/bridge/ws-serial-bridge.mjs';

export const origin = 'http://localhost:5173';
/** @param {boolean} [allowObservers]
 * @param {(settings: object, onData: (bytes: Uint8Array) => void, onFault: () => void) => object} [backend]
 */
export async function startBridge(allowObservers = true, backend) {
  return createBridgeServer({ token: 'test-token', port: 0, mock: true, allowObservers, backend, listen: false });
}

// Restricted runners can forbid listen(2). Keep the same ws client, HTTP
// upgrade and frame parser, replacing only the underlying TCP byte stream.
export function clientClass(bridge, from = origin) {
  function createConnection() {
    const [client, server] = duplexPair();
    bridge.server.emit('connection', server);
    return client;
  }
  return class extends WebSocket {
    constructor(url) {
      super(url, { origin: from, createConnection: bridge.port ? undefined : createConnection });
    }
  };
}
