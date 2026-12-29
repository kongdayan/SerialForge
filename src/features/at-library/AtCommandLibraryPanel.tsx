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
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';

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
    <ToggleGroup variant="filter" className="at-filters" aria-label={label}>
      {(['all', ...Object.keys(labels)] as (T | 'all')[]).map((key) => (
        <ToggleGroupItem key={key} active={value === key} onClick={() => onChange(key)}>
          {key === 'all' ? '全部' : labels[key]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function EolBadge({ none }: { none: boolean }) {
  return (
    <Badge tone={none ? 'warning' : 'neutral'} mono>
      {none ? '无换行 (NONE)' : '回车换行 (CRLF)'}
    </Badge>
  );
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
            <Bluetooth className="text-primary" aria-hidden="true" />
            <strong>蓝牙 / BLE 模组 AT 指令库</strong>
            <Badge mono>{results.length} 条</Badge>
            <span className="spacer" />
            {onClose && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="关闭 AT 指令库"
                title="关闭 AT 指令库"
                onClick={onClose}
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </div>
          <div className="at-search">
            <Search aria-hidden="true" />
            <Input
              density="sm"
              mono={false}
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
            <p role="status" className="text-primary at-notice">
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
            <NativeSelect
              density="xs"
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
            </NativeSelect>
            {query && (selected || family !== 'all') && (
              <Button variant="accent" size="xs" onClick={globalSearch}>
                全局搜索全部 {bluetoothAtLibrary.length} 款模块
              </Button>
            )}
          </div>
          {selected && (
            <Card surface="inset" className="at-sheet">
              <div className="row flex-wrap justify-between">
                <span>
                  <strong>{selected.chip}</strong>
                  <span className="text-muted-foreground"> · {selected.vendor}</span>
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
              {selected.firmwareNote && <p className="text-warning at-note">{selected.firmwareNote}</p>}
              <div className="row">
                <Button variant="accent" size="xs" onClick={() => apply(selected)}>
                  应用推荐串口与行尾
                </Button>
                <Button
                  size="xs"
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
                </Button>
              </div>
            </Card>
          )}
          <FilterButtons label="指令分类" labels={categoryLabels} value={category} onChange={setCategory} />
        </div>
      </div>
      <div ref={listRef} className="at-list">
        {!results.length && <p className="p-3 text-muted-foreground">没有匹配的指令，请更换关键词或分类。</p>}
        {results.map(({ module, command: cmd }, i) => {
          const eol = cmd.eol ?? module.defaultEol;
          return (
            <article key={cmd.id} className="at-command">
              {!selected && results[i - 1]?.module !== module && (
                <Button variant="secondary" size="xs" className="at-group" onClick={() => chooseModule(module.id)}>
                  {module.name} · {module.defaultBaud} · {module.defaultEol}
                </Button>
              )}
              <div className="row">
                <code>{cmd.command}</code>
                <strong>{cmd.title}</strong>
                {eol === 'NONE' && <EolBadge none />}
                <span className="spacer" />
                <div className="at-actions">
                  <Button size="xs" aria-label={'填入 ' + cmd.title} onClick={() => fill(module, cmd)}>
                    填入
                  </Button>
                  <Button
                    variant="accent"
                    size="xs"
                    aria-label={'发送指令 ' + cmd.command}
                    disabled={!canSend}
                    onMouseEnter={() => select({ quick: 'ASCII', text: cmd.command, eol })}
                    onClick={() => dispatch({ quick: 'ASCII', text: cmd.command, eol })}
                  >
                    发送
                  </Button>
                  <Button
                    size="xs"
                    aria-label={'收藏 ' + cmd.title}
                    onClick={() => setNotice(save(module, [cmd]))}
                  >
                    + 快捷
                  </Button>
                </div>
              </div>
              <p className="at-desc">
                {cmd.description}
                {cmd.editableHint ? ' (' + cmd.editableHint + ')' : ''}
                {cmd.response && (
                  <span className="text-muted-foreground">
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
