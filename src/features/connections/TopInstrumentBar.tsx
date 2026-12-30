import { LiveShareModal } from '../tailcat/LiveShareModal';
import { activeShare } from '../../core/tailcat/TailcatShareHost';
import { FactoryQcModal } from '../automation/FactoryQcModal';
import { CapabilityDiagnosticsModal } from './CapabilityDiagnosticsModal';
import { useState } from 'react';
import { ClipboardCheck, ScanLine, Code, Download, Home, MessageSquareText, Share2 } from 'lucide-react';
import { bridge, sessionAt, switchSession, useBench, useRefresh, update } from '../../stores/workbench';
import { ConnectionStatus, InstrumentBar, ProductBrand } from '../../components/layout/instrument-bar';
import { AppearanceSwitcher } from '../../components/layout/appearance-switcher';
import { Alert } from '../../components/ui/alert';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { StatusDot } from '../../components/ui/status-dot';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';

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

export function TopInstrumentBar({ onOpenLanding }: { onOpenLanding?: () => void } = {}) {
  const [tool, setTool] = useState<'script' | 'diagnostics' | 'share'>();
  const close = () => setTool(undefined);

  const { runtime, index, count } = useBench();
  useRefresh(200);
  const m = runtime.metrics;
  const live = activeShare?.stage === 'active' ? activeShare : undefined;

  return (
    <>
      <InstrumentBar>
        {bridge.diagnostic && (
          <Alert floating variant="warning">
            <span>{bridge.diagnostic}</span>
            <Button variant="secondary" size="xs" onClick={() => bridge.stop()}>
              知道了
            </Button>
          </Alert>
        )}
        <ProductBrand />
        {count > 1 && (
          <ToggleGroup variant="topbar" aria-label="多会话切换">
            {Array.from({ length: count }, (_, i) => {
              const st = sessionAt(i)?.runtime.state ?? 'disconnected';
              return (
                <ToggleGroupItem
                  key={i}
                  aria-label={'切换至会话 ' + (i + 1)}
                  active={i === index}
                  onClick={() => switchSession(i)}
                >
                  <StatusDot
                    tone={st === 'connected' ? 'online' : st === 'fault' ? 'fault' : 'idle'}
                  />
                  S{i + 1}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        )}
        <ConnectionStatus state={runtime.state} label={stateLabels[runtime.state]} />
        <span className="top-meta sf-num" data-testid="active-transport-badge">
          S{index + 1} · {runtime.transport.label} · 会话代次 #{runtime.sessionEpoch}
        </span>
        {runtime.cycling && (
          <Button variant="warning" size="xs" onClick={() => runtime.stopCycle()}>
            停止定时发送
          </Button>
        )}
        {bridge.state === 'running' && (
          <Badge tone="live" data-testid="active-bridge-badge">
            [桥接运行中]
          </Badge>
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
        <Button
          variant="toolbar"
          size="xs"
          aria-label="自动脚本"
          title="自动化串口测试脚本"
          onClick={() => setTool('script')}
        >
          <ClipboardCheck aria-hidden="true" />
          <span>自动脚本</span>
        </Button>
        <Button
          variant="toolbar"
          size="xs"
          className={live ? 'tc-live' : undefined}
          title="实时分享"
          aria-label={live ? undefined : '实时分享'}
          onClick={() => setTool('share')}
        >
          <Share2 aria-hidden="true" />
          <span>
            {live ? '分享中 · S' + (live.slotIndex + 1) + ' (' + live.online + '/3)' : '实时分享'}
          </span>
        </Button>
        <Button
          variant="toolbar"
          size="xs"
          aria-label="能力诊断"
          title="能力诊断"
          onClick={() => setTool('diagnostics')}
        >
          <ScanLine aria-hidden="true" />
          <span>能力诊断</span>
        </Button>
        <Button
          variant="toolbar"
          size="xs"
          aria-label="打开协议实验室"
          title="协议测试与代码生成 (⌘K / Ctrl+K)"
          onClick={() => update({ playground: true })}
        >
          <Code aria-hidden="true" />
          <span>协议工坊</span>
        </Button>
        <Button variant="toolbar" size="xs" asChild className="offline">
          <a
            aria-label="下载离线版"
            title="下载单文件离线版 HTML"
            href={
              location.protocol === 'file:'
                ? location.href
                : import.meta.env.DEV
                  ? './dist/serialforge-offline.html'
                  : './serialforge-offline.html'
            }
            download="serialforge-offline.html"
          >
            <Download aria-hidden="true" />
            <span>离线版</span>
          </a>
        </Button>
        {onOpenLanding && (
          <Button
            variant="toolbar"
            size="xs"
            aria-label="返回产品首页"
            title="打开 SerialForge 产品介绍、路线图与社区首页"
            onClick={onOpenLanding}
          >
            <Home aria-hidden="true" />
            <span>首页</span>
          </Button>
        )}
        <Button
          variant="toolbar"
          size="xs"
          aria-label="意见反馈"
          title="提交 GitHub Issue、发送反馈邮件至 support@anserlabs.com 或查看快捷键"
          onClick={() => update({ feedbackOpen: true })}
        >
          <MessageSquareText aria-hidden="true" />
          <span>反馈</span>
        </Button>
        <AppearanceSwitcher />
      </InstrumentBar>
      {tool === 'share' && <LiveShareModal close={close} />}
      {tool === 'script' && <FactoryQcModal close={close} />}
      {tool === 'diagnostics' && <CapabilityDiagnosticsModal close={close} />}
    </>
  );
}
