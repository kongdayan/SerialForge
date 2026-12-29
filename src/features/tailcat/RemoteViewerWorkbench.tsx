import { useLayoutEffect, useRef, useState } from 'react';
import { Moon, Radio, Sun } from 'lucide-react';
import type { RemoteViewerSession } from '../../core/tailcat/RemoteViewerSession';
import { telemetryCsv } from '../../core/recording/SessionRecorder';
import { StreamConsole } from '../../renderers/terminal/StreamConsole';
import { OscilloscopeCanvas } from '../../renderers/scope/OscilloscopeCanvas';
import { update, useBench, useRefresh } from '../../stores/workbench';
import { download } from '../files';
import { remaining } from './LiveShareModal';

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
const tabs = ['串口收发助手', '实时数据解析', '波形示波与频谱'];
function RemoteMetrics({ viewer }: { viewer: RemoteViewerSession }) {
  const rows = viewer.metricsRows.map((r, i) => {
    const fmt = (v?: string | number) => (typeof v === 'number' ? v.toFixed(r.precision) : (v ?? '—'));
    return [
      i + 1,
      r.name,
      r.summary,
      fmt(r.value),
      r.unit || '—',
      fmt(r.min),
      fmt(r.max),
      fmt(r.avg),
      r.count,
      r.status,
    ];
  });
  function save() {
    const csv = [headings, ...rows]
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
    <section className="extractor pane">
      <div className="flat-bar">
        <strong>远程测点监控</strong>
        <span className="spacer" />
        <button onClick={save} disabled={!rows.length}>
          导出解析数据 (.csv)
        </button>
      </div>
      <div className="monitor">
        <table>
          <thead>
            <tr>
              {headings.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, i) => (
              <tr key={i} data-status={cells[9]}>
                {cells.map((value, j) => (
                  <td key={j} className={j === 3 ? 'val-cell' : ''}>
                    {j === 9 ? (
                      <span className="status-cell">
                        <i />
                        <strong>{value}</strong>
                      </span>
                    ) : (
                      value
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="p-3">主机未提供测点数据</p>}
      </div>
    </section>
  );
}

export function RemoteViewerWorkbench({ viewer, exit }: { viewer: RemoteViewerSession; exit: () => void }) {
  useRefresh(100);
  const theme = useBench((s) => s.theme);
  const [view, setView] = useState(0);
  const [hide, setHide] = useState(false);
  const [rail, setRail] = useState(false);
  const [split, setSplit] = useState(false);
  const bench = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  function divider(side: 'left' | 'height') {
    return (
      <div
        className={'divider sf-resizer-' + (side === 'height' ? 'y' : 'x')}
        onPointerDown={(e) => {
          e.currentTarget.dataset.dragging = 'true';
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => {
          delete e.currentTarget.dataset.dragging;
        }}
        onLostPointerCapture={(e) => {
          delete e.currentTarget.dataset.dragging;
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const rect = e.currentTarget.parentElement!.getBoundingClientRect();
          const value = side === 'left' ? e.clientX - rect.left : e.clientY - rect.top;
          bench.current!.style.setProperty('--' + side, value + 'px');
        }}
      />
    );
  }
  const w = viewer.welcome;
  const gate = viewer.state === 'confirm' || viewer.state === 'error';
  const divided = split && view !== 0;
  const status = {
    confirm: '等待确认',
    connecting: '正在连接',
    connected: '已连接',
    error: '连接失败或已断开',
    closed: '已关闭',
  }[viewer.state];
  return (
    <main className="workbench tc-remote" data-hide-rail={gate || hide} data-rail={rail}>
      <header className="top font-mono">
        <div className="brand">
          SerialForge<span className="brand-sub">SERIAL/CONSOLE</span>
        </div>
        <Radio />
        <b>远程只读链路</b>
        <div className={'link-state ' + viewer.state}>
          <i />
          {status}
        </div>
        {w?.hostTitle && <span className="top-meta">{w.hostTitle}</span>}
        <span className="spacer" />
        {!gate && (
          <button className="top-btn" onClick={exit}>
            退出远程视图
          </button>
        )}
        <button
          aria-label="切换主题"
          title={theme === 'light' ? '切换深色 minicom 模式' : '切换浅色 PuTTY 面板模式'}
          className="top-btn"
          onClick={() => update({ theme: theme === 'dark' ? 'light' : 'dark' })}
        >
          {theme === 'dark' ? <Sun /> : <Moon />}
        </button>
      </header>
      <div className="bench" ref={bench}>
        {gate ? (
          <div className="modules">
            <div className="middle tc-center">
              <section className="pane tc-gate">
                <h2>
                  <Radio />
                  远程只读链路
                  <span className="spacer" />
                  <span className="font-mono">{viewer.fingerprint}</span>
                </h2>
                <div className="tc-dialog">
                  {viewer.error ? (
                    <p role="alert" className="error">
                      {viewer.error}
                    </p>
                  ) : (
                    <>
                      <strong>
                        只读监控 · WireGuard 端到端加密 · 仅允许官方 *.ipn.dev 中继 · 零本地配置写入
                      </strong>
                      <p>确认后将连接分享主机。请仅接入来自可信来源的链接。</p>
                    </>
                  )}
                  <div className="row">
                    <button onClick={exit}>退出远程视图，返回本地工具</button>
                    <span className="spacer" />
                    {!viewer.error && (
                      <button className="primary" onClick={() => void viewer.connect()}>
                        接入实时数据流
                      </button>
                    )}
                  </div>
                </div>
              </section>
            </div>
          </div>
        ) : (
          <>
            {!hide && (
              <>
                <aside className="rail pane">
                  <h2>远程只读链路</h2>
                  <div className="rail-body">
                    <section className="rail-block">
                      <h3>{status}</h3>
                      <strong>{w?.sourceLabel ?? '等待主机确认…'}</strong>
                      <div className="row">
                        {w &&
                          (['metrics', 'waveforms', 'sanitizedTerminal'] as const).map((key, i) => (
                            <span
                              key={key}
                              className={'pill ' + (w.disclosure[key] ? 'connected' : 'text-subtle')}
                            >
                              {['测点', '波形', '终端'][i]} {w.disclosure[key] ? '开' : '关'}
                            </span>
                          ))}
                      </div>
                    </section>
                    <section className="rail-block font-mono">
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
                            <p className="text-amber">主机超过 5s 无新心跳，可能处于后台标签页节流状态</p>
                          ) : (
                            <div>
                              心跳　{Math.max(0, Math.floor((Date.now() - viewer.lastPacketAtMs) / 1000))} s
                              前
                            </div>
                          )}
                        </>
                      )}
                    </section>
                    <section className="rail-block">
                      <button
                        disabled={!viewer.ring.length}
                        onClick={() => download('serialforge-remote-waveform.csv', telemetryCsv(viewer.ring))}
                      >
                        导出波形 CSV
                      </button>
                      <button className="unplug" onClick={exit}>
                        断开并退出远程视图
                      </button>
                    </section>
                  </div>
                </aside>
                {divider('left')}
              </>
            )}
            <div className="modules">
              <div className="module-bar">
                <button className="rail-collapse" aria-pressed={hide} onClick={() => setHide(!hide)}>
                  {hide ? '» 展开配置' : '« 隐藏配置'}
                </button>
                <button
                  className="rail-toggle"
                  onClick={() => {
                    setHide(false);
                    setRail(!rail);
                  }}
                >
                  {rail ? '收起' : '链路'}
                </button>
                <nav role="tablist">
                  {tabs.map((title, i) => (
                    <button
                      key={title}
                      role="tab"
                      aria-selected={view === i}
                      onClick={() => {
                        setView(i);
                        setRail(false);
                      }}
                    >
                      {title}
                    </button>
                  ))}
                </nav>
                {view !== 0 && (
                  <button className="split-toggle" aria-pressed={split} onClick={() => setSplit(!split)}>
                    {split ? '取消分屏' : '与终端分屏'}
                  </button>
                )}
              </div>
              <div className={divided ? 'middle split' : 'middle'} role="tabpanel">
                {view === 1 && <RemoteMetrics viewer={viewer} />}
                {view === 2 &&
                  (w?.disclosure.waveforms && w.channels.length ? (
                    <OscilloscopeCanvas key={w.revision} remote={viewer} />
                  ) : (
                    <div className="pane p-3">主机未提供波形数据</div>
                  ))}
                {divided && divider('height')}
                <StreamConsole active={view === 0 || divided} remote={viewer} />
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
