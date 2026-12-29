import { Activity, Download, Sun, Moon, ArrowDownLeft, ArrowUpRight, FlaskConical } from 'lucide-react';
import { useBench, useRefresh, update } from '../../stores/workbench';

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
  const { runtime, theme } = useBench();
  useRefresh(200);
  const m = runtime.metrics;
  return (
    <header className="top bg-panel">
      <div className="brand">
        <Activity size={24} strokeWidth={2.5} className="text-cyan" />
        SerialForge
      </div>
      <div className={'link-state ' + runtime.state}>
        <i />
        {stateLabels[runtime.state]}
      </div>
      <span className="pill font-mono sf-num" data-testid="active-transport-badge">
        {runtime.transport.label} · Epoch #{runtime.sessionEpoch}
      </span>
      <div className="meters sf-num font-mono">
        <span>
          <ArrowDownLeft className="text-cyan" />
          RX <b>{rate(m.rxBytesPerSec)}</b>
        </span>
        <span>
          <ArrowUpRight className="text-amber" />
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
        aria-label="打开协议实验室"
        title="协议实验室 (⌘K / Ctrl+K)"
        className="accent"
        onClick={() => update({ playground: true })}
      >
        <FlaskConical />
        <span>协议沙盒 · ⌘K</span>
      </button>
      <a
        className="offline"
        aria-label="下载离线版"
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
        className="icon"
        onClick={() => update({ theme: theme === 'dark' ? 'light' : 'dark' })}
      >
        {theme === 'dark' ? <Sun /> : <Moon />}
      </button>
    </header>
  );
}
