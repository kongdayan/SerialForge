import type { SessionRuntime } from './SessionRuntime';

export class TransparentBridge {
  state: 'idle' | 'running' | 'paused' = 'idle';
  diagnostic = '';
  private unsubscribe: (() => void)[] = [];
  private controller?: AbortController;
  private endpoints: SessionRuntime[] = [];
  constructor(
    private readonly maxDepth = 32,
    private readonly maxBytes = 65536,
  ) {}

  includes(runtime: SessionRuntime) {
    return this.endpoints.includes(runtime);
  }

  start(a: SessionRuntime, b: SessionRuntime) {
    if (this.state === 'running') throw Error('已有透明桥接');
    if (
      a === b ||
      a.transport === b.transport ||
      [a, b].some((r) => r.state !== 'connected' || r.readOnly || r.probing || r.bridging)
    )
      throw Error('请选择两个不同且可写的已连接会话');
    this.stop();
    this.endpoints = [a, b];
    a.bridging = b.bridging = true;
    this.state = 'running';
    this.controller = new AbortController();
    const { signal } = this.controller;
    const trip = (message: string) => {
      if (signal.aborted) return;
      this.stop();
      this.state = 'paused';
      this.diagnostic = '透明桥接已暂停 · ' + message;
    };
    // Only observe RX. Repeated, identical, alternating RX on both sides
    // indicates two echoing devices, even if neither TX queue is full.
    let last: { from: SessionRuntime; bytes: Uint8Array; time: number } | undefined;
    let repeats = 0;
    const link = (from: SessionRuntime, to: SessionRuntime) => {
      const epoch = from.sessionEpoch;
      const queue: Uint8Array[] = [];
      let pending = 0;
      // Submit one transfer at a time. Even a zero-delay scheduler must
      // observe a failed write before it can start another bridge frame.
      const drain = async () => {
        try {
          while (queue.length && !signal.aborted) {
            const bytes = queue[0]!;
            await to.forward(bytes, signal);
            pending -= bytes.length;
            queue.shift();
          }
        } catch (e) {
          trip('写入失败 · ' + String(e));
        }
      };
      this.unsubscribe.push(
        from.transport.onStateChange((state) => {
          if (state !== 'connected') trip('端口断开或故障');
        }),
        from.transport.onChunk((chunk) => {
          if (signal.aborted || chunk.sessionEpoch !== epoch || !chunk.bytes.length) return;
          if (from.sessionEpoch !== epoch || to.state !== 'connected') return trip('会话已变更');
          if (
            queue.length >= this.maxDepth ||
            to.metrics.txQueueDepth >= this.maxDepth ||
            pending + chunk.bytes.length > this.maxBytes
          )
            return trip('目标 TX 队列背压，已停止转发');
          const bytes = chunk.bytes.slice();
          const time = performance.now();
          const prev = last;
          repeats =
            prev &&
            prev.from !== from &&
            time - prev.time < 250 &&
            prev.bytes.length === bytes.length &&
            bytes.every((v, i) => v === prev.bytes[i])
              ? repeats + 1
              : 0;
          if (repeats >= 6) return trip('检测到重复回环');
          last = { from, bytes, time };
          pending += bytes.length;
          if (queue.push(bytes) === 1) void drain();
        }),
      );
    };
    link(a, b);
    link(b, a);
  }
  stop() {
    this.controller?.abort();
    this.unsubscribe.splice(0).forEach((fn) => fn());
    for (const r of this.endpoints) r.bridging = false;
    this.endpoints = [];
    this.state = 'idle';
    this.diagnostic = '';
  }
}
