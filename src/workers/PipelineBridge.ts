import { SharedSlabRing } from '../core/telemetry/SharedSlabRing';
import PipelineWorker from './pipeline.worker?worker&inline';
import { JustFloatParser, type FloatBatch } from '../core/protocol/demux/vofa';

// Vite inlines the module in a Blob in both production bundles, including file://.
export class PipelineBridge {
  private slab?: SharedSlabRing;
  get usingSharedMemory() {
    return !!this.slab;
  }
  private worker?: Worker;
  private parser: JustFloatParser;
  private queued = 0;
  constructor(
    private channels: number,
    private accept: (batch: FloatBatch, time: number) => void,
    private lost: (count: number) => void,
  ) {
    this.parser = new JustFloatParser(channels);
    if (typeof Worker === 'undefined') return;
    try {
      const worker = new PipelineWorker();
      this.worker = worker;
      if (SharedSlabRing.supported()) {
        try {
          const slab = new SharedSlabRing();
          worker.postMessage({ buffer: slab.buffer });
          this.slab = slab;
        } catch {
          /* Structured cloning SAB may be disabled by policy. */
        }
      }
      worker.onmessage = ({ data }) => {
        if (worker !== this.worker) return;
        this.queued -= data.consumed;
        this.accept(data, data.time);
      };
      worker.onerror = () => this.close();
    } catch {
      /* CSP or platform without module workers: keep the synchronous decoder. */
    }
  }
  get usingWorker() {
    return !!this.worker;
  }
  get queuedBytes() {
    return this.queued;
  }
  push(bytes: Uint8Array, time: number) {
    if (!this.worker) return this.accept(this.parser.push(bytes), time);
    if (this.queued + bytes.length > 1024 * 1024) {
      this.lost(Math.ceil(bytes.length / ((this.channels + 1) * 4)));
      return;
    }
    if (this.slab) {
      this.slab.write(bytes);
      this.queued += bytes.length;
      this.worker.postMessage({ length: bytes.length, channels: this.channels, time });
      return;
    }
    const copy = bytes.slice();
    this.queued += copy.length;
    this.worker.postMessage({ bytes: copy, channels: this.channels, time }, [copy.buffer]);
  }
  close() {
    this.worker?.terminate();
    this.worker = undefined;
    this.slab = undefined;
    if (this.queued) this.lost(Math.ceil(this.queued / ((this.channels + 1) * 4)));
    this.queued = 0;
    this.parser.reset();
  }
}
