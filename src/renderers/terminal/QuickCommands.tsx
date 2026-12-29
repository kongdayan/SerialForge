import { useEffect, useState } from 'react';
import { Plus, RotateCcw, X } from 'lucide-react';
import { EOL, type Eol } from '../../core/protocol/eol';
import { dispatch, useBench } from '../../stores/workbench';
import { Button } from '../../components/ui/button';
import { DisclosureTrigger } from '../../components/ui/disclosure';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';

export type QuickSlot = { name: string; mode: 'ASCII' | 'HEX'; text: string; eol?: Eol };
const limit = 64;
export const QUICK_COMMANDS_STORAGE_KEY = 'serialforge.quickCommands.v2';

export const defaultQuickSlots: QuickSlot[] = [
  { name: 'AT 测试', mode: 'ASCII', text: 'AT' },
  { name: '查询版本', mode: 'ASCII', text: 'AT+VER?' },
  { name: '查询通道1', mode: 'ASCII', text: 'AT+CH1_VAL?' },
  { name: '查询节点IP', mode: 'ASCII', text: 'AT+NET_IP?' },
  { name: '连通自检', mode: 'ASCII', text: 'AT+PING' },
  { name: 'HEX 读寄存器示例', mode: 'HEX', text: 'AA 55 01 00 01 BD D4' },
];

const listeners = new Set<(slots: QuickSlot[]) => void>();
let unsaved: QuickSlot[] | undefined;

export function loadQuickSlots(): QuickSlot[] {
  if (unsaved) return unsaved;
  try {
    const raw = globalThis.localStorage?.getItem(QUICK_COMMANDS_STORAGE_KEY);
    if (!raw) return defaultQuickSlots.map((s) => ({ ...s }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > limit) return defaultQuickSlots.map((s) => ({ ...s }));
    const valid = parsed.filter(
      (s): s is QuickSlot =>
        !!s &&
        typeof s === 'object' &&
        typeof s.name === 'string' &&
        (s.mode === 'ASCII' || s.mode === 'HEX') &&
        typeof s.text === 'string' &&
        (s.eol === undefined || (typeof s.eol === 'string' && Object.hasOwn(EOL, s.eol))),
    );
    return valid.length || parsed.length === 0
      ? valid.map((s) => ({ ...s }))
      : defaultQuickSlots.map((s) => ({ ...s }));
  } catch {
    return defaultQuickSlots.map((s) => ({ ...s }));
  }
}

function commit(slots: QuickSlot[]) {
  try {
    globalThis.localStorage.setItem(QUICK_COMMANDS_STORAGE_KEY, JSON.stringify(slots));
    unsaved = undefined;
  } catch {
    unsaved = slots;
  }
  listeners.forEach((notify) => notify(slots));
}

export function appendQuickSlots(items: readonly QuickSlot[]) {
  const slots = [...loadQuickSlots()];
  const before = slots.length;
  let conflicts = 0;
  let overflow = 0;
  for (const item of items) {
    const match = slots.find((s) => s.name === item.name && s.text === item.text);
    if (match) {
      if (match.eol !== item.eol || match.mode !== item.mode) conflicts++;
    } else if (slots.length === limit) overflow++;
    else slots.push(item);
  }
  if (slots.length > before) commit(slots);
  return { added: slots.length - before, conflicts, overflow, persisted: !unsaved };
}

export function QuickCommands({ onOpenLibrary }: { onOpenLibrary?: () => void }) {
  const { runtime } = useBench();
  const [open, setOpen] = useState(false);
  const [slots, setSlots] = useState(loadQuickSlots);
  useEffect(() => {
    listeners.add(setSlots);
    return () => {
      listeners.delete(setSlots);
    };
  }, []);
  function patch(i: number, change: Partial<QuickSlot>) {
    commit(slots.map((s, j) => (i === j ? { ...s, ...change } : s)));
  }
  return (
    <div className="quick">
      <DisclosureTrigger open={open} onClick={() => setOpen(!open)}>
        快捷指令列表 <span className="text-muted-foreground">({slots.length})</span>
      </DisclosureTrigger>
      {open && (
        <div className="quick-list">
          <div className="row">
            {onOpenLibrary && (
              <Button variant="accent" size="xs" onClick={onOpenLibrary}>
                从 AT 指令库导入
              </Button>
            )}
            <span className="text-muted-foreground">ASCII 可指定行尾，HEX 原样发送。回车发送当前条。</span>
          </div>
          {slots.map(({ name, mode, text, eol }, i) => {
            const canSend = !runtime.readOnly && runtime.state === 'connected' && !!text;
            return (
              <div className="row" key={i}>
                {runtime.transport.kind !== 'simulator' && defaultQuickSlots.some((s) => s.text === text) && (
                  <span className="text-muted-foreground">演示示例</span>
                )}
                <Input
                  density="xs"
                  mono={false}
                  aria-label={'指令名称 ' + (i + 1)}
                  value={name}
                  onChange={(e) => patch(i, { name: e.target.value })}
                />
                <NativeSelect
                  density="xs"
                  width="auto"
                  aria-label={'指令格式 ' + (i + 1)}
                  value={mode}
                  onChange={(e) => patch(i, { mode: e.target.value as QuickSlot['mode'] })}
                >
                  <option>ASCII</option>
                  <option>HEX</option>
                </NativeSelect>
                <Input
                  density="xs"
                  aria-label={'指令内容 ' + (i + 1)}
                  className="font-mono"
                  value={text}
                  onChange={(e) => patch(i, { text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && canSend) {
                      e.preventDefault();
                      dispatch({ quick: mode, text, eol });
                    }
                  }}
                />
                <NativeSelect
                  density="xs"
                  width="auto"
                  aria-label={'指令行尾 ' + (i + 1)}
                  disabled={mode === 'HEX'}
                  value={mode === 'HEX' ? 'NONE' : (eol ?? '')}
                  onChange={(e) => patch(i, { eol: (e.target.value || undefined) as Eol | undefined })}
                >
                  <option value="">跟随</option>
                  {Object.keys(EOL).map((key) => (
                    <option key={key}>{key}</option>
                  ))}
                </NativeSelect>
                <Button
                  size="xs"
                  aria-label={'发送 ' + name}
                  disabled={!canSend}
                  onClick={() => dispatch({ quick: mode, text, eol })}
                >
                  发送
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={'删除指令 ' + (i + 1)}
                  onClick={() => commit(slots.filter((_, j) => j !== i))}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            );
          })}
          <div className="row">
            <Button
              size="xs"
              disabled={slots.length >= limit}
              onClick={() =>
                commit([...slots, { name: '指令 ' + (slots.length + 1), mode: 'ASCII', text: '' }])
              }
            >
              <Plus aria-hidden="true" />
              新增指令条
            </Button>
            <Button size="xs" onClick={() => commit(defaultQuickSlots.map((s) => ({ ...s })))}>
              <RotateCcw aria-hidden="true" />
              恢复默认指令
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
