import './vendor/wasm_exec.js';
import type { ListenerInfo } from '../core/tailcat/TailcatWorkerClient';

interface Bridge {
  validateAddr(addr: string): string;
  listen(options: { maxClients: number }): Promise<ListenerInfo>;
  dial(options: { addr: string; port: number }): Promise<{ connId: number }>;
  connRead(id: number): Promise<Uint8Array<ArrayBuffer> | null>;
  connWrite(id: number, bytes: Uint8Array): Promise<void>;
  connClose(id: number): void;
  kickPeer(serverId: number, id: number, ban: boolean): void;
  serverClose(id: number): void;
}
const scope = self as unknown as DedicatedWorkerGlobalScope & {
  Go: new () => { importObject: WebAssembly.Imports; run(instance: WebAssembly.Instance): Promise<void> };
  __serialforgeTailcat: Bridge;
  __onTailcatWasmReady: () => void;
  __onTailcatAccept: (serverId: number, connId: number, peer: string) => void;
};
async function init(assetBaseUrl: string) {
  const response = await fetch(new URL('tailcat.wasm.gz', assetBaseUrl).href);
  if (!response.ok || !response.body) throw Error('无法加载 Tailcat WASM');
  const bytes = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const go = new scope.Go();
  const result = await WebAssembly.instantiate(bytes, go.importObject);
  await new Promise<void>((resolve, reject) => {
    let ready = false;
    scope.__onTailcatWasmReady = () => {
      ready = true;
      resolve();
    };
    const stopped = () => {
      const error = 'Tailcat 引擎已退出';
      if (ready) scope.postMessage({ type: 'fatal', error });
      else reject(Error(error));
    };
    void go.run(result.instance).then(stopped, stopped);
  });
}
async function readLoop(connId: number) {
  const api = scope.__serialforgeTailcat;
  let error: string | undefined;
  try {
    for (;;) {
      const bytes = await api.connRead(connId);
      if (!bytes) break;
      scope.postMessage({ type: 'data', connId, bytes }, [bytes.buffer]);
    }
  } catch {
    error = '远程读取中断';
  } finally {
    api.connClose(connId);
    scope.postMessage({ type: 'closed', connId, error });
  }
}
scope.__onTailcatAccept = (serverId, connId, peer) => {
  scope.postMessage({ type: 'accept', serverId, connId, peer });
  void readLoop(connId);
};
scope.onmessage = async ({ data: m }) => {
  const api = scope.__serialforgeTailcat;
  let result;
  try {
    switch (m.type) {
      case 'init':
        await init(m.assetBaseUrl);
        break;
      case 'validateAddr':
        result = api.validateAddr(m.addr);
        break;
      case 'listen':
        result = await api.listen({ maxClients: m.maxClients });
        break;
      case 'dial':
        result = await api.dial({ addr: m.addr, port: 1 });
        break;
      case 'write':
        await api.connWrite(m.connId, m.bytes);
        break;
      case 'closeConn':
        return api.connClose(m.connId);
      case 'kickPeer':
        return api.kickPeer(m.serverId, m.connId, m.ban);
      case 'closeServer':
        return api.serverClose(m.serverId);
      default:
        throw Error('未知操作');
    }
    scope.postMessage({ type: 'reply', id: m.id, result });
    if (result && typeof result === 'object' && 'connId' in result) void readLoop(result.connId);
  } catch (e) {
    scope.postMessage({
      type: 'reply',
      id: m.id,
      error: e instanceof Error ? e.message : 'Tailcat 操作失败',
    });
  }
};
