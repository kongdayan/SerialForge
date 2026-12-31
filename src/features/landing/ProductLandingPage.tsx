import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  Activity,
  ArrowUpRight,
  Cable,
  Check,
  Code2,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  GitBranch,
  Layers,
  Mail,
  MessageSquarePlus,
  Monitor,
  Moon,
  Radio,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
} from 'lucide-react';
import { analyzeLogs } from '../../core/extractor/LogRuleAgent';
import { summary } from '../../core/extractor/CustomExtractorEngine';
import { agentOwner, freezeSamples } from '../../core/extractor/SampleSnapshot';
import {
  FEEDBACK_EMAIL,
  GITHUB_ISSUES_NEW_URL,
  buildFeedbackPayload,
} from '../feedback/FeedbackModal';
import { getWorkbenchPath, isPlainLeftClick, siteOfflineBundleHref } from '../../lib/routes';
import { notify, setUiAppearance, setUiTheme, useBench } from '../../stores/workbench';
import { uiThemes } from '../../themes/registry';
import type { UiThemeId } from '../../themes/types';

export const GITHUB_REPO_URL = 'https://github.com/kongdayan/SerialForge';
export const ANSERLABS_URL = 'https://anserlabs.com';

interface ShowcaseThemePreset {
  id: UiThemeId;
  tagline: string;
  light: Record<string, string>;
  dark: Record<string, string>;
  geometry: Record<string, string>;
}

const SHOWCASE_PRESETS: Record<UiThemeId, ShowcaseThemePreset> = {
  industrial: {
    id: 'industrial',
    tagline: '0px 蚀刻钢框 · 高密度串口仪器台',
    geometry: {
      '--mock-radius': '0px',
      '--mock-panel-radius': '0px',
      '--mock-ctrl-radius': '0px',
      '--mock-btn-radius': '0px',
      '--mock-tab-radius': '0px',
      '--mock-gap': '5px',
      '--mock-font': "-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    },
    light: {
      '--mock-chassis': '#D6D9DE',
      '--mock-panel': '#ECEEF1',
      '--mock-well': '#FFFFFF',
      '--mock-ink': '#0F1216',
      '--mock-muted': '#4E5661',
      '--mock-border': '#A4ACB6',
      '--mock-topbar-bg': '#18202A',
      '--mock-topbar-fg': '#D8E0E8',
      '--mock-primary': '#004A99',
      '--mock-primary-fg': '#FFFFFF',
      '--mock-tab-active-bg': '#FFFFFF',
      '--mock-tab-active-fg': '#004A99',
      '--trace-1': '#004A99',
      '--trace-2': '#107430',
      '--trace-3': '#A84E00',
    },
    dark: {
      '--mock-chassis': '#0C0F12',
      '--mock-panel': '#14191F',
      '--mock-well': '#0E1217',
      '--mock-ink': '#E2E8F0',
      '--mock-muted': '#94A3B8',
      '--mock-border': '#2B3542',
      '--mock-topbar-bg': '#0A0D10',
      '--mock-topbar-fg': '#E2E8F0',
      '--mock-primary': '#4CA6FF',
      '--mock-primary-fg': '#08121E',
      '--mock-tab-active-bg': '#1D2632',
      '--mock-tab-active-fg': '#68B5FF',
      '--trace-1': '#4CA6FF',
      '--trace-2': '#34D399',
      '--trace-3': '#FBBF24',
    },
  },
  'm3-expressive': {
    id: 'm3-expressive',
    tagline: 'Material 3 动态色调容器 · 胶囊弹性形态',
    geometry: {
      '--mock-radius': '20px',
      '--mock-panel-radius': '16px',
      '--mock-ctrl-radius': '12px',
      '--mock-btn-radius': '999px',
      '--mock-tab-radius': '999px',
      '--mock-gap': '7px',
      '--mock-font': "'Google Sans', 'Inter', -apple-system, 'PingFang SC', sans-serif",
    },
    light: {
      '--mock-chassis': '#F7F2FA',
      '--mock-panel': '#F2ECF7',
      '--mock-well': '#FFFBFF',
      '--mock-ink': '#211B2A',
      '--mock-muted': '#554D61',
      '--mock-border': '#D6CCDF',
      '--mock-topbar-bg': '#EAE3F2',
      '--mock-topbar-fg': '#27183F',
      '--mock-primary': '#5B35AE',
      '--mock-primary-fg': '#FFFFFF',
      '--mock-tab-active-bg': '#5B35AE',
      '--mock-tab-active-fg': '#FFFFFF',
      '--trace-1': '#005AC2',
      '--trace-2': '#007452',
      '--trace-3': '#965300',
    },
    dark: {
      '--mock-chassis': '#131118',
      '--mock-panel': '#201B28',
      '--mock-well': '#18141F',
      '--mock-ink': '#ECE5F2',
      '--mock-muted': '#CEC4D9',
      '--mock-border': '#494152',
      '--mock-topbar-bg': '#2A2433',
      '--mock-topbar-fg': '#F3EAFE',
      '--mock-primary': '#D1BCFF',
      '--mock-primary-fg': '#260059',
      '--mock-tab-active-bg': '#D1BCFF',
      '--mock-tab-active-fg': '#260059',
      '--trace-1': '#66B9FF',
      '--trace-2': '#55E0AC',
      '--trace-3': '#FFC054',
    },
  },
  'geist-studio': {
    id: 'geist-studio',
    tagline: 'Linear / Geist 极简研发工作台 · 1px 细线层次',
    geometry: {
      '--mock-radius': '12px',
      '--mock-panel-radius': '10px',
      '--mock-ctrl-radius': '7px',
      '--mock-btn-radius': '7px',
      '--mock-tab-radius': '999px',
      '--mock-gap': '6px',
      '--mock-font': "'Geist', 'Inter', -apple-system, 'PingFang SC', sans-serif",
    },
    light: {
      '--mock-chassis': '#F4F4F5',
      '--mock-panel': '#FFFFFF',
      '--mock-well': '#FFFFFF',
      '--mock-ink': '#09090B',
      '--mock-muted': '#52525B',
      '--mock-border': '#E4E4E7',
      '--mock-topbar-bg': '#FFFFFF',
      '--mock-topbar-fg': '#09090B',
      '--mock-primary': '#1D4ED8',
      '--mock-primary-fg': '#FFFFFF',
      '--mock-tab-active-bg': '#EFF6FF',
      '--mock-tab-active-fg': '#174BC1',
      '--trace-1': '#00658A',
      '--trace-2': '#006840',
      '--trace-3': '#924D00',
    },
    dark: {
      '--mock-chassis': '#09090B',
      '--mock-panel': '#141418',
      '--mock-well': '#0E0E11',
      '--mock-ink': '#F4F4F5',
      '--mock-muted': '#A1A1AA',
      '--mock-border': '#27272A',
      '--mock-topbar-bg': '#09090B',
      '--mock-topbar-fg': '#F4F4F5',
      '--mock-primary': '#77B1FF',
      '--mock-primary-fg': '#081120',
      '--mock-tab-active-bg': '#152944',
      '--mock-tab-active-fg': '#98C5FF',
      '--trace-1': '#39CDF3',
      '--trace-2': '#41D69D',
      '--trace-3': '#FBBF24',
    },
  },
  'cupertino-hig': {
    id: 'cupertino-hig',
    tagline: 'macOS 原生桌面仪器 · 半透顶栏与立体分段控件',
    geometry: {
      '--mock-radius': '14px',
      '--mock-panel-radius': '11px',
      '--mock-ctrl-radius': '8px',
      '--mock-btn-radius': '8px',
      '--mock-tab-radius': '7px',
      '--mock-gap': '6px',
      '--mock-font': "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', sans-serif",
    },
    light: {
      '--mock-chassis': '#F2F2F7',
      '--mock-panel': '#F7F7FA',
      '--mock-well': '#FFFFFF',
      '--mock-ink': '#1C1C1E',
      '--mock-muted': '#575760',
      '--mock-border': '#D1D1D6',
      '--mock-topbar-bg': '#F6F6F9',
      '--mock-topbar-fg': '#1C1C1E',
      '--mock-primary': '#0058BD',
      '--mock-primary-fg': '#FFFFFF',
      '--mock-tab-active-bg': '#FFFFFF',
      '--mock-tab-active-fg': '#0058BD',
      '--trace-1': '#006782',
      '--trace-2': '#006B44',
      '--trace-3': '#944800',
    },
    dark: {
      '--mock-chassis': '#111113',
      '--mock-panel': '#242426',
      '--mock-well': '#1C1C1E',
      '--mock-ink': '#F5F5F7',
      '--mock-muted': '#B8B8C2',
      '--mock-border': '#44444A',
      '--mock-topbar-bg': '#202024',
      '--mock-topbar-fg': '#F5F5F7',
      '--mock-primary': '#6EB5FF',
      '--mock-primary-fg': '#06182C',
      '--mock-tab-active-bg': '#3A3A3F',
      '--mock-tab-active-fg': '#82C2FF',
      '--trace-1': '#5AC8FA',
      '--trace-2': '#5DDB99',
      '--trace-3': '#FFC15E',
    },
  },
};

const LOG_DEMO_PRESETS = [
  {
    id: 'kv',
    label: '键值传感器日志',
    hint: '',
    sample: [
      '[12:04:01.100] [INF] VBUS=12.08V I_PHASE=1.42A TEMP:41.6°C RPM=3120',
      '[12:04:01.200] [INF] VBUS=12.11V I_PHASE=1.48A TEMP:41.8°C RPM=3150',
      '[12:04:01.300] [INF] VBUS=12.05V I_PHASE=1.39A TEMP:42.0°C RPM=3140',
    ].join('\n'),
  },
  {
    id: 'ndjson',
    label: '嵌入式 NDJSON 遥测',
    hint: '',
    sample: [
      '{"imu":{"pitch":1.84,"roll":-0.42},"battery":{"vbat":3.98,"soc":86},"seq":101}',
      '{"imu":{"pitch":1.92,"roll":-0.38},"battery":{"vbat":3.97,"soc":86},"seq":102}',
      '{"imu":{"pitch":1.76,"roll":-0.45},"battery":{"vbat":3.97,"soc":85},"seq":103}',
    ].join('\n'),
  },
  {
    id: 'nmea',
    label: '带标签工业帧 / NMEA',
    hint: '',
    sample: [
      '$ENV,25.4,61.2,1013.25*4A',
      '$ENV,25.6,60.9,1013.20*4F',
      '$ENV,25.5,61.0,1013.22*4C',
    ].join('\n'),
  },
] as const;

const WISH_TAGS = [
  'Modbus RTU 寄存器读写面板',
  '新增蓝牙 / Wi-Fi 模组 AT 库',
  'CAN-UART / MAVLink 协议套件',
  '可拖拽自定义工控仪表盘',
  '自定义 JS / WASM 帧解码沙盒',
  '产线多工位批量质检报表',
] as const;

function buildWavePath(phase: number, amp: number, freq: number, yCenter: number): string {
  const pts: string[] = [];
  const width = 680;
  const steps = 68;
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * width;
    const t = (i / steps) * Math.PI * 2 * freq + phase;
    const y = yCenter + Math.sin(t) * amp + Math.cos(t * 2.2) * (amp * 0.22);
    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

export function ProductLandingPage({
  hasActiveWorkbench = false,
  onOpenWorkbench,
}: {
  hasActiveWorkbench?: boolean;
  onOpenWorkbench: (preferredTheme?: UiThemeId) => void;
}) {
  const theme = useBench((s) => s.theme);
  const themeMode = useBench((s) => s.themeMode);
  const uiTheme = useBench((s) => s.uiTheme);
  const runtimeState = useBench((s) => s.runtime.state);
  const [stageTab, setStageTab] = useState<'scope' | 'console' | 'discover'>('scope');
  const [phase, setPhase] = useState(0.6);

  // Live Log-to-Rule Agent playground state
  const [presetId, setPresetId] = useState<string>(LOG_DEMO_PRESETS[0].id);
  const [customLog, setCustomLog] = useState<string>(LOG_DEMO_PRESETS[0].sample);
  const [demoHint, setDemoHint] = useState<string>('');

  // Community feature request composer state
  const [selectedWishes, setSelectedWishes] = useState<string[]>([WISH_TAGS[0]]);
  const [reqTitle, setReqTitle] = useState('');
  const [reqDetails, setReqDetails] = useState('');
  const [reqContact, setReqContact] = useState('');
  const [copiedNote, setCopiedNote] = useState('');

  useEffect(() => {
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) return;
    const timer = setInterval(() => {
      setPhase((p) => (p + 0.18) % (Math.PI * 20));
    }, 90);
    return () => clearInterval(timer);
  }, []);

  const activePreset = SHOWCASE_PRESETS[uiTheme] ?? SHOWCASE_PRESETS.industrial;
  const stageVars = {
    ...activePreset.geometry,
    ...(theme === 'dark' ? activePreset.dark : activePreset.light),
  } as CSSProperties;

  const liveDemoAnalysis = useMemo(() => {
    try {
      const snap = freezeSamples(agentOwner(useBench.getState()), { paste: customLog });
      return analyzeLogs(snap, demoHint);
    } catch {
      return { candidates: [], unknown: [], rejected: 0 };
    }
  }, [customLog, demoHint]);

  const offlineHref =
    typeof location !== 'undefined' ? siteOfflineBundleHref(location) : './serialforge-offline.html';
  const workbenchHref =
    typeof location !== 'undefined' ? getWorkbenchPath(location) : './app/';
  const themedWorkbenchHref =
    typeof location !== 'undefined'
      ? getWorkbenchPath(location, { uiTheme })
      : `./app/?uiTheme=${uiTheme}`;

  function handleLaunchClick(
    e: React.MouseEvent<HTMLAnchorElement>,
    preferredTheme?: UiThemeId,
  ) {
    if (isPlainLeftClick(e)) {
      e.preventDefault();
      onOpenWorkbench(preferredTheme);
    }
  }

  const requestPayload = useMemo(() => {
    const wishLine = selectedWishes.length ? `期望特性标签：${selectedWishes.join('、')}\n\n` : '';
    return buildFeedbackPayload({
      category: 'feature',
      title: reqTitle.trim() || (selectedWishes[0] ? `需求投票：${selectedWishes[0]}` : 'SerialForge 新功能与协议适配建议'),
      details: wishLine + (reqDetails.trim() || '希望在后续版本支持上述场景与硬件协议。'),
      contact: reqContact,
      includeDiag: false,
      diagnostics: '',
    });
  }, [selectedWishes, reqTitle, reqDetails, reqContact]);

  function toggleWish(tag: string) {
    setSelectedWishes((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  }

  async function copyToClipboard(text: string, label: string) {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedNote(label);
      notify(label);
      setTimeout(() => setCopiedNote(''), 2400);
    } catch {
      setCopiedNote('请手动选中复制');
    }
  }

  const vbus = (12.04 + Math.sin(phase) * 0.08).toFixed(2);
  const current = (1.46 + Math.cos(phase * 1.3) * 0.11).toFixed(2);
  const temp = (41.5 + Math.sin(phase * 0.4) * 0.3).toFixed(1);

  return (
    <div className="sf-lp" data-testid="product-landing-page">
      {(runtimeState === 'connected' || hasActiveWorkbench) && (
        <div className="sf-lp-live-banner" role="status">
          <span>
            {runtimeState === 'connected'
              ? '后台串口会话保持连接中，收发与录波未中断'
              : '工作台已在当前标签页就绪'}
          </span>
          <a href={workbenchHref} onClick={(e) => handleLaunchClick(e)}>
            返回工作台 (/app/) →
          </a>
        </div>
      )}

      {/* Sticky Translucent Functional Navigation Layer */}
      <header className="sf-lp-nav">
        <div className="sf-lp-nav-inner">
          <a href="#top" className="sf-lp-brand">
            <span className="sf-lp-brand-mark" aria-hidden="true">
              SF
            </span>
            <span>SerialForge</span>
            <span className="sf-lp-release-pill">v2.0 开源版</span>
          </a>

          <nav className="sf-lp-nav-links" aria-label="产品首页章节">
            <a href="#showcase">界面预览</a>
            <a href="#agent">智能解析</a>
            <a href="#features">全栈能力</a>
            <a href="#performance">性能对比</a>
            <a href="#open-source">开源免费</a>
            <a href="#community">需求与社群</a>
          </nav>

          <div className="sf-lp-nav-actions">
            <div className="sf-lp-mode-seg" role="group" aria-label="首页外观模式">
              <button
                type="button"
                className="sf-lp-mode-btn"
                aria-pressed={themeMode === 'light'}
                title="浅色外观"
                onClick={() => setUiAppearance('light')}
              >
                <Sun aria-hidden="true" />
                <span>浅色</span>
              </button>
              <button
                type="button"
                className="sf-lp-mode-btn"
                aria-pressed={themeMode === 'dark'}
                title="深色外观"
                onClick={() => setUiAppearance('dark')}
              >
                <Moon aria-hidden="true" />
                <span>深色</span>
              </button>
              <button
                type="button"
                className="sf-lp-mode-btn"
                aria-pressed={themeMode === 'system'}
                title="自动跟随系统深浅色"
                onClick={() => setUiAppearance('system')}
              >
                <Monitor aria-hidden="true" />
                <span>自动</span>
              </button>
            </div>

            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="sf-lp-btn-secondary sm"
            >
              <GitBranch aria-hidden="true" />
              <span>GitHub</span>
            </a>

            <a
              href={workbenchHref}
              className="sf-lp-btn-primary sm"
              onClick={(e) => handleLaunchClick(e)}
            >
              <span>打开工作台</span>
            </a>
          </div>
        </div>
      </header>

      {/* Hero Stage & Live 4-Theme Interactive Instrument Frame */}
      <section id="top" className="sf-lp-hero">
        <div className="sf-lp-container">
          <div className="sf-lp-kicker">
            <span className="sf-lp-kicker-dot" aria-hidden="true" />
            <span>SerialForge 2.0 正式开源 · 浏览器原生硬件调试与实时遥测工作台</span>
          </div>

          <h1 className="sf-lp-title">
            串口调试，免装直连。
            <br />
            从原始帧到实时波形，一页贯通。
          </h1>

          <p className="sf-lp-lead">
            告别臃肿的安装包与手动导表清洗。打开浏览器即可直连物理串口、WebUSB、BLE 与远程桥接，内置智能日志规则推导引擎、60 fps 示波器与端到端加密实时分享。
          </p>

          <div className="sf-lp-cta-row">
            <a
              href={workbenchHref}
              className="sf-lp-btn-primary"
              onClick={(e) => handleLaunchClick(e)}
            >
              <Terminal aria-hidden="true" />
              <span>立即启动在线工作台</span>
            </a>

            <a
              href={offlineHref}
              download="serialforge-offline.html"
              className="sf-lp-btn-secondary"
            >
              <Download aria-hidden="true" />
              <span>下载单文件离线版 (820 KB)</span>
            </a>

            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="sf-lp-btn-secondary"
            >
              <GitBranch aria-hidden="true" />
              <span>GitHub 开源仓库</span>
            </a>
          </div>

          <div className="sf-lp-protocol-strip" aria-label="支持的传输层与协议">
            <span>Web Serial 物理串口</span>
            <span>·</span>
            <span>WebUSB 免驱 (CH34x / CP210x / FTDI / CDC)</span>
            <span>·</span>
            <span>BLE 蓝牙透传</span>
            <span>·</span>
            <span>Tailcat WireGuard 分享</span>
            <span>·</span>
            <span>MIT 永久免费</span>
          </div>

          {/* Interactive 4-Theme Instrument Showcase */}
          <div id="showcase" className="sf-lp-stage-controls">
            <div className="sf-lp-theme-pills" role="group" aria-label="实时预览四套界面设计系统">
              {uiThemes.map((item) => {
                const selected = item.id === uiTheme;
                const accentHex = item.preview[theme][2];
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="sf-lp-theme-pill"
                    aria-pressed={selected}
                    onClick={() => setUiTheme(item.id)}
                  >
                    <span
                      className="sf-lp-theme-swatch"
                      style={{ backgroundColor: accentHex }}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <a
              href={themedWorkbenchHref}
              className="sf-lp-btn-secondary sm"
              onClick={(e) => handleLaunchClick(e, uiTheme)}
            >
              <span>以「{uiThemes.find((t) => t.id === uiTheme)?.shortLabel}」主题进入工作台</span>
              <ArrowUpRight aria-hidden="true" />
            </a>
          </div>

          <div className="sf-lp-stage-frame">
            <div className="sf-lp-mock-window" style={stageVars}>
              <div className="sf-lp-mock-topbar">
                <span className="sf-lp-window-dots" aria-hidden="true">
                  <i style={{ backgroundColor: '#FF5F56' }} />
                  <i style={{ backgroundColor: '#FFBD2E' }} />
                  <i style={{ backgroundColor: '#27C93F' }} />
                </span>
                <strong>SerialForge · UART</strong>
                <span style={{ color: '#22C55E', fontWeight: 600 }}>● 已连接</span>
                <span>S1 · USB-Serial CH343 · 921600 8N1</span>
                <span style={{ marginLeft: 'auto', opacity: 0.85 }}>{activePreset.tagline}</span>
              </div>

              <div className="sf-lp-mock-body">
                <aside className="sf-lp-mock-rail" aria-label="界面预览左栏">
                  <div className="sf-lp-mock-box">
                    <div className="sf-lp-mock-kv">
                      <span>传输方式</span>
                      <strong>Web Serial</strong>
                    </div>
                    <div className="sf-lp-mock-kv">
                      <span>波特率</span>
                      <strong>921600 bps</strong>
                    </div>
                    <div className="sf-lp-mock-kv">
                      <span>校验 / 流控</span>
                      <strong>8N1 · None</strong>
                    </div>
                  </div>
                  <a
                    href={themedWorkbenchHref}
                    className="sf-lp-mock-cta"
                    onClick={(e) => handleLaunchClick(e, uiTheme)}
                  >
                    在真实工作台中打开连接
                  </a>
                  <div className="sf-lp-mock-box">
                    <div className="sf-lp-mock-kv">
                      <span>RX 吞吐</span>
                      <strong>48.6 KB/s</strong>
                    </div>
                    <div className="sf-lp-mock-kv">
                      <span>CRC / 解析错误</span>
                      <strong>0 / 0</strong>
                    </div>
                    <div className="sf-lp-mock-kv">
                      <span>环形缓冲占用</span>
                      <strong>6.4 / 28 MiB</strong>
                    </div>
                  </div>
                </aside>

                <div className="sf-lp-mock-main">
                  <div className="sf-lp-mock-tabs" role="group" aria-label="界面预览模块切换">
                    {(
                      [
                        ['scope', '实时波形与测点监控'],
                        ['console', '分屏终端与 218 条 AT 指令库'],
                        ['discover', '五路硬件参数发现'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className="sf-lp-mock-tab"
                        aria-pressed={stageTab === key}
                        onClick={() => setStageTab(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {stageTab === 'scope' && (
                    <div className="sf-lp-mock-scope">
                      <div className="sf-lp-mock-metrics">
                        <div className="sf-lp-mock-metric">
                          <small>母线电压 VBUS</small>
                          <strong style={{ color: 'var(--trace-1)' }}>{vbus} V</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>电机相电流 I_PHASE</small>
                          <strong style={{ color: 'var(--trace-2)' }}>{current} A</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>驱动板温度 TEMP</small>
                          <strong style={{ color: 'var(--trace-3)' }}>{temp} °C</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>渲染帧率 / 采样率</small>
                          <strong>60 fps · 1 kHz</strong>
                        </div>
                      </div>

                      <svg
                        className="sf-lp-wave-svg"
                        viewBox="0 0 680 128"
                        preserveAspectRatio="none"
                        aria-label="多通道实时示波预览"
                      >
                        <line x1="0" y1="32" x2="680" y2="32" stroke="currentColor" strokeOpacity="0.08" />
                        <line x1="0" y1="64" x2="680" y2="64" stroke="currentColor" strokeOpacity="0.12" />
                        <line x1="0" y1="96" x2="680" y2="96" stroke="currentColor" strokeOpacity="0.08" />
                        <path
                          d={buildWavePath(phase, 24, 2.2, 46)}
                          fill="none"
                          stroke="var(--trace-1)"
                          strokeWidth="2.2"
                        />
                        <path
                          d={buildWavePath(phase * 1.25 + 1.4, 18, 3.1, 82)}
                          fill="none"
                          stroke="var(--trace-2)"
                          strokeWidth="2"
                        />
                        <path
                          d={buildWavePath(phase * 0.6 + 2.5, 9, 1.3, 104)}
                          fill="none"
                          stroke="var(--trace-3)"
                          strokeWidth="1.8"
                        />
                      </svg>
                    </div>
                  )}

                  {stageTab === 'console' && (
                    <div className="sf-lp-mock-scope">
                      <div className="sf-lp-mock-metrics">
                        <div className="sf-lp-mock-metric">
                          <small>内置无线模组</small>
                          <strong>11 款模组</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>精选 AT 指令</small>
                          <strong>218 条即点即发</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>附加硬件校验</small>
                          <strong>Modbus CRC16 / CCITT</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>文本编码</small>
                          <strong>UTF-8 / GBK / HEX</strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {stageTab === 'discover' && (
                    <div className="sf-lp-mock-scope">
                      <div className="sf-lp-mock-metrics">
                        <div className="sf-lp-mock-metric">
                          <small>真机连接初始态</small>
                          <strong>0 虚构指令</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>观测值安全边界</small>
                          <strong>仅上报 · 不误发轮询</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>日志反向推导</small>
                          <strong>TX + RX 证据配对</strong>
                        </div>
                        <div className="sf-lp-mock-metric">
                          <small>代码生成 (⌘K)</small>
                          <strong>嵌入式 C 头文件</strong>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="sf-lp-mock-term">
                    <div>
                      <span style={{ color: '#60A5FA' }}>10:50:12.104 RX</span>{' '}
                      {`VBUS=${vbus}V I_PHASE=${current}A TEMP:${temp}C STATE=FOC_CLOSED_LOOP`}
                    </div>
                    <div>
                      <span style={{ color: '#FBBF24' }}>10:50:12.200 TX</span> AT+VER?{' '}
                      <span style={{ color: '#94A3B8' }}>[HEX 41 54 2B 56 45 52 3F 0D 0A]</span>
                    </div>
                    <div>
                      <span style={{ color: '#60A5FA' }}>10:50:12.206 RX</span> +VER:v2.4.1-release · OK{' '}
                      <span style={{ color: '#34D399' }}>[已自动识别 3 项数值测点 · 0 误匹配]</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Feature Spotlight: Real In-Page Log-to-Rule Agent */}
      <section id="agent" className="sf-lp-section band">
        <div className="sf-lp-container">
          <div className="sf-lp-section-head">
            <h2>从一段原始串口日志到实时测点，无需手写正则。</h2>
            <p>
              页内内置确定性结构推断与四层回放校验引擎，完全离线即可自动识别键值、嵌套 JSON、NMEA 与
              printf 报文，剥离物理单位并防御键名碰撞；亦可选接入本机 Ollama 或兼容大模型进行脱敏增强。
            </p>
          </div>

          <div className="sf-lp-agent-demo">
            <div>
              <div className="sf-lp-preset-row" role="group" aria-label="日志格式示例">
                {LOG_DEMO_PRESETS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="sf-lp-preset-btn"
                    aria-pressed={presetId === item.id}
                    onClick={() => {
                      setPresetId(item.id);
                      setCustomLog(item.sample);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <label className="block text-sm font-medium mb-1">
                粘贴或编辑任意串口输出样本（实时运行真实推断引擎）：
              </label>
              <textarea
                aria-label="首页实时日志解析体验输入"
                className="sf-lp-log-box w-full"
                rows={5}
                value={customLog}
                onChange={(e) => {
                  setPresetId('custom');
                  setCustomLog(e.target.value);
                }}
              />

              <div className="mt-3">
                <input
                  type="text"
                  aria-label="首页自然语言解析约束"
                  className="sf-lp-input"
                  placeholder="试试输入离线自然语言约束：例如 只提取温度，超过 41.9 报警，画波形"
                  value={demoHint}
                  onChange={(e) => setDemoHint(e.target.value)}
                />
              </div>
            </div>

            <div className="sf-lp-inferred-list">
              <div className="flex items-center justify-between">
                <strong>
                  <Sparkles
                    style={{ width: 16, height: 16, display: 'inline', verticalAlign: '-2px', marginRight: 6 }}
                    aria-hidden="true"
                  />
                  实时推导并经回放验证的测点 ({liveDemoAnalysis.candidates.filter((c) => c.checked).length} 项默认选中)
                </strong>
                <a
                  href={workbenchHref}
                  className="sf-lp-btn-primary sm"
                  onClick={(e) => handleLaunchClick(e)}
                >
                  <span>进入工作台一键应用</span>
                </a>
              </div>

              {liveDemoAnalysis.candidates.slice(0, 5).map(({ rule, stats, checked }) => (
                <div key={rule.id} className="sf-lp-inferred-card">
                  <div>
                    <strong>
                      {rule.name}{' '}
                      {!checked && (
                        <span style={{ fontSize: 11, fontWeight: 400, opacity: 0.7 }}>
                          (自动识别为计数器 · 默认不勾选)
                        </span>
                      )}
                    </strong>
                    <div>
                      <code>{summary(rule)}</code>
                      {rule.highAlarm !== undefined && (
                        <code style={{ marginLeft: 6 }}>上限报警 {rule.highAlarm}</code>
                      )}
                      {rule.plotInScope && <code style={{ marginLeft: 6 }}>已开启示波</code>}
                    </div>
                  </div>
                  <div className="sf-lp-inferred-val">
                    <b>
                      {stats.examples
                        .slice(0, 3)
                        .map((v) => (typeof v === 'number' ? v.toFixed(rule.precision ?? 2) : v))
                        .join(' → ')}{' '}
                      {rule.unit}
                    </b>
                    <small>
                      命中 {stats.matchedFrames}/{stats.totalFrames} 帧 · 误匹配 {stats.falseMatches}
                    </small>
                  </div>
                </div>
              ))}

              {!liveDemoAnalysis.candidates.length && (
                <p style={{ color: 'rgb(var(--lp-secondary))', margin: '12px 0' }}>
                  输入至少一行包含键值、JSON 或多列数值的串口报文，即可实时看到推导出的测点规则。
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Bento Full-Stack Feature Matrix */}
      <section id="features" className="sf-lp-section">
        <div className="sf-lp-container">
          <div className="sf-lp-section-head">
            <h2>为嵌入式全链路调试而生，不止于收发字符。</h2>
            <p>
              将多协议连接、流式解复用、波形频谱分析、物模型代码生成与异地加密协同浓缩进零安装的浏览器工作台。
            </p>
          </div>

          <div className="sf-lp-bento">
            <article className="sf-lp-card span-2">
              <span className="sf-lp-card-icon" aria-hidden="true">
                <Cable />
              </span>
              <h3>六大跨平台传输层，四会话并发与跨端口透明桥接</h3>
              <p>
                不仅支持桌面 Chrome / Edge 原生 Web Serial 物理串口，还内置 WebUSB 用户态免驱驱动（直连
                CH340/CH343、CP210x、FTDI、CDC-ACM，支持 Android OTG 平板现场调试）、Web Bluetooth BLE
                透传、WebSocket 远程串口与故障注入录波回放。最多同时保持 4 个独立设备会话，并可一键开启双端口透明转发桥接。
              </p>
              <div className="sf-lp-chip-list">
                <span className="sf-lp-chip">12 Mbps 高速波特率</span>
                <span className="sf-lp-chip">DTR / RTS / Break 硬件信号</span>
                <span className="sf-lp-chip">UTF-8 / ASCII / GBK 双列 HEX</span>
                <span className="sf-lp-chip">4 会话并发不掉线</span>
              </div>
            </article>

            <article className="sf-lp-card">
              <span className="sf-lp-card-icon" aria-hidden="true">
                <Cpu />
              </span>
              <h3>诚实的真机参数发现</h3>
              <p>
                接入物理串口绝不预填虚构指令。区分「仅上报观测项」与「可读写参数」，提供会话收发日志推导、11
                款模组 218 条蓝牙无线 AT 指令库映射、可视化增删改与独占安全探测五条建表路径。
              </p>
              <div className="sf-lp-chip-list">
                <span className="sf-lp-chip">218 条内置 AT 指令</span>
                <span className="sf-lp-chip">零误发轮询保护</span>
              </div>
            </article>

            <article className="sf-lp-card">
              <span className="sf-lp-card-icon" aria-hidden="true">
                <Activity />
              </span>
              <h3>60 fps 示波器与实时 FFT 频谱</h3>
              <p>
                基于 WebGL2 / Canvas2D 双渲染后端与 LTTB 多级金字塔降采样，流畅绘制 50 kHz VOFA+ JustFloat
                与自定义测点曲线。支持边沿单次触发捕获，点击波形任意异常点即可反向定位终端原始帧。
              </p>
              <div className="sf-lp-chip-list">
                <span className="sf-lp-chip">WebGL2 硬件加速</span>
                <span className="sf-lp-chip">实时 FFT 频谱峰值</span>
              </div>
            </article>

            <article className="sf-lp-card span-2">
              <span className="sf-lp-card-icon" aria-hidden="true">
                <Radio />
              </span>
              <h3>Tailcat WireGuard 端到端加密分享 + 协议工坊 C 代码生成</h3>
              <p>
                遇到异地硬件联调难题？主机无需公网 IP，一键生成 `#tc=...` 只读实时分享链接，远端浏览器通过
                WASM WireGuard 加密隧道同步观看测点、波形与自动脱敏后的终端流（自动擦除 Wi-Fi 密码与
                Token，物理阻断远端下发指令）。调试定型后按 `⌘K` 打开协议工坊，即可直接导出无动态内存分配的嵌入式
                C 解析头文件与自动化产线 QC 测试脚本。
              </p>
              <div className="sf-lp-chip-list">
                <span className="sf-lp-chip">WireGuard E2EE 实时共享</span>
                <span className="sf-lp-chip">凭据在线自动脱敏</span>
                <span className="sf-lp-chip">一键导出 C 固件头文件</span>
                <span className="sf-lp-chip">OPFS 流式录波回放</span>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Engineering Performance Comparison */}
      <section id="performance" className="sf-lp-section band">
        <div className="sf-lp-container">
          <div className="sf-lp-section-head">
            <h2>架构级性能跃迁，告别刷屏卡死与内存溢出。</h2>
            <p>
              每一层数据管线均采用有界内存预算、零拷贝流式分帧与虚拟化视图设计，在浏览器内实现媲美专业原生仪器的吞吐与响应。
            </p>
          </div>

          <div className="sf-lp-perf-grid">
            <div className="sf-lp-bars" aria-label="关键架构指标对比图">
              <div className="sf-lp-bar-group">
                <div className="sf-lp-bar-head">
                  <strong>分发与离线包体积</strong>
                  <span className="sf-lp-comp-highlight">820 KB 单文件 HTML</span>
                </div>
                <div className="sf-lp-bar-track">
                  <div className="sf-lp-bar-fill" style={{ width: '6%' }} />
                </div>
                <div className="sf-lp-bar-head" style={{ fontSize: 12, opacity: 0.75 }}>
                  <span>传统 Electron / Qt 串口软件安装包</span>
                  <span>150 MB – 350 MB</span>
                </div>
                <div className="sf-lp-bar-track">
                  <div className="sf-lp-bar-fill muted" style={{ width: '94%' }} />
                </div>
              </div>

              <div className="sf-lp-bar-group">
                <div className="sf-lp-bar-head">
                  <strong>连续多通道波形吞吐 (VOFA+ JustFloat)</strong>
                  <span className="sf-lp-comp-highlight">50,000 Hz · 稳定 60 fps</span>
                </div>
                <div className="sf-lp-bar-track">
                  <div className="sf-lp-bar-fill" style={{ width: '96%' }} />
                </div>
                <div className="sf-lp-bar-head" style={{ fontSize: 12, opacity: 0.75 }}>
                  <span>常规网页串口工具 DOM 绘图上限</span>
                  <span>~200 Hz 即明显掉帧</span>
                </div>
                <div className="sf-lp-bar-track">
                  <div className="sf-lp-bar-fill muted" style={{ width: '12%' }} />
                </div>
              </div>

              <div className="sf-lp-bar-group">
                <div className="sf-lp-bar-head">
                  <strong>长时烤机终端 DOM 节点数 (20,000 帧缓冲)</strong>
                  <span className="sf-lp-comp-highlight">恒定 &lt; 40 个可见虚拟行</span>
                </div>
                <div className="sf-lp-bar-track">
                  <div className="sf-lp-bar-fill" style={{ width: '8%' }} />
                </div>
                <div className="sf-lp-bar-head" style={{ fontSize: 12, opacity: 0.75 }}>
                  <span>传统富文本追加模式内存增长</span>
                  <span>随行数线性膨胀直至崩溃</span>
                </div>
                <div className="sf-lp-bar-track">
                  <div className="sf-lp-bar-fill muted" style={{ width: '92%' }} />
                </div>
              </div>
            </div>

            <div className="sf-lp-comp-table-wrap">
              <table className="sf-lp-comp-table">
                <thead>
                  <tr>
                    <th>工程能力维度</th>
                    <th>SerialForge 2.0</th>
                    <th>传统桌面串口软件</th>
                    <th>普通网页串口 Demo</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>安装与跨平台</td>
                    <td className="sf-lp-comp-highlight">免安装 · macOS / Win / Linux / Android</td>
                    <td>多为 Windows 专属 .exe</td>
                    <td>免安装，但无离线单文件</td>
                  </tr>
                  <tr>
                    <td>从日志提取测点</td>
                    <td className="sf-lp-comp-highlight">智能 Log→规则 Agent 秒级生成</td>
                    <td>导出 TXT 后手写脚本处理</td>
                    <td>不支持结构化解析</td>
                  </tr>
                  <tr>
                    <td>真机参数与 AT 库</td>
                    <td className="sf-lp-comp-highlight">五路协议发现 + 218 条内置 AT</td>
                    <td>手动拼接指令与算校验和</td>
                    <td>仅原始文本框发送</td>
                  </tr>
                  <tr>
                    <td>异地硬件协同</td>
                    <td className="sf-lp-comp-highlight">WireGuard 加密只读链接 + 自动脱敏</td>
                    <td>依赖远程桌面投屏</td>
                    <td>不支持远程共享</td>
                  </tr>
                  <tr>
                    <td>界面设计系统</td>
                    <td className="sf-lp-comp-highlight">工业 / M3 / Geist / HIG 4 套 × 明暗自动</td>
                    <td>陈旧固定 Win32 / Qt 皮肤</td>
                    <td>单一简陋表单</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Open Source & Free Forever Manifesto */}
      <section id="open-source" className="sf-lp-section">
        <div className="sf-lp-container">
          <div className="sf-lp-oss-banner">
            <div>
              <div className="sf-lp-kicker" style={{ marginBottom: 14 }}>
                <ShieldCheck style={{ width: 15, height: 15 }} aria-hidden="true" />
                <span>开源免费 · 本地优先 · 零隐私收集</span>
              </div>
              <h2 style={{ margin: 0, fontSize: 'clamp(26px, 3vw, 36px)', letterSpacing: '-0.02em' }}>
                100% 开源免费，所有串口数据始终留在你的本地设备。
              </h2>
              <p style={{ color: 'rgb(var(--lp-secondary))', marginTop: 12, marginBottom: 22 }}>
                SerialForge 采用开源协议托管于 GitHub：无订阅付费墙、无强制注册登录、无后台数据遥测。你可以直接在线使用，也可以一键下载单文件离线版放进实验室
                U 盘、产线内网或随硬件开发板资料包免费分发。
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sf-lp-btn-primary sm"
                >
                  <GitBranch aria-hidden="true" />
                  <span>Star &amp; Fork GitHub 仓库</span>
                </a>
                <a
                  href={offlineHref}
                  download="serialforge-offline.html"
                  className="sf-lp-btn-secondary sm"
                >
                  <Download aria-hidden="true" />
                  <span>下载离线单文件 HTML</span>
                </a>
              </div>
            </div>

            <div className="sf-lp-oss-pillars">
              <div className="sf-lp-oss-pillar">
                <strong>¥0 / 永久免费</strong>
                <span>全功能无锁开放，无高级版付费墙</span>
              </div>
              <div className="sf-lp-oss-pillar">
                <strong>0 云端上传</strong>
                <span>串口收发与 OPFS 录波纯本地执行</span>
              </div>
              <div className="sf-lp-oss-pillar">
                <strong>820 KB 离线包</strong>
                <span>断网实验室与涉密内网双击即用</span>
              </div>
              <div className="sf-lp-oss-pillar">
                <strong>250+ 自动化测试</strong>
                <span>严苛协议、安全脱敏与对比度契约守护</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Demand Collection & Continuous Development Community Hub */}
      <section id="community" className="sf-lp-section band">
        <div className="sf-lp-container">
          <div className="sf-lp-section-head">
            <h2>需求共创与开发者社群：你的真实场景决定下一版迭代。</h2>
            <p>
              SerialForge 由 AnserLabs 与一线嵌入式开发者社区持续共建。无论是希望内置新芯片模组 AT
              指令集，还是需要特定工业总线解析面板，都可以直接在此点选投票或提交需求。
            </p>
          </div>

          <div className="sf-lp-community-grid">
            {/* Public Co-Development Roadmap */}
            <div className="sf-lp-roadmap" aria-label="持续开发路线图">
              <div className="sf-lp-roadmap-col">
                <h3>
                  <Check style={{ width: 17, height: 17, color: '#16A34A' }} aria-hidden="true" />
                  <span>已发布就绪 · v2.0 核心基座</span>
                </h3>
                <ul>
                  <li>Web Serial / WebUSB / BLE / WebSocket / 回放 / 仿真六大传输层与 4 会话并发</li>
                  <li>页内智能日志 → 解析规则 → 测点推导 Agent（离线推断 + 可选本机 Ollama 增强）</li>
                  <li>物理串口五路参数指令发现、218 条无线 AT 指令库与嵌入式 C 代码生成</li>
                  <li>工业 / M3 / Geist / HIG 四套主题设计系统 + Tailcat WireGuard 加密实时分享</li>
                </ul>
              </div>

              <div className="sf-lp-roadmap-col">
                <h3>
                  <Layers style={{ width: 17, height: 17, color: 'rgb(var(--lp-link))' }} aria-hidden="true" />
                  <span>近期开发中 · v2.1 – v2.2 迭代计划</span>
                </h3>
                <ul>
                  <li>Modbus RTU / ASCII 寄存器可视化读写映射表与异常帧诊断</li>
                  <li>扩充蜂窝 Cat.1 / NB-IoT、GNSS 定位模组与主流 Wi-Fi 模组官方指令集</li>
                  <li>WebWorker 用户自定义 JavaScript / Lua 帧解码器安全沙盒</li>
                </ul>
              </div>

              <div className="sf-lp-roadmap-col">
                <h3>
                  <Code2 style={{ width: 17, height: 17, color: '#D97706' }} aria-hidden="true" />
                  <span>社区投票征集中 · 欢迎右侧提名</span>
                </h3>
                <ul>
                  <li>可自由拖拽布局的工控仪表盘（旋钮、开关、仪表表盘下发控制）</li>
                  <li>CAN-UART 转换帧 / DBC 信号解析与 MAVLink 飞控遥测视图</li>
                  <li>轻量跨平台 CLI 本地串口守护桥接器（支持 SSH 远端实验室端口映射）</li>
                </ul>
              </div>
            </div>

            {/* Embedded Feature & Hardware Protocol Request Form */}
            <div className="sf-lp-request-card" id="request">
              <div>
                <h3 style={{ margin: 0, fontSize: 20 }}>提交硬件协议或新功能需求</h3>
                <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'rgb(var(--lp-secondary))' }}>
                  点选你最期待的方向，或填写具体芯片/协议型号，一键提交至 GitHub Issue 或发送至{' '}
                  <code>{FEEDBACK_EMAIL}</code>。
                </p>
              </div>

              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 7 }}>
                  热门共创方向（可多选投票）：
                </div>
                <div className="sf-lp-wish-tags" role="group" aria-label="热门需求投票标签">
                  {WISH_TAGS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="sf-lp-wish-tag"
                      aria-pressed={selectedWishes.includes(tag)}
                      onClick={() => toggleWish(tag)}
                    >
                      {selectedWishes.includes(tag) ? '✓ ' : '+ '}
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="sf-lp-field-label" htmlFor="lp-req-title">
                  需求简述 / 模组或协议名称
                </label>
                <input
                  id="lp-req-title"
                  className="sf-lp-input"
                  placeholder="例如：希望支持移远 EC800M AT 指令集 / JLink RTT WebSocket 接入…"
                  value={reqTitle}
                  onChange={(e) => setReqTitle(e.target.value)}
                />
              </div>

              <div>
                <label className="sf-lp-field-label" htmlFor="lp-req-details">
                  典型调试场景或示例报文格式（请勿粘贴真实密钥）
                </label>
                <textarea
                  id="lp-req-details"
                  className="sf-lp-textarea"
                  rows={3}
                  placeholder="描述你在硬件联调中的痛点、常用波特率或数据帧样例，帮助社区快速适配…"
                  value={reqDetails}
                  onChange={(e) => setReqDetails(e.target.value)}
                />
              </div>

              <div>
                <label className="sf-lp-field-label" htmlFor="lp-req-contact">
                  联系邮箱或 GitHub ID（选填，新功能上线后第一时间通知你）
                </label>
                <input
                  id="lp-req-contact"
                  className="sf-lp-input"
                  placeholder="engineer@example.com 或 @github_handle"
                  value={reqContact}
                  onChange={(e) => setReqContact(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={requestPayload.githubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sf-lp-btn-primary sm"
                  aria-label="在 GitHub 提交需求 Issue"
                >
                  <ExternalLink aria-hidden="true" />
                  <span>在 GitHub 提交需求 Issue</span>
                </a>

                <a
                  href={requestPayload.mailtoUrl}
                  className="sf-lp-btn-secondary sm"
                  aria-label="发送需求邮件至 support@anserlabs.com"
                >
                  <Mail aria-hidden="true" />
                  <span>发邮件至 {FEEDBACK_EMAIL}</span>
                </a>

                <button
                  type="button"
                  className="sf-lp-btn-secondary sm"
                  onClick={() =>
                    void copyToClipboard(
                      `收件人：${FEEDBACK_EMAIL}\n主题：${requestPayload.subject}\n\n${requestPayload.plainBody}`,
                      '已复制需求内容与邮箱，可直接粘贴发送',
                    )
                  }
                >
                  <Copy aria-hidden="true" />
                  <span>复制需求正文</span>
                </button>
              </div>

              {copiedNote && (
                <div role="status" style={{ fontSize: 12.5, color: '#16A34A', fontWeight: 600 }}>
                  {copiedNote}
                </div>
              )}
            </div>
          </div>

          {/* 3 Community Co-Development Channels */}
          <div className="sf-lp-channel-cards">
            <article className="sf-lp-card">
              <span className="sf-lp-card-icon" aria-hidden="true">
                <GitBranch />
              </span>
              <h3>GitHub 开源共建社区</h3>
              <p>
                在 Issues 区追踪版本排期、提交 Bug 报告，或通过 Pull Request 贡献一款新蓝牙/串口模组的
                AT 指令配置，合并后即可惠及所有硬件开发者。
              </p>
              <div className="mt-auto pt-2">
                <a
                  href={`${GITHUB_ISSUES_NEW_URL.replace('/new', '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sf-lp-btn-secondary sm"
                >
                  <span>前往 GitHub Issues 讨论区</span>
                  <ArrowUpRight aria-hidden="true" />
                </a>
              </div>
            </article>

            <article className="sf-lp-card">
              <span className="sf-lp-card-icon" aria-hidden="true">
                <Sparkles />
              </span>
              <h3>AnserLabs 数字工具工坊</h3>
              <p>
                访问 AnserLabs 主站阅读 SerialForge 背后的 Web 硬件架构演进日志、零拷贝流式协议栈设计专栏以及更多工程效率实验项目。
              </p>
              <div className="mt-auto pt-2">
                <a
                  href={ANSERLABS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sf-lp-btn-secondary sm"
                >
                  <span>访问 anserlabs.com</span>
                  <ArrowUpRight aria-hidden="true" />
                </a>
              </div>
            </article>

            <article className="sf-lp-card">
              <span className="sf-lp-card-icon" aria-hidden="true">
                <MessageSquarePlus />
              </span>
              <h3>芯片厂商与实验室联合适配</h3>
              <p>
                开发板厂商、传感器模组团队或高校电子实验室可将公开通信协议手册发送至官方邮箱，共同维护开箱即用的内置设备协议模板。
              </p>
              <div className="mt-auto pt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="sf-lp-btn-secondary sm"
                  onClick={() =>
                    void copyToClipboard(FEEDBACK_EMAIL, `已复制官方共创邮箱 ${FEEDBACK_EMAIL}`)
                  }
                >
                  <Copy aria-hidden="true" />
                  <span>复制 {FEEDBACK_EMAIL}</span>
                </button>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="sf-lp-footer">
        <div className="sf-lp-container sf-lp-footer-inner">
          <div>
            <strong>SerialForge 2.0</strong> · Crafted by{' '}
            <a href={ANSERLABS_URL} target="_blank" rel="noopener noreferrer">
              AnserLabs
            </a>{' '}
            &amp; Open-Source Contributors · MIT License
          </div>
          <div className="flex flex-wrap gap-4">
            <a href={workbenchHref} onClick={(e) => handleLaunchClick(e)}>
              启动在线工作台 (/app/)
            </a>
            <a href={offlineHref} download="serialforge-offline.html">
              下载离线版
            </a>
            <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
            <a href={`mailto:${FEEDBACK_EMAIL}`}>{FEEDBACK_EMAIL}</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
