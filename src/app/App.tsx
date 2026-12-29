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
import { LiveDataExtractorPanel } from '../features/extractor/LiveDataExtractorPanel';
import { update, useBench, resumeLocalWorkbench } from '../stores/workbench';
import { syncRootThemeAttributes } from '../themes/appearance';
import { ModuleNavigation, WorkbenchShell } from '../components/layout/workbench-shell';
import { ResizeHandle } from '../components/layout/resize-handle';
import { Alert } from '../components/ui/alert';
import { Button } from '../components/ui/button';

const moduleTabs = [
  { key: 'console', title: '串口收发助手' },
  { key: 'extractor', title: '实时数据解析' },
  { key: 'model', title: '参数与指令表' },
  { key: 'scope', title: '波形示波与频谱' },
] as const;

type ModuleKey = (typeof moduleTabs)[number]['key'];

export function App({ viewer }: { viewer?: RemoteViewerSession } = {}) {
  const [remote, setRemote] = useState(viewer);
  const theme = useBench((s) => s.theme);
  const uiTheme = useBench((s) => s.uiTheme);

  useLayoutEffect(() => {
    syncRootThemeAttributes(uiTheme, theme);
  }, [uiTheme, theme]);

  if (remote) {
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
  }
  return <LocalWorkbench />;
}

function LocalWorkbench() {
  const lab = useBench((s) => s.playground);
  const binding = useBench((s) => s.binding);
  const source = useBench((s) => s.index + s.source);
  const error = useBench((s) => s.error);
  const [view, setView] = useState<ModuleKey>('console');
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

  return (
    <WorkbenchShell
      data-view={view}
      data-rail={rail}
      data-hide-rail={hideRail}
      topBar={<TopInstrumentBar />}
      footer={<PreviewBar />}
      overlays={
        <>
          {lab && <ProtocolPlaygroundModal />}
          {binding && <BindAttributeModal />}
          {error && (
            <Alert floating variant="destructive">
              <span>{error}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="关闭提示"
                onClick={() => update({ error: '' })}
              >
                <X aria-hidden="true" />
              </Button>
            </Alert>
          )}
        </>
      }
    >
      <div className="bench" ref={bench}>
        {!hideRail && <LeftRail key={'rail-' + source} />}
        {!hideRail && <ResizeHandle side="left" targetRef={bench} />}
        <div className="modules">
          <ModuleNavigation
            tabs={moduleTabs}
            activeTab={view}
            onSelectTab={(key) => {
              update({ jump: undefined });
              setView(key);
              setRail(false);
            }}
            hideRail={hideRail}
            onToggleHideRail={() => setHideRail(!hideRail)}
            mobileRailOpen={rail}
            onToggleMobileRail={() => setRail(!rail)}
            splittable={splittable}
            split={split}
            onToggleSplit={() => setSplit(!split)}
          />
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
            {divided && <ResizeHandle side="height" targetRef={bench} />}
            <StreamConsole active={consoleVisible} />
          </div>
        </div>
      </div>
    </WorkbenchShell>
  );
}
