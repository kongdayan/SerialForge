import { memo, useLayoutEffect, useRef, useState } from 'react';
import { Bluetooth, Search, X } from 'lucide-react';
import {
  bluetoothAtLibrary,
  categoryLabels,
  familyLabels,
  searchAtCatalog,
  type AtCommandCategory,
  type AtCommandEntry,
  type AtModuleFamily,
  type AtModuleProfile,
} from '../../core/at/bluetoothAtLibrary';
import { appendQuickSlots } from '../../renderers/terminal/QuickCommands';
import { configure, dispatch, select, useBench } from '../../stores/workbench';

function FilterButtons<T extends string>({
  label,
  labels,
  value,
  onChange,
}: {
  label: string;
  labels: Record<T, string>;
  value: T | 'all';
  onChange: (key: T | 'all') => void;
}) {
  return (
    <div className="at-filters" role="group" aria-label={label}>
      {(['all', ...Object.keys(labels)] as (T | 'all')[]).map((key) => (
        <button key={key} aria-pressed={value === key} onClick={() => onChange(key)}>
          {key === 'all' ? '全部' : labels[key]}
        </button>
      ))}
    </div>
  );
}

function EolBadge({ none }: { none: boolean }) {
  return <span className={none ? 'mass' : 'pill'}>{none ? '无换行 (NONE)' : '回车换行 (CRLF)'}</span>;
}

function save(module: AtModuleProfile, items: readonly AtCommandEntry[]) {
  const result = appendQuickSlots(
    items.map((cmd) => ({
      name: cmd.title,
      text: cmd.command,
      mode: 'ASCII',
      eol: cmd.eol ?? module.defaultEol,
    })),
  );
  return [
    result.added ? '已加入快捷栏 ' + result.added + ' 条' : !result.overflow && '快捷栏中已有该指令',
    result.conflicts && result.conflicts + ' 条同名同内容指令保留原格式和行尾',
    result.overflow && '快捷栏已满（64 条），跳过 ' + result.overflow + ' 条',
    !result.persisted && '本地存储不可用，仅在本页有效',
  ]
    .filter(Boolean)
    .join('，');
}

// Runtime state is mutable. Pass send availability from the refreshed terminal,
// keeping the full catalog out of its frame-by-frame render loop.
export const AtCommandLibraryPanel = memo(function AtCommandLibraryPanel({
  canSend,
  onClose,
}: {
  canSend: boolean;
  onClose?: () => void;
}) {
  const [family, setFamily] = useState<AtModuleFamily | 'all'>('all');
  const [category, setCategory] = useState<AtCommandCategory | 'all'>('all');
  const [moduleId, setModuleId] = useState('hm10');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [moduleId, family, query]);
  const modules = bluetoothAtLibrary.filter((mod) => family === 'all' || mod.family === family);
  const selected = modules.find((mod) => mod.id === moduleId);
  const results = searchAtCatalog(modules, { moduleId, query, category });

  function chooseModule(id: string) {
    setModuleId(id);
    setCategory('all');
    setQuery('');
    setNotice('');
  }

  function globalSearch() {
    setFamily('all');
    setModuleId('all');
    setNotice('');
  }

  function apply(mod: AtModuleProfile) {
    const { runtime, settings } = useBench.getState();
    const idle = runtime.state === 'disconnected';
    runtime.stopCycle();
    configure({
      mode: 'ASCII',
      checksum: 'none',
      eol: mod.defaultEol,
      selection: { manual: true },
      settings: idle ? { ...settings, baudRate: mod.defaultBaud } : settings,
      pendingBaudRate: idle ? undefined : mod.defaultBaud,
    });
    setNotice(
      '已应用 ASCII / ' +
        mod.defaultEol +
        '，' +
        (idle ? '波特率已设为 ' : '下次连接使用波特率 ') +
        mod.defaultBaud,
    );
  }

  function fill(mod: AtModuleProfile, cmd: AtCommandEntry) {
    const { runtime } = useBench.getState();
    const cycling = runtime.cycling;
    runtime.stopCycle();
    configure({
      manual: cmd.command,
      mode: 'ASCII',
      checksum: 'none',
      eol: cmd.eol ?? mod.defaultEol,
      selection: { manual: true },
    });
    setNotice(
      (cycling ? '已停止定时发送，' : '') +
        '已填入手动发送框' +
        (cmd.editableHint ? ' · ' + cmd.editableHint : ''),
    );
  }

  return (
    <aside className="at-dock" aria-label="蓝牙 / BLE 模组 AT 指令库">
      <div className="at-fixed">
        <header>
          <div className="row">
            <Bluetooth className="text-cyan" />
            <strong>蓝牙 / BLE 模组 AT 指令库</strong>
            <span className="pill font-mono">{results.length} 条</span>
            <span className="spacer" />
            {onClose && (
              <button className="icon" aria-label="关闭 AT 指令库" title="关闭 AT 指令库" onClick={onClose}>
                <X />
              </button>
            )}
          </div>
          <div className="at-search">
            <Search />
            <input
              type="search"
              aria-label="搜索 AT 指令"
              placeholder="搜指令 / 功能，如 UUID、波特率、广播、透传、MAC..."
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setNotice('');
              }}
            />
          </div>
          {notice && (
            <p role="status" className="text-cyan at-notice">
              {notice}
            </p>
          )}
        </header>
        <div className="at-controls">
          <FilterButtons
            label="协议系列"
            labels={familyLabels}
            value={family}
            onChange={(next) => {
              setFamily(next);
              chooseModule(
                next === 'all' ? 'all' : bluetoothAtLibrary.find((mod) => mod.family === next)!.id,
              );
            }}
          />
          <div className="row">
            <select
              aria-label="选择蓝牙或无线模块"
              value={moduleId}
              onChange={(e) => {
                if (e.target.value === 'all') globalSearch();
                else chooseModule(e.target.value);
              }}
            >
              <option value="all">跨模块全局搜索</option>
              {modules.map((mod) => (
                <option key={mod.id} value={mod.id}>
                  {mod.name}
                </option>
              ))}
            </select>
            {query && (selected || family !== 'all') && (
              <button className="accent" onClick={globalSearch}>
                全局搜索全部 {bluetoothAtLibrary.length} 款模块
              </button>
            )}
          </div>
          {selected && (
            <section className="at-sheet">
              <div className="row flex-wrap justify-between">
                <span>
                  <strong>{selected.chip}</strong>
                  <span className="text-muted"> · {selected.vendor}</span>
                </span>
                <span className="row">
                  <b className="font-mono">{selected.defaultBaud} 8N1</b>
                  <EolBadge none={selected.defaultEol === 'NONE'} />
                </span>
              </div>
              <p className="at-note" title={selected.atEntryNote}>
                <b>AT条件:</b> {selected.atEntryNote}
                {selected.gattUuidNote ? ' ｜ ' + selected.gattUuidNote : ''}
              </p>
              {selected.firmwareNote && <p className="text-amber at-note">{selected.firmwareNote}</p>}
              <div className="row">
                <button className="accent" onClick={() => apply(selected)}>
                  应用推荐串口与行尾
                </button>
                <button
                  onClick={() =>
                    setNotice(
                      save(
                        selected,
                        selected.commands.filter((cmd) => cmd.common),
                      ),
                    )
                  }
                >
                  导入本模块常用指令到快捷栏
                </button>
              </div>
            </section>
          )}
          <FilterButtons label="指令分类" labels={categoryLabels} value={category} onChange={setCategory} />
        </div>
      </div>
      <div ref={listRef} className="at-list">
        {!results.length && <p className="p-3 text-muted">没有匹配的指令，请更换关键词或分类。</p>}
        {results.map(({ module, command: cmd }, i) => {
          const eol = cmd.eol ?? module.defaultEol;
          return (
            <article key={cmd.id} className="at-command">
              {!selected && results[i - 1]?.module !== module && (
                <button className="at-group" onClick={() => chooseModule(module.id)}>
                  {module.name} · {module.defaultBaud} · {module.defaultEol}
                </button>
              )}
              <div className="row">
                <code>{cmd.command}</code>
                <strong>{cmd.title}</strong>
                {eol === 'NONE' && <EolBadge none />}
                <span className="spacer" />
                <div className="at-actions">
                  <button aria-label={'填入 ' + cmd.title} onClick={() => fill(module, cmd)}>
                    填入
                  </button>
                  <button
                    className="accent"
                    aria-label={'发送指令 ' + cmd.command}
                    disabled={!canSend}
                    onMouseEnter={() => select({ quick: 'ASCII', text: cmd.command, eol })}
                    onClick={() => dispatch({ quick: 'ASCII', text: cmd.command, eol })}
                  >
                    发送
                  </button>
                  <button aria-label={'收藏 ' + cmd.title} onClick={() => setNotice(save(module, [cmd]))}>
                    + 快捷
                  </button>
                </div>
              </div>
              <p className="at-desc">
                {cmd.description}
                {cmd.editableHint ? ' (' + cmd.editableHint + ')' : ''}
                {cmd.response && (
                  <span className="text-muted">
                    {' '}
                    · 应答 <span className="font-mono">{cmd.response}</span>
                  </span>
                )}
              </p>
            </article>
          );
        })}
      </div>
    </aside>
  );
});
