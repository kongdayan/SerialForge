import { useState, type RefObject } from 'react';
import type { RingBuffer } from '../../core/telemetry/RingBuffer';
import { useRefresh } from '../../stores/workbench';
import { analyzeFft } from './FftAnalyzer';
import { measureCursors } from './TriggerEngine';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';

export type WindowData = { ring: RingBuffer; start: number; end: number; limit: number };

export function ScopeAnalysis({
  windowRef,
  channel,
  cursors,
  fft,
  requireRate,
}: {
  windowRef: RefObject<WindowData | null>;
  channel: number;
  cursors?: number[];
  fft: boolean;
  requireRate: boolean;
}) {
  useRefresh(150);
  const [n, setN] = useState(256);
  const [rate, setRate] = useState('');
  const view = windowRef.current;
  const at = (fraction: number) => view!.start + fraction * (view!.end - view!.start);
  const m = view && cursors && measureCursors(view.ring, channel, at(cursors[0]!), at(cursors[1]!));
  let spectrum;
  if (fft && view) {
    try {
      if (requireRate && !rate) throw Error('JustFloat 请指定设备采样率');
      const { sampleRate, frequency, amplitude, amplitudes } = analyzeFft(
        view.ring,
        channel,
        n,
        view.limit,
        rate ? Number(rate) : undefined,
      );
      const points = Array.from(amplitudes, (v, i) => i + ',' + (36 - (35 * v) / (amplitude || 1))).join(' ');
      spectrum = (
        <>
          <svg role="img" aria-label="单边幅度谱" viewBox={'0 0 ' + n / 2 + ' 36'} preserveAspectRatio="none">
            <polyline fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" points={points} />
          </svg>
          <span>
            峰值 {frequency.toFixed(2)} Hz · 幅度 {amplitude.toPrecision(4)} · Fs {sampleRate.toFixed(1)} Hz
          </span>
        </>
      );
    } catch (e) {
      spectrum = <span className="text-warning">{String(e).replace('Error: ', '')}</span>;
    }
  }
  return (
    <div className="sf-num font-mono scope-analysis">
      {cursors && (
        <div>
          {m ? (
            <>
              Δt {(m.dt * 1000).toFixed(2)} ms　1/Δt {m.hz?.toFixed(2) ?? '—'} Hz　Δy {m.dy.toFixed(3)}　Mean{' '}
              {m.mean.toFixed(3)}　Vpp {m.vpp.toFixed(3)}　RMS (噪声标准差) {m.rms.toFixed(3)}
            </>
          ) : (
            '拖动 A / B 至有效采样区'
          )}
        </div>
      )}
      {fft && (
        <div className="row">
          <NativeSelect
            density="xs"
            width="auto"
            aria-label="FFT 点数"
            value={n}
            onChange={(e) => setN(+e.target.value)}
          >
            {[256, 512, 1024, 2048].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </NativeSelect>
          <Input
            density="xs"
            className="short"
            aria-label="采样率 Hz"
            type="number"
            min="1"
            placeholder="自动 Hz"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
          {spectrum}
        </div>
      )}
    </div>
  );
}
