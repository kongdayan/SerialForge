import { parseAnsi } from './ansi';
import { synthesizeRxTemplate } from '../../core/protocol/matcher/TypedRxMatcher';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Terminal, ArrowDownToLine, SendHorizontal, Trash2 } from 'lucide-react';
import { update, message, configure, dispatch, select, useBench, useRefresh } from '../../stores/workbench';
import { formatHexAsciiColumns } from '../../core/protocol/hex';
import { EOL, type Eol } from '../../core/protocol/eol';
import type { Frame } from '../../core/protocol/demux/BoundedStreamDemuxer';
const tabs = { all: '全部', log: '仅业务日志', telemetry: '仅遥测', hex: 'HEX + ASCII' };
const height = 24;
const RecordLine = memo(function RecordLine({
  frame,
  hex,
  selected,
}: {
  frame: Frame;
  hex: boolean;
  selected: boolean;
}) {
  const spans = parseAnsi(frame.text);
  const line = spans.map((s) => s.text).join('');
  const jump = () => update({ jump: { from: 'console', frameId: frame.frameId, time: frame.timestampUs } });
  function bind(start?: number, end = line.length) {
    if (frame.direction !== 'rx' || !line) return;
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
      <time
        {...(frame.kind === 'telemetry'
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
      <b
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
                <span key={i} style={{ color: s.color, fontWeight: s.bold ? 700 : undefined }}>
                  {s.text}
                </span>
              ))}
        </span>
      )}
      {frame.direction === 'rx' && line && (
        <button className="bind-btn" onClick={() => bind()}>
          绑定属性
        </button>
      )}
    </div>
  );
});
function ManualTx() {
  const { manual, mode, eol, runtime, preview, selection } = useBench();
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
        input('');
      }}
    >
      <select
        aria-label="发送模式"
        value={mode}
        onChange={(e) => configure({ mode: e.target.value as 'ASCII' | 'HEX', selection: { manual: true } })}
      >
        <option>ASCII</option>
        <option>HEX</option>
      </select>
      <input
        aria-label="手动发送"
        className="font-mono"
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
      <select aria-label="行尾" value={eol} onChange={(e) => configure({ eol: e.target.value as Eol })}>
        {Object.keys(EOL).map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <button
        className="primary"
        disabled={
          runtime.readOnly || !manual || runtime.state !== 'connected' || ('manual' in selection && !preview)
        }
      >
        <SendHorizontal />
        发送
      </button>
    </form>
  );
}
export function StreamConsole() {
  const runtime = useBench((s) => s.runtime);
  const [tab, setTab] = useState<keyof typeof tabs>('log');
  const [query, setQuery] = useState('');
  const viewport = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const [anchor, setAnchor] = useState(0);
  const jump = useBench((s) => s.jump);
  useLayoutEffect(() => {
    if (jump?.from !== 'scope') return;
    const all = runtime.logs.view();
    for (let i = all.length - 1; i >= 0; i--) {
      if (all.at(i)?.frameId !== jump.frameId) continue;
      setTab('all');
      setQuery('');
      setFollow(false);
      setAnchor(all.head + Math.max(0, i - Math.floor((viewport.current?.clientHeight ?? 0) / height / 2)));
      viewport.current?.focus({ preventScroll: true });
      return;
    }
    message('对应终端帧已移出缓冲区');
  }, [jump, runtime]);
  useRefresh(66);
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
        selected={frame.frameId === jump?.frameId}
        hex={tab === 'hex'}
      />,
    );
  }
  useLayoutEffect(() => {
    const el = viewport.current!;
    if (follow) el.scrollTop = el.scrollHeight;
    else el.scrollTop = Math.max(0, anchor - baseHead) * height;
  }, [follow, view, baseHead, totalCount, anchor]);
  return (
    <section className="console pane">
      <h2>
        <Terminal />
        终端
        <span className="pill font-mono sf-num">{totalCount} 帧</span>
        <span className="spacer" />
        <input
          aria-label="过滤终端日志"
          className="console-filter font-mono"
          placeholder="过滤关键字..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setFollow(true);
          }}
        />
        <div className="tabs">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map((k) => (
            <button
              key={k}
              aria-pressed={tab === k}
              title={k === 'log' ? '仅业务日志 (折叠遥测)' : tabs[k]}
              onClick={() => {
                setTab(k);
                setFollow(true);
                viewport.current!.scrollLeft = 0;
              }}
            >
              {tabs[k]}
            </button>
          ))}
        </div>
        <button
          aria-label="跟随最新帧"
          title="跟随最新帧"
          aria-pressed={follow}
          onClick={() => {
            setFollow(!follow);
            setAnchor(baseHead + Math.floor(viewport.current!.scrollTop / height));
          }}
        >
          <ArrowDownToLine />
        </button>
        <button
          aria-label="清空终端"
          title="清空终端"
          onClick={() => {
            runtime.clearLogs();
            setAnchor(0);
            setFollow(true);
          }}
        >
          <Trash2 />
        </button>
      </h2>
      <div
        className="grow min-h-0 overflow-auto"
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
        <div className="relative font-mono sf-num" style={{ height: totalCount * height }}>
          <div className="absolute min-w-full w-max" style={{ top: start * height }}>
            {rows}
          </div>
        </div>
      </div>
      <ManualTx />
    </section>
  );
}
