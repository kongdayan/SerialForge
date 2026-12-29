import type { RemoteViewerSession } from '../../core/tailcat/RemoteViewerSession';
import { ScopeAnalysis, type WindowData } from './ScopeAnalysis';
import { TriggerEngine, type TriggerMode, type Edge } from './TriggerEngine';
import { WebGlScopeRenderer } from './WebGlScopeRenderer';
import { ScopeTrace } from './ScopeTrace';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Activity, Layers, Rows3, Pause, Play, Trash2 } from 'lucide-react';
import { useBench, update, message } from '../../stores/workbench';
import type { Channel } from '../../profiles/schema/openThingSchema';
import type { RingBuffer } from '../../core/telemetry/RingBuffer';
import { resolveTelemetryColorKey } from '../../themes/types';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Toggle } from '../../components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';

type Track = { ring: RingBuffer; index: number };
type Point = { x: number; y: number };

function palette(canvas: HTMLCanvasElement, channels: Channel[]) {
  const style = getComputedStyle(canvas);
  const color = (name: string) =>
    'rgb(' + (style.getPropertyValue('--sf-' + name).trim() || '128 137 149') + ')';
  return {
    ink: color('ink'),
    muted: color('muted'),
    grid: color('bezel'),
    well: color('well'),
    font: style.getPropertyValue('--sf-font-canvas').trim() || '"SF Mono", Menlo, Consolas, monospace',
    colors: channels.map((c, i) => color(resolveTelemetryColorKey(c.color, i))),
  };
}

function render(
  ctx: CanvasRenderingContext2D,
  tracks: Track[],
  channels: Channel[],
  w: number,
  h: number,
  seconds: number,
  overlay: boolean,
  activeIndices: number[],
  hover: Point | null,
  theme: ReturnType<typeof palette>,
  traces: ScopeTrace[],
  view: WindowData,
  gl?: WebGlScopeRenderer,
  cursors?: number[],
  marker?: number,
) {
  const left = w < 480 ? 94 : 122,
    right = w - 12,
    bottom = h - 25;
  const width = right - left,
    laneCount = Math.max(1, activeIndices.length),
    lane = bottom / laneCount;
  const { end, start } = view;
  gl?.begin(w, h);
  const cursor =
    hover && hover.x >= left && hover.x <= right && tracks.some((t) => t.ring.length) ? hover : null;
  const cursorTime = cursor ? start + ((cursor.x - left) / width) * (end - start) : end;
  const xAt = (time: number) => left + (width * (time - start)) / (end - start);
  const label = (
    s: string,
    x: number,
    y: number,
    color = theme.muted,
    size = 11,
    align: CanvasTextAlign = 'left',
  ) => {
    ctx.font = size + 'px ' + theme.font;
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
    const { ring, index } = tracks[c]!;
    const first = ring.lowerBound(start);
    const limit = ring.lowerBound(end + 1);
    const inspect = cursor ? Math.min(limit - 1, ring.nearest(cursorTime)) : limit - 1;
    const segments = traces[c]!.build(ring, index, first, width, limit, !!gl);
    const min = Math.min(...segments.map((s) => s.min)),
      max = Math.max(...segments.map((s) => s.max));
    const current = inspect >= first ? ring.get(inspect, index) : undefined;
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
    const path = gl ? undefined : new Path2D();
    const scaleY = (-0.72 * (overlay ? bottom : lane)) / range;
    for (const part of segments) {
      const x = left + ((part.origin - start) * width) / (seconds * 1e6);
      if (gl) gl.draw(part.data, part.runs, color, width / seconds, scaleY, x, mapY(0));
      else path!.addPath(part.path!, new DOMMatrix([width / seconds, 0, 0, scaleY, x, mapY(0)]));
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.55;
    ctx.lineJoin = 'round';
    if (path) ctx.stroke(path);
    if (!overlay && lane > 78) {
      label(max.toFixed(channel.precision), left + 5, y + 12, theme.muted, 10);
      label(min.toFixed(channel.precision), left + 5, y + lane - 4, theme.muted, 10);
    }
    if (current !== undefined) {
      ctx.beginPath();
      ctx.arc(xAt(ring.time(inspect)), mapY(current), cursor ? 4 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  });
  if (cursor) {
    const x = xAt(cursorTime);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    line(x, 0, x, bottom, theme.ink);
    line(left, cursor.y, right, cursor.y, theme.muted);
    ctx.setLineDash([]);
    const pos = Math.max(left, Math.min(right - 78, x - 39));
    ctx.fillStyle = theme.ink;
    ctx.fillRect(pos, bottom, 78, 22);
    label(((cursorTime - end) / 1e6).toFixed(3) + ' s', pos + 39, bottom + 15, theme.well, 11, 'center');
  }
  const marks = marker == null ? [] : [{ at: (marker - start) / (end - start), name: '◆' }];
  cursors?.forEach((at, i) => marks.push({ at, name: i ? 'B' : 'A' }));
  for (const { at, name } of marks) {
    const x = left + width * at;
    if (x < left || x > right) continue;
    ctx.lineWidth = 1;
    line(x, 0, x, bottom, theme.ink);
    label(name, x + 3, 13, theme.ink);
  }
  if (!tracks.some((t) => t.ring.length))
    label('等待遥测数据', (left + right) / 2, bottom / 2, theme.muted, 13, 'center');
}

export function OscilloscopeCanvas({ remote }: { remote?: RemoteViewerSession } = {}) {
  const runtime = useBench((s) => remote ?? s.runtime);
  const revision = () => ('extractorRevision' in runtime ? runtime.extractorRevision : 0);
  const extractorRevision = useSyncExternalStore(
    'extractor' in runtime ? runtime.extractor.subscribe : () => () => {},
    revision,
    revision,
  );
  const { channels, tracks } = useMemo(() => {
    const channels = 'profile' in runtime ? [...runtime.profile.channels] : runtime.channels;
    const tracks = channels.map((_, index) => ({ ring: runtime.ring, index }));
    if ('extractor' in runtime)
      for (const { rule, trace } of runtime.extractor.points.values()) {
        if (!trace) continue;
        channels.push({
          id: 'extract:' + rule.id,
          name: rule.name,
          path: rule.id,
          unit: rule.unit ?? '',
          precision: rule.precision ?? 2,
          color: ['violet', 'cyan', 'emerald', 'amber', 'vermilion'][tracks.length % 5]!,
        });
        tracks.push({ ring: trace, index: 0 });
      }
    return { channels, tracks };
  }, [runtime, extractorRevision]);

  const theme = useBench((s) => s.theme);
  const uiTheme = useBench((s) => s.uiTheme);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<Point | null>(null);
  const [overlay, setOverlay] = useState(false);
  const [seconds, setSeconds] = useState(5);
  const [paused, setPaused] = useState(false);
  const [visibleMask, setVisibleMask] = useState(() => channels.map(() => true));
  const frozen = useRef<Track[] | null>(null);

  function freeze(hold: boolean) {
    const profile = runtime.freeze(hold);
    if (!profile) return null;
    return tracks.map(({ ring, index }) => ({
      ring: ring === runtime.ring ? profile : ring.snapshot(),
      index,
    }));
  }

  const gpu = useRef<HTMLCanvasElement>(null);
  const windowRef = useRef<WindowData | null>(null);
  const jump = useBench((s) => (remote ? undefined : s.jump));
  const [mode, setMode] = useState<TriggerMode>('Off');
  const [edge, setEdge] = useState<Edge>('rising');
  const [level, setLevel] = useState(0);
  const [channel, setChannel] = useState(0);
  const [dual, setDual] = useState(false);
  const [fft, setFft] = useState(false);
  const [cursors, setCursors] = useState([0.65, 0.9]);
  const drag = useRef<number | null>(null);
  const [marker, setMarker] = useState<number>();
  const [armed, setArmed] = useState(true);
  const selected = tracks[channel] ?? tracks[0]!;
  const trigger = useMemo(
    () => new TriggerEngine(mode, selected.index, edge, level),
    [mode, channel, edge, level, seconds, runtime, tracks],
  );

  function arm() {
    trigger.arm(selected.ring.total);
    frozen.current = freeze(false);
    setArmed(true);
    setMarker(undefined);
    setPaused(false);
  }

  useEffect(() => {
    arm();
  }, [trigger]);

  function pause() {
    if (paused) arm();
    else setPaused(true);
  }

  function move(x: number) {
    const el = canvas.current!,
      w = el.clientWidth,
      left = w < 480 ? 94 : 122;
    const fraction = Math.max(0, Math.min(1, (x - left) / (w - 12 - left)));
    if (dual) {
      const i =
        drag.current ?? (Math.abs(fraction - cursors[0]!) <= Math.abs(fraction - cursors[1]!) ? 0 : 1);
      drag.current = i;
      setCursors((old) => old.map((v, k) => (k === i ? fraction : v)));
    } else if (windowRef.current && x >= left) {
      const { ring, start, end, limit } = windowRef.current;
      const index = Math.min(limit - 1, ring.nearest(start + fraction * (end - start)));
      const frameId = ring.frameId(index);
      if (frameId) update({ jump: { from: 'scope', frameId, time: ring.time(index) } });
    }
  }

  const activeIndices = channels.map((_, idx) => idx).filter((idx) => visibleMask[idx]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        !e.repeat &&
        !(e.target as HTMLElement).closest('input,textarea,select,button,[contenteditable]')
      ) {
        e.preventDefault();
        pause();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [paused, trigger]);

  useEffect(() => {
    frozen.current = freeze(false);
    setChannel(0);
    setPaused(false);
    setVisibleMask(channels.map(() => true));
    return () => {
      runtime.freeze(false);
    };
  }, [runtime, channels]);

  useEffect(() => {
    if (jump?.from !== 'console') return;
    const i = runtime.ring.findFrame(jump.frameId);
    if (i < 0) return message('对应采样已移出缓冲区');
    frozen.current = freeze(true);
    setMarker(runtime.ring.time(i));
    setPaused(true);
  }, [jump, runtime]);

  const renderer = useRef<WebGlScopeRenderer | undefined>(undefined);
  const dirty = useRef(true);

  useEffect(() => {
    const layer = gpu.current!;
    const fallback = () => {
      renderer.current?.dispose();
      renderer.current = undefined;
      layer.hidden = true;
      runtime.scopeBackend = 'Canvas2D';
      dirty.current = true;
    };
    const restore = () => {
      try {
        const context = layer.getContext('webgl2', { alpha: true, antialias: true });
        if (!context || context.isContextLost()) return fallback();
        renderer.current = new WebGlScopeRenderer(context);
        layer.hidden = false;
        runtime.scopeBackend = 'WebGL2';
        dirty.current = true;
      } catch {
        fallback();
      }
    };
    const lost = (e: Event) => {
      e.preventDefault();
      fallback();
    };
    layer.addEventListener('webglcontextlost', lost);
    layer.addEventListener('webglcontextrestored', restore);
    restore();
    return () => {
      layer.removeEventListener('webglcontextlost', lost);
      layer.removeEventListener('webglcontextrestored', restore);
      fallback();
    };
  }, [runtime]);

  useEffect(() => {
    dirty.current = true;
    if (paused) frozen.current ??= freeze(true);
    else if (armed && mode === 'Normal') frozen.current ??= freeze(true);
    else if (armed) frozen.current = freeze(false);
    const el = canvas.current!,
      layer = gpu.current!,
      ctx = el.getContext('2d');
    if (!ctx) return;
    let w = 0,
      h = 0,
      dpr = 0,
      raf = 0,
      last = -1,
      lastHover: Point | null = null;

    let shot = marker;
    let heldAt = performance.now();
    const traces = channels.map(() => new ScopeTrace());
    const colors = palette(el, channels);
    function resize() {
      dpr = window.devicePixelRatio || 1;
      w = el.clientWidth;
      h = el.clientHeight;
      if (layer.width !== Math.round(w * dpr) || el.width !== Math.round(w * dpr))
        el.width = layer.width = Math.round(w * dpr);
      if (layer.height !== Math.round(h * dpr) || el.height !== Math.round(h * dpr))
        el.height = layer.height = Math.round(h * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      last = -1;
    }
    const frame = () => {
      if (document.hidden) return;
      if (dpr !== window.devicePixelRatio) resize();
      const live = selected.ring;
      const span = seconds * 1e6;
      if (!paused && mode !== 'Off') {
        const period =
          live.length > 1 ? (live.time(live.total - 1) - live.time(live.start)) / (live.length - 1) : 0;
        const post = period > 0 ? Math.min(span / 2, period * live.capacity * 0.45) : span / 2;
        const hit = trigger.scan(live, post);
        if (hit != null) {
          frozen.current = freeze(true);
          shot = hit;
          heldAt = performance.now();
          setMarker(hit);
          setArmed(false);
          if ('timeline' in runtime)
            runtime.timeline('trigger', '[Trigger] ' + channels[channel]!.name + ' · ' + edge + ' ' + level);
          if (trigger.latched) setPaused(true);
          last = -1;
        } else if (mode === 'Auto' && frozen.current && performance.now() - heldAt > 1000) {
          frozen.current = freeze(false);
          shot = undefined;
          setMarker(undefined);
          setArmed(true);
        }
      }
      const sources = frozen.current ?? tracks;
      const ring = (sources[channel] ?? sources[0]!).ring;
      const version = sources.reduce((n, t) => n + t.ring.total, 0);
      if (w > 130 && h > 70 && (dirty.current || last !== version || lastHover !== pointer.current)) {
        dirty.current = false;
        last = version;
        lastHover = pointer.current;
        const latest = Math.max(...sources.map((t) => (t.ring.length ? t.ring.time(t.ring.total - 1) : 0)));
        const end = shot == null ? latest : Math.min(latest, shot + span / 2);
        const limit = end === latest ? ring.total : Math.min(ring.total, ring.lowerBound(end + 1));
        const view = { ring, start: end - span, end, limit };
        windowRef.current = view;
        render(
          ctx,
          sources,
          channels,
          w,
          h,
          seconds,
          overlay,
          activeIndices,
          lastHover,
          colors,
          traces,
          view,
          renderer.current,
          dual ? cursors : undefined,
          shot,
        );
        if ('rendered' in runtime) runtime.rendered();
      }
      raf = requestAnimationFrame(frame);
    };
    const visibility = () => {
      cancelAnimationFrame(raf);
      last = -1;
      frame();
    };
    document.addEventListener('visibilitychange', visibility);
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    frame();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [
    runtime,
    paused,
    seconds,
    overlay,
    theme,
    uiTheme,
    visibleMask,
    channels,
    trigger,
    armed,
    marker,
    dual,
    cursors,
  ]);

  return (
    <Card as="section" className="scope">
      <h2 className="sf-panel-header">
        <Activity aria-hidden="true" />
        <span>示波器</span>
        <Badge mono data-testid="scope-backend-badge">
          {runtime.scopeBackend}
        </Badge>
        <div className="channel-pills">
          {channels.map((ch, idx) => {
            const colorKey = resolveTelemetryColorKey(ch.color, idx);
            return (
              <Toggle
                key={ch.id}
                size="xs"
                aria-label={ch.name.startsWith('通道 ') ? ch.name : '通道 ' + ch.name}
                pressed={!!visibleMask[idx]}
                onClick={() =>
                  setVisibleMask((prev) => {
                    const next = prev.map((v, i) => (i === idx ? !v : v));
                    return next.some(Boolean) ? next : prev;
                  })
                }
              >
                <span className="channel-dot" style={{ backgroundColor: `rgb(var(--sf-${colorKey}))` }} />
                {ch.name}
              </Toggle>
            );
          })}
        </div>
        <span className="spacer" />
        <ToggleGroup variant="segment" aria-label="波形排布">
          <ToggleGroupItem active={!overlay} onClick={() => setOverlay(false)} title="分轨独立量程">
            <Rows3 aria-hidden="true" />
            分轨
          </ToggleGroupItem>
          <ToggleGroupItem active={overlay} onClick={() => setOverlay(true)} title="归一化叠加">
            <Layers aria-hidden="true" />
            叠加
          </ToggleGroupItem>
        </ToggleGroup>
        <NativeSelect
          density="xs"
          width="auto"
          aria-label="时间窗口"
          value={seconds}
          onChange={(e) => setSeconds(Number(e.target.value))}
        >
          {[1, 5, 15, 30, 60, 120, 300].map((n) => (
            <option key={n} value={n}>
              {n} s
            </option>
          ))}
        </NativeSelect>
        <Button variant={paused ? 'accent' : 'secondary'} size="xs" onClick={pause} title="空格键暂停或继续">
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
          {paused ? '继续' : '暂停'}
        </Button>
        <Button
          size="icon-xs"
          aria-label="清空波形"
          title="清空波形"
          onClick={() => {
            runtime.clearTelemetry();
            arm();
            if (!remote) update({ jump: undefined });
          }}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </h2>
      <div className="row scope-tools">
        <NativeSelect
          density="xs"
          width="auto"
          aria-label="分析通道"
          value={channel}
          onChange={(e) => setChannel(+e.target.value)}
        >
          {channels.map((ch, i) => (
            <option key={ch.id} value={i}>
              {ch.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          density="xs"
          width="auto"
          aria-label="触发模式"
          value={mode}
          onChange={(e) => setMode(e.target.value as TriggerMode)}
        >
          {['Off', 'Auto', 'Normal', 'Single'].map((v) => (
            <option key={v} value={v}>
              触发 {v}
            </option>
          ))}
        </NativeSelect>
        {mode !== 'Off' && (
          <>
            <NativeSelect
              density="xs"
              width="auto"
              aria-label="触发边沿"
              value={edge}
              onChange={(e) => setEdge(e.target.value as Edge)}
            >
              <option value="rising">↗ 上升沿</option>
              <option value="falling">↘ 下降沿</option>
            </NativeSelect>
            <Input
              density="xs"
              type="number"
              step="any"
              aria-label="触发电平"
              className="short"
              value={level}
              onChange={(e) => setLevel(+e.target.value)}
            />
            <span className="text-warning">{armed ? '等待触发' : '已触发'}</span>
            <Button size="xs" onClick={arm}>
              重新布防
            </Button>
          </>
        )}
        <span className="spacer" />
        <Toggle size="xs" pressed={dual} onPressedChange={setDual}>
          双游标测量
        </Toggle>
        <Toggle size="xs" pressed={fft} onPressedChange={setFft}>
          FFT 频谱
        </Toggle>
      </div>
      {(dual || fft) && (
        <ScopeAnalysis
          windowRef={windowRef}
          channel={selected.index}
          cursors={dual ? cursors : undefined}
          fft={fft}
          requireRate={
            'profile' in runtime &&
            runtime.profile.enabledDemuxers.includes('justfloat') &&
            runtime.transport.kind !== 'simulator'
          }
        />
      )}
      <div className="relative grow min-h-0">
        <canvas
          ref={gpu}
          aria-hidden="true"
          className="absolute inset-0 w-full h-full pointer-events-none z-10"
        />
        <canvas
          ref={canvas}
          aria-label={channels.length === 4 ? '四通道实时波形' : channels.length + ' 通道实时波形'}
          className="absolute inset-0 w-full h-full cursor-crosshair"
          style={{ touchAction: 'none' }}
          onPointerDown={(e) => {
            if (dual) {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              move(e.nativeEvent.offsetX);
            }
          }}
          onClick={(e) => {
            if (!dual) move(e.nativeEvent.offsetX);
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onPointerMove={(e) => {
            if (dual && drag.current != null) move(e.nativeEvent.offsetX);
            pointer.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
          }}
          onPointerLeave={() => {
            pointer.current = null;
          }}
        />
      </div>
    </Card>
  );
}
