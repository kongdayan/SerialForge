import './themes/registry';
import { takeRemoteViewerRoute } from './core/tailcat/RemoteViewerSession';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, resolveInitialSurface } from './app/App';
import { getWorkbenchPath, isWorkbenchPath } from './lib/routes';
import { update, useBench, importProfile, restoreUiPreferences, run, sessions } from './stores/workbench';
import { decodeProfileHash } from './profiles/urlCodec';
import './styles/workbench.css';

restoreUiPreferences();

// Start only the local demo when entering the workbench directly.
// A hardware connection always needs a user gesture.
const viewer = takeRemoteViewerRoute();
const initialSurface = viewer ? 'workbench' : resolveInitialSurface();

if (!viewer && (location.hash === '#app' || location.hash === '#workbench') && !isWorkbenchPath(location.pathname)) {
  try {
    history.replaceState({ surface: 'workbench' }, '', getWorkbenchPath(location) + location.search);
  } catch {
    /* Ignore opaque origin history restrictions */
  }
}

if (!viewer && location.hash.startsWith('#profile=')) {
  const initial = useBench.getState().runtime;
  void run(async () => {
    const pendingSharedProfile = await decodeProfileHash(location.hash);
    update({ pendingSharedProfile });
    if (initial === useBench.getState().runtime) importProfile(pendingSharedProfile, 'shared');
  });
} else if (!viewer && initialSurface === 'workbench') {
  void run(() => sessions.simulator.connect());
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App viewer={viewer} initialSurface={initialSurface} />
  </StrictMode>,
);
