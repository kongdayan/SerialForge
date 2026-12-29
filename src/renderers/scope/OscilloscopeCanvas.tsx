import { ScopeTrace } from './ScopeTrace';
import { useEffect, useRef, useState } from 'react';
import { Activity, Layers, Rows3, Pause, Play, Trash2 } from 'lucide-react';
import { useBench } from '../../stores/workbench';
import type { Channel } from '../../profiles/schema/openThingSchema';
import type { RingBuffer } from '../../core/telemetry/RingBuffer';

type Point = { x: number; y: number };
function palette(canvas: HTMLCanvasElement, channels: Channel[]) {
  const style = getComputedStyle(canvas);
  const color = (name: string) => 'rgb(' + style.getPropertyValue('--sf-' + name) + ')';
  return {
    ink: color('ink'),
    muted: color('muted'),
    grid: color('bezel'),
    well: color('well'),
    colors: channels.map((c) => color(c.color)),
  };
}
function render(
  ctx: CanvasRenderingContext2D,
  ring: RingBuffer,
  channels: Channel[],
  w: number,
  h: number,
  seconds: number,
  overlay: boolean,
  activeIndices: number[],
  hover: Point | null,
  theme: ReturnType<typeof palette>,
  traces: ScopeTrace[],
) {
  const left = w < 480 ? 94 : 122,
    right = w - 12,
    bottom = h - 25;
  const width = right - left,
    laneCount = Math.max(1, activeIndices.length),
    lane = bottom / laneCount;
  const end = ring.length ? ring.time(ring.total - 1) : 0;
  const start = end - seconds * 1e6;
  const first = ring.lowerBound(start);
  const xAt = (i: number) => left + (width * (ring.time(i) - start)) / (seconds * 1e6);
  const cursor = hover && hover.x >= left && hover.x <= right && ring.length ? hover : null;
  let inspect = ring.total - 1;
  if (cursor) {
    const time = start + ((cursor.x - left) / width) * seconds * 1e6;
    inspect = Math.min(ring.lowerBound(time), ring.total - 1);
    if (inspect > first && time - ring.time(inspect - 1) < ring.time(inspect) - time) inspect--;
  }
  const label = (
    s: string,
    x: number,
    y: number,
    color = theme.muted,
    size = 11,
    align: CanvasTextAlign = 'left',
  ) => {
    ctx.font = size + 'px "SF Mono", Menlo, Consolas, monospace';
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  };
  const line = (x: number, y: number, x2: number, y2: number, color = theme.grid) => {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  ctx.clearRect(0, 0, w, h);
  ctx.lineWidth = 1;
  const divisions = width > 420 ? 10 : 5;
  for (let i = 0; i <= divisions; i++) {
    const x = Math.round(left + (width * i) / divisions) + 0.5;
    line(x, 0, x, bottom);
    if (divisions === 5 || i % 2 === 0)
      label(
        i === divisions ? '0 s' : '−' + (seconds * (divisions - i)) / divisions,
        x,
        h - 8,
        theme.muted,
        10,
        i === divisions ? 'right' : 'center',
      );
  }
  for (let i = 0; i <= laneCount; i++) {
    const y = Math.round(i * lane) + 0.5;
    line(0, y, right, y);
    if (i === laneCount) break;
    ctx.setLineDash([2, 4]);
    for (let n = 1; n <= 3; n++) line(left, y + (lane * n) / 4, right, y + (lane * n) / 4);
    ctx.setLineDash([]);
  }
  activeIndices.forEach((c, slotIndex) => {
    const channel = channels[c]!;
    const color = theme.colors[c]!,
      y = lane * slotIndex;
    const segments = traces[c]!.build(ring, c, first, width);
    const min = Math.min(...segments.map((s) => s.min)),
      max = Math.max(...segments.map((s) => s.max));
    const current = ring.get(inspect, c);
    const mid = y + lane / 2;
    const pad = w < 480 ? 9 : 15;
    ctx.fillStyle = color;
    ctx.fillRect(pad, mid - 16, 7, 7);
    label(channel.name, pad + 13, mid - 9, theme.ink, 12);
    label(channel.unit, left - 10, mid - 9, theme.muted, 11, 'right');
    label(
      current == null ? '—' : current.toFixed(channel.precision),
      pad,
      mid + 16,
      color,
      w < 480 ? 15 : 18,
    );
    if (!Number.isFinite(min)) return;
    const range = Math.max(max - min, 0.01);
    const mapY = (n: number) =>
      (overlay ? 0 : y) + (overlay ? bottom : lane) * (0.5 - (0.72 * (n - (max + min) / 2)) / range);
    const path = new Path2D();
    const scaleY = (-0.72 * (overlay ? bottom : lane)) / range;
    for (const part of segments) {
      const x = left + ((part.origin - start) * width) / (seconds * 1e6);
      path.addPath(part.path, new DOMMatrix([width / seconds, 0, 0, scaleY, x, mapY(0)]));
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.55;
    ctx.lineJoin = 'round';
    ctx.stroke(path);
    if (!overlay && lane > 78) {
      label(max.toFixed(channel.precision), left + 5, y + 12, theme.muted, 10);
      label(min.toFixed(channel.precision), left + 5, y + lane - 4, theme.muted, 10);
    }
    if (current !== undefined) {
      ctx.beginPath();
      ctx.arc(xAt(inspect), mapY(current), cursor ? 4 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  });
  if (cursor) {
    const x = xAt(inspect);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    line(x, 0, x, bottom, theme.ink);
    line(left, cursor.y, right, cursor.y, theme.muted);
    ctx.setLineDash([]);
    const pos = Math.max(left, Math.min(right - 78, x - 39));
    ctx.fillStyle = theme.ink;
    ctx.fillRect(pos, bottom, 78, 22);
    label(
      ((ring.time(inspect) - end) / 1e6).toFixed(3) + ' s',
      pos + 39,
      bottom + 15,
      theme.well,
      11,
      'center',
    );
  }
  if (!ring.length) label('等待遥测数据', (left + right) / 2, bottom / 2, theme.muted, 13, 'center');
}
export function OscilloscopeCanvas() {
  const runtime = useBench((s) => s.runtime);
  const channels = runtime.profile.channels;
  const theme = useBench((s) => s.theme);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<Point | null>(null);
  const [overlay, setOverlay] = useState(false);
  const [seconds, setSeconds] = useState(5);
  const [paused, setPaused] = useState(false);
  const [visibleMask, setVisibleMask] = useState(() => channels.map(() => true));
  const frozen = useRef<RingBuffer | null>(null);
  const activeIndices = channels.map((_, idx) => idx).filter((idx) => visibleMask[idx]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        !e.repeat &&
        !(e.target as HTMLElement).closest('input,textarea,select,button,[contenteditable]')
      ) {
        e.preventDefault();
        setPaused((v) => !v);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    frozen.current = runtime.freeze(false);
    setPaused(false);
    setVisibleMask(channels.map(() => true));
    return () => {
      runtime.freeze(false);
    };
  }, [runtime, channels]);
  useEffect(() => {
    if (paused) frozen.current ??= runtime.freeze(true);
    else frozen.current = runtime.freeze(false);
    const el = canvas.current!,
      ctx = el.getContext('2d');
    if (!ctx) return;
    let w = 0,
      h = 0,
      dpr = 0,
      raf = 0,
      last = -1,
      lastHover: Point | null = null;
    const traces = channels.map(() => new ScopeTrace());
    const colors = palette(el, channels);
    function resize() {
      dpr = window.devicePixelRatio || 1;
      w = el.clientWidth;
      h = el.clientHeight;
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      last = -1;
    }
    const frame = () => {
      if (dpr !== window.devicePixelRatio) resize();
      const ring = frozen.current ?? runtime.ring;
      if (w > 130 && h > 100 && (last !== ring.total || lastHover !== pointer.current)) {
        last = ring.total;
        lastHover = pointer.current;
        render(ctx, ring, channels, w, h, seconds, overlay, activeIndices, lastHover, colors, traces);
      }
      raf = requestAnimationFrame(frame);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    frame();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [runtime, paused, seconds, overlay, theme, visibleMask, channels]);
  return (
    <section className="scope pane">
      <h2>
        <Activity />
        示波器
        <div className="channel-pills">
          {channels.map((ch, idx) => (
            <button
              key={ch.id}
              aria-label={'通道 ' + ch.name}
              aria-pressed={visibleMask[idx]}
              onClick={() =>
                setVisibleMask((prev) => {
                  const next = prev.map((v, i) => (i === idx ? !v : v));
                  return next.some(Boolean) ? next : prev;
                })
              }
            >
              <span className="channel-dot" style={{ backgroundColor: `rgb(var(--sf-${ch.color}))` }} />
              {ch.name}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <div className="segment">
          <button aria-pressed={!overlay} onClick={() => setOverlay(false)} title="分轨独立量程">
            <Rows3 />
            分轨
          </button>
          <button aria-pressed={overlay} onClick={() => setOverlay(true)} title="归一化叠加">
            <Layers />
            叠加
          </button>
        </div>
        <select aria-label="时间窗口" value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
          {[1, 5, 15, 30, 60, 120, 300].map((n) => (
            <option key={n} value={n}>
              {n} s
            </option>
          ))}
        </select>
        <button
          className={paused ? 'accent' : ''}
          onClick={() => setPaused(!paused)}
          title="空格键暂停或继续"
        >
          {paused ? <Play /> : <Pause />}
          {paused ? '继续' : '暂停'}
        </button>
        <button
          aria-label="清空波形"
          title="清空波形"
          onClick={() => {
            runtime.clearTelemetry();
            if (frozen.current) frozen.current.clear();
          }}
        >
          <Trash2 />
        </button>
      </h2>
      <div className="relative grow min-h-0">
        <canvas
          ref={canvas}
          aria-label="四通道实时波形"
          className="absolute inset-0 w-full h-full cursor-crosshair"
          onPointerMove={(e) => {
            pointer.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
          }}
          onPointerLeave={() => {
            pointer.current = null;
          }}
        />
      </div>
    </section>
  );
}
