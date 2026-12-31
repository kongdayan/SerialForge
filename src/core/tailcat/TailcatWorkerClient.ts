import { siteTailcatAssetBaseUrl } from '../../lib/routes';

export const OFFLINE_MESSAGE = '离线单文件版不包含 Tailcat 远程分享模块，请使用在线版打开或发起实时分享';
export interface ListenerInfo {
  serverId: number;
  addr: string;
  regionId: number;
  regionCode: string;
}
export type BackendEvent =
  | { type: 'accept'; serverId: number; connId: number; peer: string }
  | { type: 'data'; connId: number; bytes: Uint8Array }
  | { type: 'closed'; connId: number; error?: string }
  | { type: 'fatal'; error: string };

export interface ITailcatTransportBackend {
  init(): Promise<void>;
  validateAddr(addr: string): Promise<string>;
  listen(maxClients: number): Promise<ListenerInfo>;
  dial(addr: string): Promise<{ connId: number }>;
  write(connId: number, bytes: Uint8Array): Promise<void>;
  closeConn(connId: number): void;
  kickPeer(serverId: number, connId: number, ban: boolean): void;
  closeServer(serverId: number): void;
  dispose(): void;
}
type Sink = (event: BackendEvent) => void;
type Factory = (emit: Sink) => ITailcatTransportBackend;
let testFactory: Factory | undefined;
export function setTailcatBackendFactoryForTests(factory?: Factory) {
  testFactory = factory;
}
export function createTailcatBackend(emit: Sink) {
  if (__SERIALFORGE_SINGLEFILE__) throw Error(OFFLINE_MESSAGE);
  return testFactory ? testFactory(emit) : new BrowserTailcatWorkerBackend(emit);
}

export class BrowserTailcatWorkerBackend implements ITailcatTransportBackend {
  private worker?: Worker;
  private next = 0;
  private disposed = false;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  constructor(private emit: Sink) {}
  async init() {
    const { emit } = this;
    if (__SERIALFORGE_SINGLEFILE__) throw Error(OFFLINE_MESSAGE);
    const { default: TailcatWorker } = await import('../../workers/tailcat.worker?worker&inline');
    if (this.disposed) throw Error('链路已关闭');
    this.worker = new TailcatWorker();
    this.worker.onmessage = ({ data }) => {
      if (data.type !== 'reply') return emit(data);
      const call = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.error) call?.reject(Error(data.error));
      else call?.resolve(data.result);
    };
    this.worker.onerror = () => {
      this.dispose();
      emit({ type: 'fatal', error: 'Tailcat 引擎运行异常' });
    };
    return this.rpc<void>('init', { assetBaseUrl: siteTailcatAssetBaseUrl(window.location) });
  }
  private rpc<T>(type: string, args: object = {}): Promise<T> {
    if (this.disposed) return Promise.reject(Error('链路已关闭'));
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject });
      try {
        this.worker!.postMessage({ type, id, ...args });
      } catch (e) {
        this.pending.delete(id);
        reject(e);
      }
    });
  }
  validateAddr(addr: string) {
    return this.rpc<string>('validateAddr', { addr });
  }
  listen(maxClients: number) {
    return this.rpc<ListenerInfo>('listen', { maxClients });
  }
  dial(addr: string) {
    return this.rpc<{ connId: number }>('dial', { addr });
  }
  write(connId: number, bytes: Uint8Array) {
    return this.rpc<void>('write', { connId, bytes });
  }
  closeConn(connId: number) {
    this.worker!.postMessage({ type: 'closeConn', connId });
  }
  kickPeer(serverId: number, connId: number, ban: boolean) {
    this.worker!.postMessage({ type: 'kickPeer', serverId, connId, ban });
  }
  closeServer(serverId: number) {
    this.worker!.postMessage({ type: 'closeServer', serverId });
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.worker?.terminate();
    for (const call of this.pending.values()) call.reject(Error('链路已关闭'));
    this.pending.clear();
  }
}
