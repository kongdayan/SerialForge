import { LiveShareModal } from '../tailcat/LiveShareModal';
import { activeShare } from '../../core/tailcat/TailcatShareHost';
import { FactoryQcModal } from '../automation/FactoryQcModal';
import { CapabilityDiagnosticsModal } from './CapabilityDiagnosticsModal';
import { useState } from 'react';
import { Sun, Moon, ClipboardCheck, ScanLine, Code, Download, Share2 } from 'lucide-react';
import { bridge, sessionAt, switchSession, useBench, useRefresh, update } from '../../stores/workbench';

export const stateLabels = {
  connected: '已连接',
  connecting: '连接中',
  closing: '断开中',
  disconnected: '未连接',
  fault: '连接异常',
};
function rate(value: number) {
  return value >= 1024 ? (value / 1024).toFixed(1) + ' KB/s' : value + ' B/s';
}
export function TopInstrumentBar() {
  const [tool, setTool] = useState<'script' | 'diagnostics' | 'share'>();
  const close = () => setTool(undefined);

  const { runtime, theme, index, count } = useBench();
  useRefresh(200);
  const m = runtime.metrics;
  const live = activeShare?.stage === 'active' ? activeShare : undefined;
  return (
    <>
      <header className="top font-mono">
        {bridge.diagnostic && (
          <div role="alert" className="alert">
            {bridge.diagnostic}
            <button onClick={() => bridge.stop()}>知道了</button>
          </div>
        )}
        <div className="brand">
          SerialForge
          <span className="brand-sub">SERIAL/CONSOLE</span>
        </div>
        {count > 1 && (
          <div className="segment top-seg" role="group" aria-label="多会话切换">
            {Array.from({ length: count }, (_, i) => {
              const st = sessionAt(i)?.runtime.state ?? 'disconnected';
              return (
                <button
                  key={i}
                  aria-label={'切换至会话 ' + (i + 1)}
                  aria-pressed={i === index}
                  onClick={() => switchSession(i)}
                >
                  <span
                    className="channel-dot"
                    style={{
                      backgroundColor:
                        st === 'connected' ? '#2EA043' : st === 'fault' ? '#F85149' : '#8B949E',
                    }}
                  />
                  S{i + 1}
                </button>
              );
            })}
          </div>
        )}
        <div className={'link-state ' + runtime.state}>
          <i />
          {stateLabels[runtime.state]}
        </div>
        <span className="top-meta sf-num" data-testid="active-transport-badge">
          S{index + 1} · {runtime.transport.label} · 会话代次 #{runtime.sessionEpoch}
        </span>
        {runtime.cycling && (
          <button className="top-warn" onClick={() => runtime.stopCycle()}>
            停止定时发送
          </button>
        )}
        {bridge.state === 'running' && (
          <span className="top-bridge" data-testid="active-bridge-badge">
            [桥接运行中]
          </span>
        )}
        <div className="meters sf-num">
          <span>
            RX <b>{rate(m.rxBytesPerSec)}</b>
          </span>
          <span>
            TX <b>{rate(m.txBytesPerSec)}</b>
          </span>
          <span>
            帧率 <b>{m.framesPerSec} fps</b>
          </span>
          <span>
            采样 <b>{m.samplesPerSec} Hz</b>
          </span>
          <span>
            队列 <b>{m.txQueueDepth}</b>
          </span>
          <span>
            缓冲 <b>{(m.memoryBudgetUsedBytes / 1048576).toFixed(1)} MiB</b>
          </span>
        </div>
        <div className="spacer" />
        <button
          className="top-btn"
          aria-label="自动脚本"
          title="自动化串口测试脚本"
          onClick={() => setTool('script')}
        >
          <ClipboardCheck />
          <span>自动脚本</span>
        </button>
        <button
          className={live ? 'top-btn tc-live' : 'top-btn'}
          title="实时分享"
          aria-label={live ? undefined : '实时分享'}
          onClick={() => setTool('share')}
        >
          <Share2 />
          <span>{live ? '分享中 · S' + (live.slotIndex + 1) + ' (' + live.online + '/3)' : '实时分享'}</span>
        </button>
        <button
          className="top-btn"
          aria-label="能力诊断"
          title="能力诊断"
          onClick={() => setTool('diagnostics')}
        >
          <ScanLine />
          <span>能力诊断</span>
        </button>
        <button
          aria-label="打开协议实验室"
          title="协议测试与代码生成 (⌘K / Ctrl+K)"
          className="top-btn"
          onClick={() => update({ playground: true })}
        >
          <Code />
          <span>协议与代码生成</span>
        </button>
        <a
          className="offline top-btn"
          aria-label="下载离线版"
          title="下载离线版"
          href={
            location.protocol === 'file:'
              ? location.href
              : import.meta.env.DEV
                ? './dist/serialforge-offline.html'
                : './serialforge-offline.html'
          }
          download="serialforge-offline.html"
        >
          <Download />
          <span>下载离线版</span>
        </a>
        <button
          aria-label="切换主题"
          title={theme === 'light' ? '切换深色 minicom 模式' : '切换浅色 PuTTY 面板模式'}
          className="top-btn"
          onClick={() => update({ theme: theme === 'dark' ? 'light' : 'dark' })}
        >
          {theme === 'dark' ? <Sun /> : <Moon />}
        </button>
      </header>
      {tool === 'share' && <LiveShareModal close={close} />}
      {tool === 'script' && <FactoryQcModal close={close} />}
      {tool === 'diagnostics' && <CapabilityDiagnosticsModal close={close} />}
    </>
  );
}
