import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../src/app/App';
import {
  buildFeedbackPayload,
  FEEDBACK_EMAIL,
  GITHUB_ISSUES_NEW_URL,
} from '../../src/features/feedback/FeedbackModal';
import { sessions, useBench } from '../../src/stores/workbench';
import {
  loadUiPreferences,
  syncRootThemeAttributes,
  UI_PREFERENCES_STORAGE_KEY,
} from '../../src/themes/appearance';
import { uiThemes } from '../../src/themes/registry';

describe('Short theme abbreviations, Auto dark mode, Feedback channels & UX shortcuts', () => {
  beforeEach(() => {
    localStorage.clear();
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
    vi.restoreAllMocks();
  });

  it('uses concise 2-character shortLabels on the topbar and concise labels in the picker', async () => {
    expect(uiThemes.map((t) => t.shortLabel)).toEqual(['工业', 'M3', '极简', '原生']);
    await act(async () => {
      render(<App />);
    });
    expect(screen.getByLabelText('选择界面主题').textContent).toContain('工业');
  });

  it('supports 1-click Auto system dark mode button and reacts live to OS prefers-color-scheme changes', async () => {
    let osDark = true;
    const listeners = new Set<(e: MediaQueryListEvent) => void>();
    const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? osDark : false,
      media: query,
      addEventListener: (_type: string, fn: (e: MediaQueryListEvent) => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: (e: MediaQueryListEvent) => void) => listeners.delete(fn),
    }));
    vi.stubGlobal('matchMedia', matchMediaMock);

    await act(async () => {
      render(<App />);
    });

    const autoBtn = screen.getByLabelText('自动深浅色');
    expect(autoBtn.getAttribute('aria-pressed')).toBe('false');

    // Enable Auto dark mode via topbar button -> OS is currently dark
    fireEvent.click(autoBtn);
    expect(autoBtn.getAttribute('aria-pressed')).toBe('true');
    expect(document.documentElement.dataset.themeMode).toBe('system');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(loadUiPreferences()).toEqual({ uiTheme: 'industrial', theme: 'system' });

    // Simulate OS flipping from Dark to Light at sunrise
    act(() => {
      osDark = false;
      for (const listener of listeners) {
        listener({ matches: false } as MediaQueryListEvent);
      }
    });
    expect(document.documentElement.dataset.themeMode).toBe('system');
    expect(document.documentElement.dataset.theme).toBe('light');

    // Clicking Auto again locks the current appearance
    fireEvent.click(autoBtn);
    expect(autoBtn.getAttribute('aria-pressed')).toBe('false');
    expect(document.documentElement.dataset.themeMode).toBe('light');
    expect(JSON.parse(localStorage.getItem(UI_PREFERENCES_STORAGE_KEY)!)).toEqual({
      uiTheme: 'industrial',
      theme: 'light',
    });
  });

  it('builds GitHub Issue and support@anserlabs.com email feedback links and copies recipient/body with toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    const payload = buildFeedbackPayload({
      category: 'hardware',
      title: '新增沁恒 CH343 高速波特率预设',
      details: '建议支持 6Mbps 波特率快捷项',
      contact: 'dev@example.com',
      includeDiag: true,
      diagnostics: 'App: SerialForge v2.0.0',
    });
    expect(payload.githubUrl.startsWith(GITHUB_ISSUES_NEW_URL)).toBe(true);
    expect(decodeURIComponent(payload.githubUrl)).toContain('[Hardware] 新增沁恒 CH343 高速波特率预设');
    expect(decodeURIComponent(payload.githubUrl)).toContain('labels=hardware');
    expect(payload.mailtoUrl.startsWith(`mailto:${FEEDBACK_EMAIL}?`)).toBe(true);
    expect(decodeURIComponent(payload.mailtoUrl)).toContain('建议支持 6Mbps 波特率快捷项');

    await act(async () => {
      render(<App />);
    });

    fireEvent.click(screen.getByLabelText('意见反馈'));
    const dialog = within(screen.getByRole('dialog', { name: '意见反馈与快捷键' }));
    fireEvent.change(dialog.getByLabelText('反馈标题'), {
      target: { value: '建议增加帧间隔快捷切换' },
    });
    fireEvent.change(dialog.getByLabelText('详细说明'), {
      target: { value: 'Modbus RTU 调试时经常切换 20ms 与 50ms' },
    });

    const ghLink = dialog.getByRole('link', { name: '在 GitHub 提交 Issue' });
    expect(ghLink.getAttribute('href')).toContain('https://github.com/kongdayan/SerialForge/issues/new?');
    expect(decodeURIComponent(ghLink.getAttribute('href')!)).toContain('建议增加帧间隔快捷切换');

    const mailLink = dialog.getByRole('link', { name: '发送邮件至 support@anserlabs.com' });
    expect(mailLink.getAttribute('href')).toContain('mailto:support@anserlabs.com?');
    expect(decodeURIComponent(mailLink.getAttribute('href')!)).toContain('Modbus RTU 调试时经常切换');

    await act(async () => {
      fireEvent.click(dialog.getByLabelText('复制反馈邮箱'));
    });
    expect(writeText).toHaveBeenCalledWith('support@anserlabs.com');
    expect(screen.getByTestId('sf-toast').textContent).toContain('support@anserlabs.com');
  });

  it('supports Alt+1..4 module switching, Alt+B rail toggle, and terminal empty-filter clearing', async () => {
    await act(async () => {
      render(<App />);
    });

    // Clear terminal filter empty-state flow
    const filter = screen.getByLabelText('过滤终端日志');
    fireEvent.change(filter, { target: { value: 'NON_EXISTENT_KEYWORD_XYZ' } });
    expect(screen.getByText(/无匹配「NON_EXISTENT_KEYWORD_XYZ」的日志帧/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('清除日志过滤'));
    expect((filter as HTMLInputElement).value).toBe('');

    // Alt+2 switches to 实时数据解析
    fireEvent.keyDown(window, { key: '2', altKey: true });
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('实时数据解析');

    // Alt+B collapses LeftRail
    fireEvent.keyDown(window, { key: 'b', altKey: true });
    expect(document.querySelector('[data-hide-rail="true"]')).toBeTruthy();
  });
});
