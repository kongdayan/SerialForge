import type { RemoteViewerSession } from '../core/tailcat/RemoteViewerSession';
import { RemoteViewerWorkbench } from '../features/tailcat/RemoteViewerWorkbench';
import {
  ProtocolPlaygroundModal,
  BindAttributeModal,
} from '../features/protocol-playground/ProtocolPlaygroundModal';
import { FeedbackModal } from '../features/feedback/FeedbackModal';
import { ProductLandingPage } from '../features/landing/ProductLandingPage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { TopInstrumentBar } from '../features/connections/TopInstrumentBar';
import { LeftRail } from '../features/connections/LeftRail';
import { SharedProfileBanner } from '../features/thing-model/DeviceDiscoveryHub';
import { ThingModelPanel, PreviewBar } from '../features/thing-model/ThingModelPanel';
import { OscilloscopeCanvas } from '../renderers/scope/OscilloscopeCanvas';
import { StreamConsole } from '../renderers/terminal/StreamConsole';
import { LiveDataExtractorPanel } from '../features/extractor/LiveDataExtractorPanel';
import {
  update,
  useBench,
  resumeLocalWorkbench,
  setUiAppearance,
  setUiTheme,
  syncSystemAppearance,
} from '../stores/workbench';
import type { UiThemeId } from '../themes/types';
import { subscribeSystemAppearance, syncRootThemeAttributes } from '../themes/appearance';
import { getLandingPath, getWorkbenchPath, isWorkbenchPath } from '../lib/routes';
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

export type AppSurface = 'workbench' | 'landing';

export function resolveInitialSurface(
  loc: Pick<Location, 'pathname' | 'hash' | 'search'> = location,
): AppSurface {
  if (__SERIALFORGE_SINGLEFILE__) return 'workbench';
  if (isWorkbenchPath(loc.pathname || '/')) return 'workbench';
  const hash = loc.hash || '';
  if (
    hash === '#app' ||
    hash === '#workbench' ||
    hash.startsWith('#tc=') ||
    hash.startsWith('#profile=')
  ) {
    return 'workbench';
  }
  if (loc.search) {
    const params = new URLSearchParams(loc.search);
    if (params.get('app') === '1' || params.has('uiTheme') || params.get('feedback') === '1') {
      return 'workbench';
    }
  }
  return 'landing';
}

export function App({
  viewer,
  initialSurface = 'workbench',
}: {
  viewer?: RemoteViewerSession;
  initialSurface?: AppSurface;
} = {}) {
  const [remote, setRemote] = useState(viewer);
  const [surface, setSurface] = useState<AppSurface>(viewer ? 'workbench' : initialSurface);
  const [visitedWorkbench, setVisitedWorkbench] = useState<boolean>(
    () => viewer !== undefined || initialSurface === 'workbench',
  );
  const theme = useBench((s) => s.theme);
  const themeMode = useBench((s) => s.themeMode);
  const uiTheme = useBench((s) => s.uiTheme);

  useLayoutEffect(() => {
    syncRootThemeAttributes(uiTheme, theme, themeMode);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.surface = remote ? 'workbench' : surface;
    }
  }, [uiTheme, theme, themeMode, surface, remote]);

  useEffect(() => {
    return subscribeSystemAppearance(() => {
      syncSystemAppearance();
    });
  }, []);

  useEffect(() => {
    const syncFromLocation = () => {
      const next = resolveInitialSurface(location);
      if (next === 'workbench') {
        setVisitedWorkbench(true);
        resumeLocalWorkbench();
      }
      setSurface(next);
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  function openWorkbench(preferredTheme?: UiThemeId) {
    if (preferredTheme) setUiTheme(preferredTheme);
    setVisitedWorkbench(true);
    setSurface('workbench');
    resumeLocalWorkbench();
    try {
      const targetUrl = getWorkbenchPath(location);
      if (!isWorkbenchPath(location.pathname)) {
        history.pushState({ surface: 'workbench' }, '', targetUrl);
      } else if (location.hash === '#home') {
        history.replaceState({ surface: 'workbench' }, '', targetUrl);
      }
    } catch {
      /* Ignore opaque origin history restrictions */
    }
  }

  function openLanding() {
    setSurface('landing');
    try {
      const targetUrl = getLandingPath(location);
      if (isWorkbenchPath(location.pathname) || location.hash === '#app' || location.hash === '#workbench') {
        history.pushState({ surface: 'landing' }, '', targetUrl);
      }
    } catch {
      /* Ignore opaque origin history restrictions */
    }
    try {
      if (!/jsdom/i.test(globalThis.navigator?.userAgent ?? '')) {
        window.scrollTo?.({ top: 0 });
      }
    } catch {
      /* Ignore scroll restrictions */
    }
  }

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
  if (surface === 'landing') {
    return (
      <ProductLandingPage
        hasActiveWorkbench={visitedWorkbench}
        onOpenWorkbench={openWorkbench}
      />
    );
  }
  return <LocalWorkbench onOpenLanding={openLanding} />;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function LocalWorkbench({ onOpenLanding }: { onOpenLanding?: () => void }) {
  const lab = useBench((s) => s.playground);
  const feedbackOpen = useBench((s) => s.feedbackOpen);
  const binding = useBench((s) => s.binding);
  const source = useBench((s) => s.index + s.source);
  const error = useBench((s) => s.error);
  const notice = useBench((s) => s.notice);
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
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === '1' || key === '2' || key === '3' || key === '4') {
          const nextTab = moduleTabs[Number(key) - 1];
          if (nextTab) {
            e.preventDefault();
            update({ jump: undefined });
            setView(nextTab.key);
          }
        } else if (key === 'b') {
          e.preventDefault();
          setHideRail((prev) => !prev);
        } else if (key === 'd') {
          e.preventDefault();
          const currentTheme = useBench.getState().theme;
          setUiAppearance(currentTheme === 'dark' ? 'light' : 'dark');
        }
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
      topBar={<TopInstrumentBar onOpenLanding={onOpenLanding} />}
      footer={<PreviewBar />}
      overlays={
        <>
          {lab && <ProtocolPlaygroundModal />}
          {feedbackOpen && <FeedbackModal onClose={() => update({ feedbackOpen: false })} />}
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
          {notice && (
            <div role="status" aria-live="polite" data-testid="sf-toast" className="sf-toast">
              <CheckCircle2 aria-hidden="true" />
              <span>{notice}</span>
            </div>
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
          {view !== 'model' && <SharedProfileBanner />}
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
