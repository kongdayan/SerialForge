import type { RingBuffer } from '../../core/telemetry/RingBuffer';

export function analyzeFft(ring: RingBuffer, channel: number, n = 1024, end = ring.total, rate?: number) {
  if (![256, 512, 1024, 2048].includes(n)) throw Error('FFT 点数无效');
  const start = end - n;
  if (start < ring.start || end > ring.total) throw Error('样本不足 · 需要 ' + n + ' 点');
  const period = (ring.time(end - 1) - ring.time(start)) / (n - 1);
  const sampleRate = rate ?? 1e6 / period;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw Error('时间戳异常，请指定采样率');
  const real = new Float64Array(n),
    imag = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    const v = ring.get(start + i, channel);
    if (v == null) throw Error('存在缺失样本');
    const interval = ring.time(start + i) - ring.time(start + i - 1);
    if (i && !rate && Math.abs(interval - period) > period * 0.2)
      throw Error('采样抖动过大，请重采样或指定采样率');
    mean += v / n;
    real[i] = v;
  }
  let gain = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    gain += w;
    real[i] = (real[i]! - mean) * w;
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) [real[i], real[j]] = [real[j]!, real[i]!];
  }
  for (let length = 2; length <= n; length *= 2) {
    const half = length / 2;
    for (let k = 0; k < half; k++) {
      const angle = (-2 * Math.PI * k) / length,
        c = Math.cos(angle),
        s = Math.sin(angle);
      for (let i = k; i < n; i += length) {
        const j = i + half;
        const x = c * real[j]! - s * imag[j]!,
          y = s * real[j]! + c * imag[j]!;
        real[j] = real[i]! - x;
        imag[j] = imag[i]! - y;
        real[i]! += x;
        imag[i]! += y;
      }
    }
  }
  const amplitudes = new Float64Array(n / 2 + 1);
  let peak = 0;
  for (let i = 0; i < amplitudes.length; i++) {
    amplitudes[i] = (Math.hypot(real[i]!, imag[i]!) * (i === 0 || i === n / 2 ? 1 : 2)) / gain;
    if (i && amplitudes[i]! > amplitudes[peak]!) peak = i;
  }
  return { sampleRate, amplitudes, frequency: (peak * sampleRate) / n, amplitude: amplitudes[peak]! };
}
