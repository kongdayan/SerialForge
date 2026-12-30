import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App, resolveInitialSurface } from '../../src/app/App';
import landingCss from '../../src/styles/landing.css?inline';
import { sessions, useBench } from '../../src/stores/workbench';
import { syncRootThemeAttributes } from '../../src/themes/appearance';

describe('M10 Apple-style Product Launch Homepage, interactive demos & workbench transitions', () => {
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

  it('maintains zero !important in landing.css and routes root visits to landing while deep links enter workbench', () => {
    expect(landingCss).not.toMatch(/!important/i);
    expect(resolveInitialSurface({ hash: '', search: '' })).toBe('landing');
    expect(resolveInitialSurface({ hash: '#community', search: '' })).toBe('landing');
    expect(resolveInitialSurface({ hash: '#app', search: '' })).toBe('workbench');
    expect(resolveInitialSurface({ hash: '#tc=abcdef', search: '' })).toBe('workbench');
    expect(resolveInitialSurface({ hash: '#profile=xyz', search: '' })).toBe('workbench');
    expect(resolveInitialSurface({ hash: '', search: '?uiTheme=geist-studio' })).toBe('workbench');
    expect(resolveInitialSurface({ hash: '', search: '?feedback=1' })).toBe('workbench');
    expect(resolveInitialSurface({ hash: '', search: '?app=1' })).toBe('workbench');
  });

  it('renders interactive 4-theme showcase, live Log-to-Rule demo, performance comparison, and demand/community hub', async () => {
    await act(async () => {
      render(<App initialSurface="landing" />);
    });

    expect(document.documentElement.dataset.surface).toBe('landing');
    expect(screen.getByTestId('product-landing-page')).toBeTruthy();
    expect(screen.getByText(/串口调试，免装直连/)).toBeTruthy();

    // Switch live showcase theme on the landing page
    fireEvent.click(screen.getByRole('button', { name: '极简 · Geist' }));
    expect(document.documentElement.dataset.uiTheme).toBe('geist-studio');

    // Interactive Log-to-Rule engine demo updates inferred rules live
    fireEvent.click(screen.getByRole('button', { name: '嵌入式 NDJSON 遥测' }));
    expect(screen.getByText('imu.pitch')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('首页自然语言解析约束'), {
      target: { value: '只提取vbat' },
    });
    expect(screen.queryByText('imu.pitch')).toBeNull();
    expect(screen.getByText('battery.vbat')).toBeTruthy();

    // Demand collection composer builds GitHub Issue & support@anserlabs.com email links
    fireEvent.click(screen.getByRole('button', { name: /CAN-UART \/ MAVLink 协议套件/ }));
    fireEvent.change(screen.getByPlaceholderText(/希望支持移远 EC800M/), {
      target: { value: '希望内置移远 EC800M Cat.1 AT 指令模板' },
    });
    const ghIssue = screen.getByRole('link', { name: '在 GitHub 提交需求 Issue' });
    expect(decodeURIComponent(ghIssue.getAttribute('href')!)).toContain('移远 EC800M');
    expect(decodeURIComponent(ghIssue.getAttribute('href')!)).toContain('MAVLink');
    const mailLink = screen.getByRole('link', { name: '发送需求邮件至 support@anserlabs.com' });
    expect(mailLink.getAttribute('href')).toContain('mailto:support@anserlabs.com?');

    // 0-reload transition into Workbench and back to Landing Page
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '立即启动在线工作台' }));
    });
    expect(document.documentElement.dataset.surface).toBe('workbench');
    expect(screen.getByRole('tab', { name: '串口收发助手' })).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByLabelText('返回产品首页'));
    });
    expect(document.documentElement.dataset.surface).toBe('landing');
    expect(screen.getByTestId('product-landing-page')).toBeTruthy();
  });
});
