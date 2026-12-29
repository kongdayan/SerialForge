import type { SessionRuntime } from '../../core/session/SessionRuntime';

export class WeightCalibration {
  private epoch: number;
  private zero?: number;
  constructor(private runtime: SessionRuntime) {
    this.epoch = runtime.sessionEpoch;
  }
  private check() {
    if (this.epoch !== this.runtime.sessionEpoch || this.runtime.state !== 'connected')
      throw Error('会话已变更，请重新校准');
  }
  private async read(id: string) {
    this.check();
    const value = await this.runtime.command(id, 'get');
    if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('设备未返回有效数值');
    return value;
  }
  async tare() {
    this.check();
    this.zero = undefined;
    await this.runtime.command('weight.tare', 'exec');
    this.zero = await this.read('weight.value');
    return this.zero;
  }
  async calibrate(reference: number) {
    if (this.zero == null || !Number.isFinite(reference) || reference <= 0)
      throw Error('请去皮并输入有效砝码重量');
    const oldScale = await this.read('weight.scale');
    const oldOffset = await this.read('weight.offset');
    const span = (await this.read('weight.value')) - this.zero;
    if (span < 0.1 || oldScale <= 0) throw Error('请放置砝码并等待读数稳定');
    // Device reports y = W1 * raw + W2. Convert both observations back
    // through the existing calibration before fitting the new line.
    const scale = (reference * oldScale) / span;
    const offset = ((oldOffset - this.zero) * reference) / span;
    const w1 = this.runtime.compile('weight.scale', 'set', scale);
    const w2 = this.runtime.compile('weight.offset', 'set', offset);
    this.check();
    await this.runtime.send(w1);
    this.check();
    await this.runtime.send(w2);
    return { scale, offset };
  }
  async verify(reference: number, tolerance = 1) {
    if (!Number.isFinite(tolerance) || tolerance < 0) throw Error('容差无效');
    const actual = await this.read('weight.value');
    const error = actual - reference;
    return { actual, error, status: Math.abs(error) <= tolerance ? 'PASS' : 'RETRY' };
  }
}
