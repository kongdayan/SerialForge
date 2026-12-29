import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { run, sessions } from './stores/workbench';
import './styles/workbench.css';

// Start only the local demo. A hardware connection always needs a user gesture.
void run(() => sessions.simulator.connect());
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
