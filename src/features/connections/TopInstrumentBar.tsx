import { ImprovWifiModal } from '../esp/ImprovWifiModal';
import { useState } from 'react';
import { CapabilityDiagnosticsModal } from './CapabilityDiagnosticsModal';
import {
  Wifi,
  ScanLine,
  Activity,
  Download,
  Sun,
  Moon,
  ArrowDownLeft,
  ArrowUpRight,
  FlaskConical,
} from 'lucide-react';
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
  const [wifi, setWifi] = useState(false);
  const [diagnostics, setDiagnostics] = useState(false);
  const { runtime, theme, index, count } = useBench();
  useRefresh(200);
  const m = runtime.metrics;
  return (
    <header className="top bg-panel">
      {bridge.diagnostic && (
        <div role="alert" className="alert">
          {bridge.diagnostic}
          <button onClick={() => bridge.stop()}>知道了</button>
        </div>
      )}
      <div className="brand">
        <Activity size={24} strokeWidth={2.5} className="text-cyan" />
        SerialForge
      </div>
      {count > 1 && (
        <div className="segment" role="group" aria-label="多会话切换">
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
                      st === 'connected'
                        ? 'rgb(var(--sf-emerald))'
                        : st === 'fault'
                          ? 'rgb(var(--sf-vermilion))'
                          : 'rgb(var(--sf-subtle))',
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
      <span className="pill font-mono sf-num" data-testid="active-transport-badge">
        S{index + 1} · {runtime.transport.label} · Epoch #{runtime.sessionEpoch}
      </span>
      {bridge.state === 'running' && (
        <span className="pill synced font-mono" data-testid="active-bridge-badge">
          桥接运行中
        </span>
      )}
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
      {runtime.improv.detected && (
        <button
          className="accent"
          aria-label="Improv 已发现"
          title="Improv 已发现"
          onClick={() => setWifi(true)}
        >
          <Wifi />
          <span>Improv</span>
        </button>
      )}
      {wifi && <ImprovWifiModal close={() => setWifi(false)} />}
      <button aria-label="能力诊断" title="能力诊断" onClick={() => setDiagnostics(true)}>
        <ScanLine />
        <span>能力诊断</span>
      </button>
      {diagnostics && <CapabilityDiagnosticsModal close={() => setDiagnostics(false)} />}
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
