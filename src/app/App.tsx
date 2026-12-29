import type { RemoteViewerSession } from '../core/tailcat/RemoteViewerSession';
import { RemoteViewerWorkbench } from '../features/tailcat/RemoteViewerWorkbench';
import {
  ProtocolPlaygroundModal,
  BindAttributeModal,
} from '../features/protocol-playground/ProtocolPlaygroundModal';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { TopInstrumentBar } from '../features/connections/TopInstrumentBar';
import { LeftRail } from '../features/connections/LeftRail';
import { ThingModelPanel, PreviewBar } from '../features/thing-model/ThingModelPanel';
import { OscilloscopeCanvas } from '../renderers/scope/OscilloscopeCanvas';
import { StreamConsole } from '../renderers/terminal/StreamConsole';
import { update, useBench, resumeLocalWorkbench } from '../stores/workbench';

import { LiveDataExtractorPanel } from '../features/extractor/LiveDataExtractorPanel';

const views = [
  ['console', '串口收发助手'],
  ['extractor', '实时数据解析'],
  ['model', '参数与指令表'],
  ['scope', '波形示波与频谱'],
] as const;
export function App({ viewer }: { viewer?: RemoteViewerSession } = {}) {
  const [remote, setRemote] = useState(viewer);
  if (remote)
    return (
      <RemoteViewerWorkbench
        viewer={remote}
        exit={() => {
          remote.dispose();
          setRemote(undefined);
          resumeLocalWorkbench();
        }}
      />
    );
  return <LocalWorkbench />;
}
function LocalWorkbench() {
  const lab = useBench((s) => s.playground);
  const binding = useBench((s) => s.binding);
  const theme = useBench((s) => s.theme);
  const source = useBench((s) => s.index + s.source);
  const error = useBench((s) => s.error);
  const [view, setView] = useState<(typeof views)[number][0]>('console');
  const [rail, setRail] = useState(false);
  const [hideRail, setHideRail] = useState(false);
  const [split, setSplit] = useState(false);
  const splittable = view === 'scope' || view === 'extractor';
  const divided = splittable && split;
  const consoleVisible = view === 'console' || divided;
  const jump = useBench((s) => s.jump);
  useEffect(() => {
    if (jump && !(view === 'scope' && divided)) setView(jump.from === 'scope' ? 'console' : 'scope');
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
  function divider(side: 'left' | 'height') {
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
          const rect = e.currentTarget.parentElement!.getBoundingClientRect();
          const value = side === 'left' ? e.clientX - rect.left : e.clientY - rect.top;
          bench.current!.style.setProperty('--' + side, value + 'px');
        }}
      />
    );
  }
  return (
    <main className="workbench" data-view={view} data-rail={rail} data-hide-rail={hideRail}>
      <TopInstrumentBar />
      <div className="bench" ref={bench}>
        {!hideRail && <LeftRail key={'rail-' + source} />}
        {!hideRail && divider('left')}
        <div className="modules">
          <div className="module-bar">
            <button
              className="rail-collapse"
              aria-pressed={hideRail}
              title="折叠或展开左侧 PuTTY 串口配置栏"
              onClick={() => setHideRail(!hideRail)}
            >
              {hideRail ? '» 展开配置' : '« 隐藏配置'}
            </button>
            <button className="rail-toggle" aria-expanded={rail} onClick={() => setRail(!rail)}>
              {rail ? '收起' : '连接'}
            </button>
            <nav role="tablist" aria-label="工作模块">
              {views.map(([key, title], i) => (
                <button
                  key={key}
                  id={'tab-' + key}
                  role="tab"
                  aria-selected={key === view}
                  tabIndex={key === view ? 0 : -1}
                  aria-controls="module"
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                    const next =
                      views[(i + (e.key === 'ArrowRight' ? 1 : -1) + views.length) % views.length]!;
                    const button = document.getElementById('tab-' + next[0])!;
                    button.focus();
                    button.click();
                  }}
                  onClick={() => {
                    update({ jump: undefined });
                    setView(key);
                    setRail(false);
                  }}
                >
                  {title}
                </button>
              ))}
            </nav>
            {splittable && (
              <button
                className="split-toggle"
                aria-pressed={split}
                title="与串口终端上下分屏"
                onClick={() => setSplit(!split)}
              >
                {split ? '取消分屏' : '与终端分屏'}
              </button>
            )}
          </div>
          <div
            id="module"
            role="tabpanel"
            aria-labelledby={'tab-' + view}
            className={divided ? 'middle split' : 'middle'}
            key={source}
          >
            {view === 'scope' && <OscilloscopeCanvas />}
            {view === 'extractor' && <LiveDataExtractorPanel />}
            {view === 'model' && <ThingModelPanel />}
            {divided && divider('height')}
            <StreamConsole active={consoleVisible} />
          </div>
        </div>
      </div>
      <PreviewBar />
      {lab && <ProtocolPlaygroundModal />}
      {binding && <BindAttributeModal />}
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
