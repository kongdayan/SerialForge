export type TransportKind = 'web-serial' | 'web-usb' | 'web-ble' | 'websocket' | 'simulator' | 'replay';
export type BaudChangeMode = 'unsupported' | 'reopen' | 'in-place';
export interface TransportCapabilities {
  baudChangeMode: BaudChangeMode;
  canControlSignals: boolean;
  canReadSignals: boolean;
  supportsRawBinary: boolean;
  configuredChunkBytes: number | null;
  verifiedChunkBytes: number | null;
  negotiatedMtu: number | null;
}
export interface SerialOpenOptions {
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'even' | 'odd';
  flowControl: 'none' | 'hardware';
  bufferSize: number;
}
export const serialDefaults: SerialOpenOptions = {
  baudRate: 115200,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  flowControl: 'none',
  bufferSize: 1048576,
};
export interface TransportConnectOptions extends Partial<SerialOpenOptions> {
  sessionEpoch?: number;
}
export interface RawRxChunk {
  sessionEpoch: number;
  bytes: Uint8Array;
  hostRxTimeUs: number;
}
export type TransportLifecycleState = 'disconnected' | 'connecting' | 'connected' | 'closing' | 'fault';
export type Signals = SerialOutputSignals & { dtr?: boolean; rts?: boolean; brk?: boolean };
export interface TransportErrorEvent {
  message: string;
  sessionEpoch: number;
}
export interface ITransportAdapter {
  readonly id: string;
  readonly kind: TransportKind;
  readonly readOnly?: boolean;
  readonly label: string;
  readonly capabilities: TransportCapabilities;
  connect(options: TransportConnectOptions): Promise<void>;
  disconnect(): Promise<void>;
  write(payload: Uint8Array, signal?: AbortSignal): Promise<void>;
  changeBaudRate?(baudRate: number): Promise<void>;
  setSignals?(signals: Signals): Promise<void>;
  getSignals?(): Promise<{ cts: boolean; dsr: boolean; dcd: boolean; ri: boolean }>;
  detachNativePort?(): Promise<SerialPort | null>;
  reattachNativePort?(port: SerialPort, options: TransportConnectOptions): Promise<void>;
  onChunk(cb: (chunk: RawRxChunk) => void): () => void;
  onStateChange(cb: (state: TransportLifecycleState) => void): () => void;
  onRecoverableError(cb: (err: TransportErrorEvent) => void): () => void;
}
export const nowUs = () => Math.round((performance.timeOrigin + performance.now()) * 1000);
function eventBus<T>() {
  const listeners = new Set<(arg: T) => void>();
  return {
    subscribe: (cb: (arg: T) => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    emit: (arg: T) => listeners.forEach((cb) => cb(arg)),
  };
}
export abstract class TransportBase {
  protected epoch = 0;
  state: TransportLifecycleState = 'disconnected';
  private chunks = eventBus<RawRxChunk>();
  private states = eventBus<TransportLifecycleState>();
  private errors = eventBus<TransportErrorEvent>();
  onChunk = this.chunks.subscribe;
  onStateChange = this.states.subscribe;
  onRecoverableError = this.errors.subscribe;
  protected transition(state: TransportLifecycleState) {
    this.state = state;
    this.states.emit(state);
  }
  protected receive(bytes: Uint8Array, hostRxTimeUs = nowUs()) {
    this.chunks.emit({ bytes, sessionEpoch: this.epoch, hostRxTimeUs });
  }
  protected report(error: unknown) {
    this.errors.emit({
      message: error instanceof Error ? error.message : String(error),
      sessionEpoch: this.epoch,
    });
  }
}
