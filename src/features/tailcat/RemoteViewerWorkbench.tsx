import { useRef, useState } from 'react';
import { CheckCircle2, MessageSquareText, Radio } from 'lucide-react';
import type { RemoteViewerSession } from '../../core/tailcat/RemoteViewerSession';
import { telemetryCsv } from '../../core/recording/SessionRecorder';
import { StreamConsole } from '../../renderers/terminal/StreamConsole';
import { OscilloscopeCanvas } from '../../renderers/scope/OscilloscopeCanvas';
import { update, useBench, useRefresh } from '../../stores/workbench';
import { FeedbackModal } from '../feedback/FeedbackModal';
import { download } from '../files';
import { remaining } from './LiveShareModal';
import { ConnectionStatus, InstrumentBar, ProductBrand } from '../../components/layout/instrument-bar';
import { AppearanceSwitcher } from '../../components/layout/appearance-switcher';
import {
  MeasurementTable,
  ModuleNavigation,
  Rail,
  RailSection,
  Toolbar,
  WorkbenchShell,
  type MeasurementRowView,
} from '../../components/layout/workbench-shell';
import { ResizeHandle } from '../../components/layout/resize-handle';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';

const headings = [
  '序号',
  '测点名称',
  '提取规则摘要',
  '当前实时值',
  '单位',
  '最小值',
  '最大值',
  '平均值',
  '采样次数',
  '状态',
];

const remoteTabs = [
  { key: 'console', title: '串口收发助手' },
  { key: 'extractor', title: '实时数据解析' },
  { key: 'scope', title: '波形示波与频谱' },
] as const;

type RemoteTabKey = (typeof remoteTabs)[number]['key'];

function RemoteMetrics({ viewer }: { viewer: RemoteViewerSession }) {
  const rows: MeasurementRowView[] = viewer.metricsRows.map((r, i) => {
    const fmt = (v?: string | number) => (typeof v === 'number' ? v.toFixed(r.precision) : (v ?? '—'));
    return {
      id: r.id,
      index: i + 1,
      name: r.name,
      summary: r.summary,
      valueText: String(fmt(r.value)),
      unitText: r.unit || '—',
      minText: String(fmt(r.min)),
      maxText: String(fmt(r.max)),
      avgText: String(fmt(r.avg)),
      count: r.count,
      status: r.status,
    };
  });

  function save() {
    const csvRows = rows.map((r) => [
      r.index,
      r.name,
      r.summary,
      r.valueText,
      r.unitText,
      r.minText,
      r.maxText,
      r.avgText,
      r.count,
      r.status,
    ]);
    const csv = [headings, ...csvRows]
      .map((row) =>
        row
          .map((value) => {
            const s = String(value);
            return '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n');
    download('serialforge-remote.csv', '\ufeff' + csv);
  }

  return (
    <Card as="section" className="extractor">
      <Toolbar>
        <strong>远程测点监控</strong>
        <span className="spacer" />
        <Button size="xs" onClick={save} disabled={!rows.length}>
          导出解析数据 (.csv)
        </Button>
      </Toolbar>
      <MeasurementTable rows={rows} emptyMessage="主机未提供测点数据" />
    </Card>
  );
}

export function RemoteViewerWorkbench({ viewer, exit }: { viewer: RemoteViewerSession; exit: () => void }) {
  useRefresh(100);
  const feedbackOpen = useBench((s) => s.feedbackOpen);
  const notice = useBench((s) => s.notice);
  const [view, setView] = useState<RemoteTabKey>('console');
  const [hide, setHide] = useState(false);
  const [rail, setRail] = useState(false);
  const [split, setSplit] = useState(false);
  const bench = useRef<HTMLDivElement>(null);

  const w = viewer.welcome;
  const gate = viewer.state === 'confirm' || viewer.state === 'error';
  const splittable = view !== 'console';
  const divided = split && splittable;
  const status = {
    confirm: '等待确认',
    connecting: '正在连接',
    connected: '已连接',
    error: '连接失败或已断开',
    closed: '已关闭',
  }[viewer.state];

  return (
    <WorkbenchShell
      className="tc-remote"
      data-hide-rail={gate || hide}
      data-rail={rail}
      topBar={
        <InstrumentBar>
          <ProductBrand />
          <Radio aria-hidden="true" />
          <b>远程只读链路</b>
          <ConnectionStatus state={viewer.state} label={status} />
          {w?.hostTitle && <span className="top-meta">{w.hostTitle}</span>}
          <span className="spacer" />
          {!gate && (
            <Button variant="toolbar" size="xs" onClick={exit}>
              退出远程视图
            </Button>
          )}
          <Button
            variant="toolbar"
            size="xs"
            aria-label="意见反馈"
            title="提交 GitHub Issue 或发邮件至 support@anserlabs.com"
            onClick={() => update({ feedbackOpen: true })}
          >
            <MessageSquareText aria-hidden="true" />
            <span>反馈</span>
          </Button>
          <AppearanceSwitcher />
        </InstrumentBar>
      }
      overlays={
        <>
          {feedbackOpen && <FeedbackModal onClose={() => update({ feedbackOpen: false })} />}
          {notice && (
            <div role="status" aria-live="polite" data-testid="sf-toast" className="sf-toast">
              <CheckCircle2 aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}
        </>
      }
    >
      <div className="bench" ref={bench}>
        {gate ? (
          <div className="modules">
            <div className="middle tc-center">
              <Card as="section" className="tc-gate">
                <h2 className="sf-panel-header">
                  <Radio aria-hidden="true" />
                  <span>远程只读链路</span>
                  <span className="spacer" />
                  <span className="font-mono">{viewer.fingerprint}</span>
                </h2>
                <div className="tc-dialog">
                  {viewer.error ? (
                    <p role="alert" className="text-destructive">
                      {viewer.error}
                    </p>
                  ) : (
                    <>
                      <strong>
                        只读监控 · WireGuard 端到端加密 · 仅允许官方 *.ipn.dev 中继 · 零本地配置写入
                      </strong>
                      <p className="text-muted-foreground">
                        确认后将连接分享主机。请仅接入来自可信来源的链接。
                      </p>
                    </>
                  )}
                  <div className="row">
                    <Button onClick={exit}>退出远程视图，返回本地工具</Button>
                    <span className="spacer" />
                    {!viewer.error && (
                      <Button variant="default" onClick={() => void viewer.connect()}>
                        接入实时数据流
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            </div>
          </div>
        ) : (
          <>
            {!hide && (
              <>
                <Rail title="远程只读链路" icon={<Radio aria-hidden="true" />}>
                  <RailSection>
                    <h3>{status}</h3>
                    <strong>{w?.sourceLabel ?? '等待主机确认…'}</strong>
                    <div className="row flex-wrap">
                      {w &&
                        (['metrics', 'waveforms', 'sanitizedTerminal'] as const).map((key, i) => (
                          <Badge key={key} tone={w.disclosure[key] ? 'success' : 'neutral'}>
                            {['测点', '波形', '终端'][i]} {w.disclosure[key] ? '开' : '关'}
                          </Badge>
                        ))}
                    </div>
                  </RailSection>
                  <RailSection className="font-mono">
                    <h3>接收统计</h3>
                    <div>RX　{viewer.rxBytes.toLocaleString()} B</div>
                    <div>速率　{viewer.rxBytesPerSec.toLocaleString()} B/s</div>
                    <div>间断 (GAP)　{viewer.gapCount}</div>
                    <div>
                      丢失　{viewer.droppedSamples} 采样 · {viewer.droppedRecords} 行
                    </div>
                    {w && (
                      <>
                        <div>剩余有效时间　{remaining(w.expiresAtMs)}</div>
                        {viewer.hostStale ? (
                          <p className="text-warning">主机超过 5s 无新心跳，可能处于后台标签页节流状态</p>
                        ) : (
                          <div>
                            心跳　{Math.max(0, Math.floor((Date.now() - viewer.lastPacketAtMs) / 1000))} s 前
                          </div>
                        )}
                      </>
                    )}
                  </RailSection>
                  <RailSection>
                    <Button
                      size="xs"
                      disabled={!viewer.ring.length}
                      onClick={() => download('serialforge-remote-waveform.csv', telemetryCsv(viewer.ring))}
                    >
                      导出波形 CSV
                    </Button>
                    <Button variant="destructive-outline" size="xs" onClick={exit}>
                      断开并退出远程视图
                    </Button>
                  </RailSection>
                </Rail>
                <ResizeHandle side="left" targetRef={bench} />
              </>
            )}
            <div className="modules">
              <ModuleNavigation
                tabs={remoteTabs}
                activeTab={view}
                onSelectTab={(key) => {
                  setView(key);
                  setRail(false);
                }}
                hideRail={hide}
                onToggleHideRail={() => setHide(!hide)}
                mobileRailOpen={rail}
                onToggleMobileRail={() => {
                  setHide(false);
                  setRail(!rail);
                }}
                mobileRailLabel="链路"
                splittable={splittable}
                split={split}
                onToggleSplit={() => setSplit(!split)}
                tabIdPrefix="remote-tab-"
                panelId="remote-module"
              />
              <div
                id="remote-module"
                aria-labelledby={'remote-tab-' + view}
                className={divided ? 'middle split' : 'middle'}
                role="tabpanel"
              >
                {view === 'extractor' && <RemoteMetrics viewer={viewer} />}
                {view === 'scope' &&
                  (w?.disclosure.waveforms && w.channels.length ? (
                    <OscilloscopeCanvas key={w.revision} remote={viewer} />
                  ) : (
                    <Card className="p-3 text-muted-foreground">主机未提供波形数据</Card>
                  ))}
                {divided && <ResizeHandle side="height" targetRef={bench} />}
                <StreamConsole active={view === 'console' || divided} remote={viewer} />
              </div>
            </div>
          </>
        )}
      </div>
    </WorkbenchShell>
  );
}
