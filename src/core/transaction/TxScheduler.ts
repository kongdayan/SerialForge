import type { CompiledTxPacket } from '../protocol/template/ProtocolTemplateEngine';

export enum Priority {
  Cancel,
  Terminal,
  Explicit,
  Live,
  Get,
  PollAll,
  Background,
}
export type Result = 'sent' | 'superseded' | 'dropped';
interface Job {
  packet: CompiledTxPacket;
  priority: Priority;
  signal?: AbortSignal;
  resolve: (result: Result) => void;
  reject: (err: unknown) => void;
}
export class TxScheduler {
  private queue: Job[] = [];
  private running = false;
  private controller = new AbortController();
  private wake?: () => void;
  private nextWrite = 0;
  constructor(
    private transmit: (packet: CompiledTxPacket, signal: AbortSignal) => Promise<void>,
    public interFrameDelayMs = 20,
  ) {}
  quiet(ms: number) {
    this.nextWrite = Math.max(this.nextWrite, performance.now() + ms);
  }
  get busy() {
    return this.running || this.depth > 0;
  }
  get depth() {
    return this.queue.length;
  }
  enqueue(packet: CompiledTxPacket, priority = Priority.Terminal, signal?: AbortSignal): Promise<Result> {
    if (this.controller.signal.aborted) return Promise.reject(Error('发送已停止'));
    if (priority === Priority.Background && (this.running || this.depth)) return Promise.resolve('dropped');
    if (priority === Priority.Live || priority === Priority.Explicit) {
      const i = this.queue.findIndex((j) => j.priority === Priority.Live && j.packet.id === packet.id);
      if (i >= 0) this.queue.splice(i, 1)[0]!.resolve('superseded');
    }
    if (this.depth >= 256) return Promise.reject(Error('发送队列已满'));
    return new Promise((resolve, reject) => {
      this.queue.push({ packet, priority, signal, resolve, reject });
      this.queue.sort((a, b) => a.priority - b.priority);
      void this.drain();
    });
  }
  cancel() {
    this.controller.abort(Error('会话已结束'));
    this.wake?.();
    for (const job of this.queue.splice(0)) job.reject(this.controller.signal.reason);
  }
  private async drain() {
    if (this.running) return;
    this.running = true;
    while (this.depth) {
      // A late ACK can extend the quiet window while a job is waiting.
      while (this.depth && !this.queue[0]?.signal?.aborted && this.nextWrite > performance.now()) {
        const signal = this.queue[0]?.signal;
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, Math.ceil(this.nextWrite - performance.now()));
          this.wake = done;
          signal?.addEventListener('abort', done, { once: true });
        });
        this.wake = undefined;
      }
      const job = this.queue.shift();
      if (!job) break;
      if (job.signal?.aborted) {
        job.reject(job.signal.reason);
        continue;
      }
      try {
        const signal =
          job.signal && AbortSignal.any
            ? AbortSignal.any([job.signal, this.controller.signal])
            : this.controller.signal;
        await this.transmit(job.packet, signal);
        job.resolve('sent');
      } catch (error) {
        job.reject(error);
      }
      this.quiet(this.interFrameDelayMs);
    }
    this.running = false;
  }
}
