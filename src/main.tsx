import './themes/registry';
import { takeRemoteViewerRoute } from './core/tailcat/RemoteViewerSession';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { importProfile, restoreUiPreferences, run, sessions } from './stores/workbench';
import { decodeProfileHash } from './profiles/urlCodec';
import './styles/workbench.css';

restoreUiPreferences();

// Start only the local demo. A hardware connection always needs a user gesture.
const viewer = takeRemoteViewerRoute();
if (!viewer && location.hash.startsWith('#profile=')) {
  void run(async () => importProfile(await decodeProfileHash(location.hash)));
} else if (!viewer) void run(() => sessions.simulator.connect());
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App viewer={viewer} />
  </StrictMode>,
);
