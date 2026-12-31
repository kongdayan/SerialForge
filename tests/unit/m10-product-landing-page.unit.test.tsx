import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App, resolveInitialSurface } from '../../src/app/App';
import {
  getLandingPath,
  getSiteRootPath,
  getWorkbenchPath,
  isWorkbenchPath,
  siteCoiServiceWorkerPath,
  siteTailcatAssetBaseUrl,
} from '../../src/lib/routes';
import landingCss from '../../src/styles/landing.css?inline';
import { sessions, useBench } from '../../src/stores/workbench';
import { syncRootThemeAttributes } from '../../src/themes/appearance';

describe('M10 Apple-style Product Launch Homepage, dedicated /app/ URL & top-left back navigation', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const initial = useBench.getInitialState();
    useBench.setState(initial, true);
    syncRootThemeAttributes(initial.uiTheme, initial.theme, initial.themeMode);
  });

  afterEach(async () => {
    await act(async () => {
      await sessions.simulator.disconnect();
    });
    cleanup();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('resolves dedicated /app/ URLs and site-root assets cleanly across root and GitHub Pages subpaths', () => {
    expect(landingCss).not.toMatch(/!important/i);
    expect(isWorkbenchPath('/SerialForge/')).toBe(false);
    expect(isWorkbenchPath('/SerialForge/app/')).toBe(true);
    expect(isWorkbenchPath('/SerialForge/app')).toBe(true);
    expect(isWorkbenchPath('/app/')).toBe(true);

    expect(getSiteRootPath('/SerialForge/app/')).toBe('/SerialForge/');
    expect(getSiteRootPath('/SerialForge/app/index.html')).toBe('/SerialForge/');
    expect(getWorkbenchPath({ pathname: '/SerialForge/' })).toBe('/SerialForge/app/');
    expect(getLandingPath({ pathname: '/SerialForge/app/' })).toBe('/SerialForge/');

    expect(siteCoiServiceWorkerPath({ pathname: '/' })).toBe('./coi-serviceworker.js');
    expect(siteCoiServiceWorkerPath({ pathname: '/SerialForge/app/' })).toBe(
      '/SerialForge/coi-serviceworker.js',
    );
    expect(
      siteTailcatAssetBaseUrl({
        pathname: '/SerialForge/app/',
        origin: 'https://kongdayan.github.io',
        href: 'https://kongdayan.github.io/SerialForge/app/',
      }),
    ).toBe('https://kongdayan.github.io/SerialForge/tailcat/');

    expect(resolveInitialSurface({ pathname: '/SerialForge/', hash: '', search: '' })).toBe('landing');
    expect(resolveInitialSurface({ pathname: '/SerialForge/app/', hash: '', search: '' })).toBe('workbench');
    expect(resolveInitialSurface({ pathname: '/app/', hash: '', search: '' })).toBe('workbench');
    expect(resolveInitialSurface({ pathname: '/', hash: '#tc=abcdef', search: '' })).toBe('workbench');
    expect(resolveInitialSurface({ pathname: '/', hash: '#profile=xyz', search: '' })).toBe('workbench');
  });

  it('navigates between / and /app/ with clean URLs, top-left ← 首页 back button, and browser popstate', async () => {
    await act(async () => {
      render(<App initialSurface="landing" />);
    });

    expect(document.documentElement.dataset.surface).toBe('landing');
    expect(window.location.pathname).toBe('/');

    // Switch live showcase theme & test interactive Log-to-Rule demo
    fireEvent.click(screen.getByRole('button', { name: '极简 · Geist' }));
    expect(document.documentElement.dataset.uiTheme).toBe('geist-studio');

    fireEvent.click(screen.getByRole('button', { name: '嵌入式 NDJSON 遥测' }));
    expect(screen.getByText('imu.pitch')).toBeTruthy();

    // Launch link points to real dedicated /app/ URL (no #app hash!)
    const launchLink = screen.getByRole('link', { name: '立即启动在线工作台' });
    expect(launchLink.getAttribute('href')).toBe('/app/');

    await act(async () => {
      fireEvent.click(launchLink);
    });
    expect(document.documentElement.dataset.surface).toBe('workbench');
    expect(window.location.pathname).toBe('/app/');
    expect(window.location.hash).toBe('');

    // Top-left prominent ← 首页 back link points to / and switches back cleanly
    const backHomeLink = screen.getByLabelText('返回产品首页');
    expect(backHomeLink.getAttribute('href')).toBe('/');
    await act(async () => {
      fireEvent.click(backHomeLink);
    });
    expect(document.documentElement.dataset.surface).toBe('landing');
    expect(window.location.pathname).toBe('/');
    expect(screen.getByText(/返回工作台 \(\/app\/\)/)).toBeTruthy();

    // Browser Back/Forward popstate returns to /app/ seamlessly
    await act(async () => {
      window.history.pushState({ surface: 'workbench' }, '', '/app/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(document.documentElement.dataset.surface).toBe('workbench');
    expect(window.location.pathname).toBe('/app/');
  });
});
