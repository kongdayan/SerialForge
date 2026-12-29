import {
  ProtocolPlaygroundModal,
  BindAttributeModal,
} from '../features/protocol-playground/ProtocolPlaygroundModal';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Activity, Boxes, Cable, Terminal, X } from 'lucide-react';
import { TopInstrumentBar } from '../features/connections/TopInstrumentBar';
import { LeftRail } from '../features/connections/LeftRail';
import { ThingModelPanel, PreviewBar } from '../features/thing-model/ThingModelPanel';
import { OscilloscopeCanvas } from '../renderers/scope/OscilloscopeCanvas';
import { StreamConsole } from '../renderers/terminal/StreamConsole';
import { update, useBench } from '../stores/workbench';

const views = [
  ['rail', '连接', Cable],
  ['scope', '示波器', Activity],
  ['console', '终端', Terminal],
  ['model', '物模型', Boxes],
] as const;
export function App() {
  const lab = useBench((s) => s.playground);
  const binding = useBench((s) => s.binding);
  const theme = useBench((s) => s.theme);
  const source = useBench((s) => s.index + s.source);
  const error = useBench((s) => s.error);
  const [view, setView] = useState('scope');
  const jump = useBench((s) => s.jump);
  useEffect(() => {
    if (jump) setView(jump.from === 'scope' ? 'console' : 'scope');
  }, [jump]);
  const bench = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        update((s) => ({ playground: !s.playground }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  function divider(side: 'left' | 'right' | 'height') {
    return (
      <div
        className={'divider sf-resizer-' + (side === 'height' ? 'y' : 'x')}
        onPointerDown={(e) => {
          e.currentTarget.dataset.dragging = 'true';
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => {
          delete e.currentTarget.dataset.dragging;
        }}
        onLostPointerCapture={(e) => {
          delete e.currentTarget.dataset.dragging;
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const rect = bench.current!.getBoundingClientRect();
          const value =
            side === 'left'
              ? e.clientX - rect.left
              : side === 'right'
                ? rect.right - e.clientX
                : e.clientY - rect.top;
          bench.current!.style.setProperty('--' + side, value + 'px');
        }}
      />
    );
  }
  return (
    <main className="workbench" data-view={view}>
      <TopInstrumentBar />
      <div className="bench" ref={bench}>
        <LeftRail key={'rail-' + source} />
        {divider('left')}
        <div className="middle">
          <OscilloscopeCanvas key={'scope-' + source} />
          {divider('height')}
          <StreamConsole key={source} />
        </div>
        {divider('right')}
        <ThingModelPanel key={source} />
      </div>
      <PreviewBar />
      {lab && <ProtocolPlaygroundModal />}
      {binding && <BindAttributeModal />}
      <nav>
        {views.map(([key, title, Icon]) => (
          <button key={key} aria-pressed={key === view} onClick={() => setView(key)}>
            <Icon />
            {title}
          </button>
        ))}
      </nav>
      {error && (
        <div role="alert" className="alert">
          {error}
          <button aria-label="关闭提示" onClick={() => update({ error: '' })}>
            <X />
          </button>
        </div>
      )}
    </main>
  );
}
