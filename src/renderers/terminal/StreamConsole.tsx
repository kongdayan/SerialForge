import { AgentButton } from '../../features/extractor/LogRuleAgentModal';
import type { RemoteViewerSession } from '../../core/tailcat/RemoteViewerSession';
import { AtCommandLibraryPanel } from '../../features/at-library/AtCommandLibraryPanel';
import { QuickCommands } from './QuickCommands';
import { download } from '../../features/files';
import type { ManualChecksum } from '../../core/protocol/template/ProtocolTemplateEngine';
import { parseAnsi } from './ansi';
import { synthesizeRxTemplate } from '../../core/protocol/matcher/TypedRxMatcher';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, SendHorizontal, X } from 'lucide-react';
import {
  cycleManual,
  update,
  message,
  notify,
  configure,
  dispatch,
  select,
  useBench,
  useRefresh,
} from '../../stores/workbench';
import { formatHexAsciiColumns } from '../../core/protocol/hex';
import { EOL, type Eol } from '../../core/protocol/eol';
import type { Frame } from '../../core/protocol/demux/BoundedStreamDemuxer';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Toggle } from '../../components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';

const tabs = { all: '全部', log: '仅业务日志', telemetry: '仅遥测', hex: 'HEX + ASCII' };
const height = 24;

const RecordLine = memo(function RecordLine({
  frame,
  hex,
  timestamp,
  remote,
  selected,
}: {
  frame: Frame;
  hex: boolean;
  timestamp: boolean;
  selected: boolean;
  remote: boolean;
}) {
  const spans = parseAnsi(frame.text);
  const line = spans.map((s) => s.text).join('');
  const jump = () => update({ jump: { from: 'console', frameId: frame.frameId, time: frame.timestampUs } });

  function bind(start?: number, end = line.length) {
    if (remote || frame.direction !== 'rx' || !line) return;
    if (start === undefined) {
      const numeric = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.exec(line);
      start = line.startsWith('device/')
        ? 7
        : line.startsWith('Connected to ')
          ? 13
          : line.startsWith('+')
            ? line.indexOf(':') + 1
            : line.includes('=')
              ? line.lastIndexOf('=') + 1
              : (numeric?.index ?? 0);
      const quantity =
        /([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(?:°C|℃|%|m?V|m?A|[kMG]?Hz|rpm|ms|dBm|k?Pa|lux|C)$/.exec(
          line,
        );
      if (quantity) {
        start = quantity.index;
        end = start + quantity[1]!.length;
      }
    }
    try {
      const template = synthesizeRxTemplate(line, { start, end });
      update({ binding: { line, template, id: frame.id } });
    } catch (e) {
      message(e);
    }
  }

  const cols = hex ? formatHexAsciiColumns(frame.rawBytes) : null;
  return (
    <div data-frame={frame.frameId} className={'log-line ' + frame.kind + (selected ? ' selected' : '')}>
      {timestamp ? (
        <time
          {...(!remote && frame.kind === 'telemetry'
            ? {
                role: 'button',
                tabIndex: 0,
                title: '定位波形',
                onClick: jump,
                onKeyDown: (e) => {
                  if (e.key === 'Enter') jump();
                },
              }
            : {})}
        >
          {new Date(frame.timestampUs / 1000).toTimeString().slice(0, 8)}.
          {String(Math.floor(frame.timestampUs / 1000) % 1000).padStart(3, '0')}
        </time>
      ) : (
        !remote &&
        frame.kind === 'telemetry' && (
          <button type="button" className="bind-btn" title="定位波形" onClick={jump}>
            ↗
          </button>
        )
      )}
      <b
        data-dir={frame.direction}
        className={
          frame.direction === 'tx' ? 'text-amber' : frame.direction === 'rx' ? 'text-cyan' : 'text-emerald'
        }
      >
        {frame.direction === 'event' ? '••' : frame.direction.toUpperCase()}
      </b>
      {cols ? (
        <>
          <span className="hex">{cols.hex}</span>
          <span>{cols.ascii}</span>
        </>
      ) : (
        <span
          onMouseUp={(e) => {
            const sel = window.getSelection();
            if (!sel?.rangeCount || sel.isCollapsed) return;
            const range = sel.getRangeAt(0);
            if (
              e.currentTarget.contains(range.startContainer) &&
              e.currentTarget.contains(range.endContainer)
            ) {
              const before = range.cloneRange();
              before.selectNodeContents(e.currentTarget);
              before.setEnd(range.startContainer, range.startOffset);
              const offset = before.toString().length;
              bind(offset, offset + range.toString().length);
            }
          }}
        >
          {spans.length === 1 && !spans[0]?.color && !spans[0]?.bold
            ? line
            : spans.map((s, i) => (
                <span key={i} className={s.bold ? 'font-bold' : undefined} style={{ color: s.color }}>
                  {s.text}
                </span>
              ))}
        </span>
      )}
      {!remote && frame.direction === 'rx' && line && (
        <button type="button" className="bind-btn" onClick={() => bind()}>
          绑定属性
        </button>
      )}
      {(line || cols) && (
        <button
          type="button"
          className="bind-btn copy-line-btn"
          title="复制该帧文本"
          onClick={() => {
            const copyContent = cols ? `${cols.hex}  ${cols.ascii}` : line;
            void navigator.clipboard?.writeText(copyContent);
            notify('已复制该行日志');
          }}
        >
          复制
        </button>
      )}
    </div>
  );
});

function ManualTx() {
  const { manual, mode, eol, runtime, preview, selection, checksum } = useBench();
  const [interval, setIntervalMs] = useState('1000');
  const [, refresh] = useState(0);
  useEffect(() => () => runtime.stopCycle(), [runtime]);
  const history = useRef<string[]>([]);
  const pos = useRef(0);
  function input(value: string) {
    configure({ manual: value, selection: { manual: true } });
  }
  return (
    <form
      className="row terminal-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!('manual' in selection)) select({ manual: true });
        const packet = useBench.getState().preview;
        if (!packet || runtime.readOnly || runtime.state !== 'connected') return;
        dispatch({ manual: true });
        if (packet.previewText === packet.redactedPreviewText) {
          history.current = [...history.current.filter((s) => s !== manual), manual].slice(-50);
        }
        pos.current = history.current.length;
        if (!runtime.cycling) input('');
      }}
    >
      <div className="row tx-options">
        <NativeSelect
          density="xs"
          width="auto"
          aria-label="发送模式"
          value={mode}
          onChange={(e) =>
            configure({ mode: e.target.value as 'ASCII' | 'HEX', selection: { manual: true } })
          }
        >
          <option>ASCII</option>
          <option>HEX</option>
        </NativeSelect>
        <NativeSelect
          density="xs"
          width="auto"
          aria-label="行尾"
          value={eol}
          onChange={(e) => configure({ eol: e.target.value as Eol, selection: { manual: true } })}
        >
          {Object.keys(EOL).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </NativeSelect>
        <label className="row">
          附加校验
          <NativeSelect
            density="xs"
            width="auto"
            aria-label="附加校验"
            value={checksum}
            onChange={(e) =>
              configure({ checksum: e.target.value as ManualChecksum, selection: { manual: true } })
            }
          >
            <option value="none">无校验</option>
            <option value="modbus">Modbus CRC16 (LE)</option>
            <option value="ccitt">CRC16-CCITT (BE)</option>
            <option value="crc8">CRC8</option>
            <option value="xor">XOR 异或校验</option>
            <option value="sum8">SUM8 累加和</option>
          </NativeSelect>
        </label>
        <span className="spacer" />
        <CheckboxField>
          <Checkbox
            checked={runtime.cycling}
            disabled={!runtime.cycling && (runtime.readOnly || runtime.state !== 'connected' || !manual)}
            onChange={(e) => {
              if (e.target.checked) {
                select({ manual: true });
                cycleManual(+interval);
              } else runtime.stopCycle();
              refresh((n) => n + 1);
            }}
          />
          定时发送
        </CheckboxField>
        <Input
          density="xs"
          aria-label="定时发送间隔"
          className="short"
          type="number"
          min="10"
          max="60000"
          value={interval}
          disabled={runtime.cycling}
          onChange={(e) => setIntervalMs(e.target.value)}
          onBlur={() => setIntervalMs(String(Math.max(10, Math.min(60000, Math.round(+interval)))))}
        />
        <span>ms</span>
      </div>
      <div className="row">
        <Input
          density="default"
          aria-label="手动发送"
          className="flex-1 font-mono"
          placeholder={mode === 'ASCII' ? '输入命令，↑ ↓ 查看历史' : 'AA 55 01'}
          value={manual}
          onFocus={() => select({ manual: true })}
          onChange={(e) => input(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              pos.current = Math.min(
                history.current.length,
                Math.max(0, pos.current + (e.key === 'ArrowUp' ? -1 : 1)),
              );
              input(history.current[pos.current] ?? '');
            }
          }}
        />
        <Button
          type="submit"
          variant="default"
          size="default"
          disabled={
            runtime.readOnly ||
            !manual ||
            runtime.state !== 'connected' ||
            ('manual' in selection && !preview)
          }
        >
          <SendHorizontal aria-hidden="true" />
          发送
        </Button>
      </div>
    </form>
  );
}

export function StreamConsole({ active = true, remote }: { active?: boolean; remote?: RemoteViewerSession }) {
  const [atLibraryOpen, setAtLibraryOpen] = useState(false);
  const [darkTerm, setDarkTerm] = useState(true);
  const [timestamp, setTimestamp] = useState(true);
  const lastTextTab = useRef<Exclude<keyof typeof tabs, 'hex'>>('log');
  const runtime = useBench((s) => remote ?? s.runtime);
  const [tab, setTab] = useState<keyof typeof tabs>('log');
  const [query, setQuery] = useState('');
  const viewport = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const [anchor, setAnchor] = useState(0);
  const jump = useBench((s) => (remote ? undefined : s.jump));

  useLayoutEffect(() => {
    if (!active || jump?.from !== 'scope') return;
    const all = runtime.logs.view();
    for (let i = all.length - 1; i >= 0; i--) {
      if (all.at(i)?.frameId !== jump.frameId) continue;
      lastTextTab.current = 'all';
      setTab('all');
      setQuery('');
      setFollow(false);
      setAnchor(all.head + Math.max(0, i - Math.floor((viewport.current?.clientHeight ?? 0) / height / 2)));
      viewport.current?.focus({ preventScroll: true });
      return;
    }
    message('对应终端帧已移出缓冲区');
  }, [jump, runtime, active]);

  useRefresh(active ? 66 : 0);
  const view = runtime.logs.view(tab === 'hex' ? 'all' : tab);
  const trimmedQuery = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!trimmedQuery) return null;
    const matches: Frame[] = [];
    for (let i = 0; i < view.length; i++) {
      const f = view.at(i);
      if (f && f.text.toLowerCase().includes(trimmedQuery)) matches.push(f);
    }
    return matches;
  }, [trimmedQuery, view, view.head, view.length]);

  const totalCount = filtered ? filtered.length : view.length;
  const baseHead = filtered ? 0 : view.head;
  const count = Math.ceil((viewport.current?.clientHeight ?? 240) / height) + 3;
  const start = follow
    ? Math.max(0, totalCount - count)
    : Math.min(Math.max(0, totalCount - count), Math.max(0, anchor - baseHead - 1));
  const rows = [];
  for (let i = start; i < Math.min(totalCount, start + count); i++) {
    const frame = filtered ? filtered[i]! : view.at(i)!;
    rows.push(
      <RecordLine
        key={frame.frameId}
        frame={frame}
        remote={!!remote}
        selected={frame.frameId === jump?.frameId}
        timestamp={timestamp}
        hex={tab === 'hex'}
      />,
    );
  }

  useLayoutEffect(() => {
    const el = viewport.current!;
    if (follow) el.scrollTop = el.scrollHeight;
    else el.scrollTop = Math.max(0, anchor - baseHead) * height;
  }, [active, follow, view, baseHead, totalCount, anchor, atLibraryOpen]);

  return (
    <Card as="section" hidden={!active} className={'console' + (darkTerm ? ' dark-term' : '')}>
      <div className="row console-options">
        {!remote && (
          <AgentButton
            hex={tab === 'hex'}
            filter={(f) =>
              (tab === 'telemetry'
                ? f.kind === 'telemetry'
                : !trimmedQuery || tab !== 'log' || f.kind !== 'telemetry') &&
              f.text.toLowerCase().includes(trimmedQuery)
            }
          />
        )}
        {!remote && (
          <Toggle
            variant={atLibraryOpen ? 'default' : 'accent'}
            size="xs"
            pressed={atLibraryOpen}
            onPressedChange={setAtLibraryOpen}
          >
            AT 指令库
          </Toggle>
        )}
        <CheckboxField>
          <Checkbox
            checked={follow}
            onChange={() => {
              setFollow(!follow);
              setAnchor(baseHead + Math.floor(viewport.current!.scrollTop / height));
            }}
          />
          自动滚屏 (跟随最新帧)
        </CheckboxField>
        <CheckboxField>
          <Checkbox
            checked={tab === 'hex'}
            onChange={(e) => {
              setTab(e.target.checked ? 'hex' : lastTextTab.current);
              setFollow(true);
            }}
          />
          HEX 十六进制显示
        </CheckboxField>
        <CheckboxField>
          <Checkbox checked={timestamp} onChange={() => setTimestamp(!timestamp)} />
          显示时间戳
        </CheckboxField>
        <CheckboxField>
          <Checkbox checked={darkTerm} onChange={() => setDarkTerm(!darkTerm)} />
          黑底终端
        </CheckboxField>
        <span className="spacer" />
        <div className="sf-filter-wrap">
          <Input
            density="xs"
            aria-label="过滤终端日志"
            className="console-filter font-mono"
            placeholder="过滤关键字..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setFollow(true);
            }}
          />
          {query && (
            <button
              type="button"
              className="sf-filter-clear"
              aria-label="清除日志过滤"
              title="清除过滤关键字"
              onClick={() => {
                setQuery('');
                setFollow(true);
              }}
            >
              <X aria-hidden="true" />
            </button>
          )}
        </div>
        <ToggleGroup variant="tabs-underline" aria-label="日志视图模式">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map((k) => (
            <ToggleGroupItem
              key={k}
              active={tab === k}
              title={k === 'log' ? '仅业务日志 (折叠遥测)' : tabs[k]}
              onClick={() => {
                if (k !== 'hex') lastTextTab.current = k;
                setTab(k);
                setFollow(true);
                viewport.current!.scrollLeft = 0;
              }}
            >
              {tabs[k]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Badge mono>{totalCount} 帧</Badge>
        <Button
          size="xs"
          title="保存当前筛选的全部帧"
          onClick={() => {
            const lines = [];
            for (let i = 0; i < totalCount; i++) {
              const f = filtered ? filtered[i]! : view.at(i)!;
              const cols = tab === 'hex' ? formatHexAsciiColumns(f.rawBytes) : null;
              const text = cols
                ? cols.hex + '  ' + cols.ascii
                : parseAnsi(f.text)
                    .map((s) => s.text)
                    .join('')
                    .trimEnd();
              lines.push(
                new Date(f.timestampUs / 1000).toISOString() + ' ' + f.direction.toUpperCase() + ' ' + text,
              );
            }
            download('serialforge-log.txt', lines.join('\r\n'));
          }}
        >
          保存日志 (.txt)
        </Button>
        <Button
          size="xs"
          aria-label="清空终端"
          title="清空终端"
          onClick={() => {
            runtime.clearLogs();
            setAnchor(0);
            setFollow(true);
          }}
        >
          清空终端
        </Button>
      </div>
      <div className={atLibraryOpen ? 'console-body with-library' : 'console-body'}>
        <div className="terminal-stack">
          <div
            className="term-screen grow min-h-0 overflow-auto"
            ref={viewport}
            tabIndex={-1}
            onScroll={(e) => {
              const el = e.currentTarget;
              const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
              if (!atEnd || !follow) {
                setFollow(atEnd);
                setAnchor(baseHead + Math.floor(el.scrollTop / height));
              }
            }}
          >
            {remote && !remote.welcome?.disclosure.sanitizedTerminal && (
              <p className="p-3 text-muted-foreground">
                {remote.welcome ? '主机未开启终端文本分享' : '正在等待主机数据…'}
              </p>
            )}
            {totalCount === 0 && (!remote || remote.welcome?.disclosure.sanitizedTerminal) && (
              <div className="sf-term-empty">
                {trimmedQuery ? (
                  <>
                    <span>无匹配「{query.trim()}」的日志帧</span>
                    <Button
                      size="xs"
                      onClick={() => {
                        setQuery('');
                        setFollow(true);
                      }}
                    >
                      清除过滤
                    </Button>
                  </>
                ) : (
                  <span>
                    {'state' in runtime && runtime.state !== 'connected'
                      ? '尚未连接串口 · 在左侧选择传输方式并连接设备，或切换至内置仿真源体验'
                      : '终端已就绪 · 等待串口收发数据…'}
                  </span>
                )}
              </div>
            )}
            <div className="relative font-mono sf-num" style={{ height: totalCount * height }}>
              <div className="absolute min-w-full w-max" style={{ top: start * height }}>
                {rows}
              </div>
            </div>
            {!follow && totalCount > count && (
              <Button
                variant="accent"
                size="xs"
                className="sf-term-jump-latest"
                onClick={() => {
                  setFollow(true);
                  if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
                }}
              >
                <ArrowDownToLine aria-hidden="true" />
                回到最新帧
              </Button>
            )}
          </div>
          {remote ? (
            <footer className="tc-footer">只读远程终端 · 硬件发送已物理隔离</footer>
          ) : (
            <>
              <QuickCommands onOpenLibrary={() => setAtLibraryOpen(true)} />
              <ManualTx />
            </>
          )}
        </div>
        {!remote && atLibraryOpen && (
          <AtCommandLibraryPanel
            canSend={runtime.state === 'connected' && 'readOnly' in runtime && !runtime.readOnly}
            onClose={() => setAtLibraryOpen(false)}
          />
        )}
      </div>
    </Card>
  );
}
