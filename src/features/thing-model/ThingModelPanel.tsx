import { DeviceDiscoveryHub } from './DeviceDiscoveryHub';
import { DeviceItemEditorModal } from './DeviceItemEditorModal';
import type { Item } from '../../profiles/profileValidation';
import type { PassiveBinding } from '../../profiles/hardwareProfileStore';
import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { Attribute, Dialect, Operation, Value } from '../../profiles/schema/openThingSchema';
import {
  configure,
  dispatch,
  draft,
  quickEol,
  select,
  update,
  useBench,
  useRefresh,
} from '../../stores/workbench';
import { defaults } from '../../core/protocol/template/ProtocolTemplateEngine';
import { Priority } from '../../core/transaction/TxScheduler';
import { Toolbar } from '../../components/layout/workbench-shell';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { DisclosureTrigger } from '../../components/ui/disclosure';
import { Field } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { Separator } from '../../components/ui/separator';
import { Slider } from '../../components/ui/slider';
import { Textarea } from '../../components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';

const dialects = { at: 'AT', kv: 'KV', cli: 'CLI', ndjson: 'NDJSON', hex: 'HEX' };
const groups = {
  all: '全部',
  channel: '通道',
  uart: '通信',
  network: '网络',
  system: '系统',
  actions: '动作',
};
const statuses = { idle: '未读', pending: '待确认', synced: '已同步', error: '失败', timeout: '超时' };
const statusToneMap = {
  idle: 'neutral',
  pending: 'pending',
  synced: 'success',
  error: 'danger',
  timeout: 'danger',
} as const;

function display(value?: Value) {
  if (typeof value === 'object' && value) return String(value.node ?? '—');
  return value ?? '—';
}

function TxButton({ id, op }: { id: string; op: Operation }) {
  const runtime = useBench((s) => s.runtime);
  const selection = { id, operation: op };
  const preview = () => select(selection);
  return (
    <Button
      variant={op !== 'get' ? 'accent' : 'secondary'}
      size="xs"
      disabled={runtime.readOnly || runtime.state !== 'connected'}
      onFocus={preview}
      onMouseEnter={preview}
      onClick={() => dispatch(selection)}
    >
      {op === 'get' ? '查询' : op === 'set' ? '写入' : '执行'}
    </Button>
  );
}

function Editor({ a }: { a: Attribute }) {
  const { runtime, live } = useBench();
  const state = runtime.items[a.id]!;
  const [show, setShow] = useState(false);
  const value = state.draftValue;
  const focus = () => select({ id: a.id, operation: 'set' });
  if (a.fields) {
    const fields = typeof value === 'object' ? value : {};
    return (
      <div className="row param-composite">
        {a.fields.map((f) => (
          <div className="row grow" key={f.key}>
            <Input
              density="xs"
              aria-label={f.label}
              autoComplete="off"
              placeholder={f.label + (f.minLength ? ' (≥' + f.minLength + '位)' : '')}
              type={f.secret && !show ? 'password' : 'text'}
              onFocus={focus}
              value={fields[f.key] ?? ''}
              maxLength={f.maxLength}
              onChange={(e) =>
                draft(a.id, {
                  ...fields,
                  [f.key]: f.type === 'number' && e.target.value ? Number(e.target.value) : e.target.value,
                })
              }
            />
            {f.secret && (
              <Button
                size="icon-xs"
                aria-label={show ? '隐藏密码' : '显示密码'}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </Button>
            )}
          </div>
        ))}
      </div>
    );
  }
  const numeric = a.type === 'number';
  const change = (text: string, slider = false) => {
    draft(a.id, numeric && text !== '' ? Number(text) : text);
    if (slider && live && !runtime.readOnly && runtime.state === 'connected')
      dispatch({ id: a.id, operation: 'set' }, Priority.Live);
  };
  return (
    <div className="row">
      {a.widget === 'slider-input' && (
        <Slider
          aria-label={a.name + ' 滑块'}
          min={a.min}
          max={a.max}
          step={a.step}
          value={typeof value === 'number' ? value : Number(state.reportedValue ?? a.min)}
          onFocus={focus}
          onChange={(e) => change(e.target.value, true)}
        />
      )}
      <Input
        density="xs"
        aria-label={a.name + ' 草稿'}
        className={a.widget ? 'short' : ''}
        type={numeric ? 'number' : 'text'}
        placeholder="输入设定值 (回车写入)"
        min={a.min}
        max={a.max}
        step={a.step}
        onFocus={focus}
        value={typeof value === 'object' ? '' : (value ?? '')}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !runtime.readOnly && runtime.state === 'connected') {
            e.preventDefault();
            dispatch({ id: a.id, operation: 'set' });
          }
        }}
      />
    </div>
  );
}

function EditItem({ target }: { target: Item | PassiveBinding }) {
  const [open, set] = useState(false);
  const source = useBench((s) => s.source);
  if (source === 'replay' || (source === 'simulator' && !('ruleId' in target))) return null;
  return (
    <>
      <Button size="xs" onClick={() => set(true)}>
        编辑
      </Button>
      {open && <DeviceItemEditorModal target={target} close={() => set(false)} />}
    </>
  );
}

function AttributeRow({ a }: { a: Attribute }) {
  const runtime = useBench((s) => s.runtime);
  const state = runtime.items[a.id]!;
  const writable = a.access.includes('set');
  const view = () =>
    select({
      id: a.id,
      operation: writable && (!a.access.includes('get') || state.draftValue !== undefined) ? 'set' : 'get',
    });
  return (
    <article className="param-row" onMouseEnter={view}>
      <strong className="truncate" title={a.name}>
        {a.name}
      </strong>
      <code className="text-muted-foreground truncate" title={a.id}>
        {a.id}
      </code>
      <div className="param-val font-mono sf-num">
        <b>{display(state.reportedValue)}</b>
        {a.unit ? <span className="text-muted-foreground"> {a.unit}</span> : null}
      </div>
      <div className={state.draftValue !== undefined ? 'draft' : ''}>
        {writable ? <Editor a={a} /> : <span className="text-muted-foreground">只读</span>}
        {state.txStatus === 'pending' && state.pendingValue !== undefined && (
          <small className="text-warning"> 待确认 {display(state.pendingValue)}</small>
        )}
      </div>
      <Badge tone={statusToneMap[state.txStatus]} className={state.txStatus}>
        {statuses[state.txStatus]}
      </Badge>
      <div className="param-ops">
        {a.access.includes('get') && <TxButton id={a.id} op="get" />}
        {writable && <TxButton id={a.id} op="set" />}
        <EditItem target={a} />
      </div>
    </article>
  );
}

export function ThingModelPanel() {
  const { runtime, dialect, templates, live, profile, source } = useBench();
  const hardware = source !== 'simulator' && source !== 'replay';
  const [group, setGroup] = useState('all');
  const [open, setOpen] = useState(false);
  const attributes = profile.attributes.filter((a) => group === 'all' || a.group === group);
  const actions = profile.actions.filter((a) => group === 'all' || group === 'actions' || a.group === group);
  useRefresh();

  return (
    <Card as="aside" className="model">
      <Toolbar>
        <span className="text-muted-foreground">格式:</span>
        <ToggleGroup variant="compact" aria-label="协议格式">
          {(Object.keys(dialects) as Dialect[]).map((key) => (
            <ToggleGroupItem key={key} active={key === dialect} onClick={() => configure({ dialect: key })}>
              {dialects[key]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Separator orientation="vertical" />
        <ToggleGroup variant="filter" aria-label="属性分组">
          {Object.entries(groups).map(([key, label]) => (
            <ToggleGroupItem key={key} active={key === group} onClick={() => setGroup(key)}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="text-muted-foreground font-mono">
          {attributes.length} 项属性 · {actions.length} 个动作
        </span>
        <span className="spacer" />
        <CheckboxField>
          <Checkbox
            disabled={runtime.readOnly}
            checked={live}
            onChange={(e) => update({ live: e.target.checked })}
          />
          滑块实时发送
        </CheckboxField>
        <DisclosureTrigger variant="secondary" size="xs" open={open} onClick={() => setOpen(!open)}>
          编辑模板
        </DisclosureTrigger>
        <Button variant="accent" size="xs" onClick={() => update({ playground: true })}>
          协议测试与代码生成
        </Button>
      </Toolbar>
      {open && (
        <div className="template-strip">
          {(['get', 'set', 'exec'] as const).map((op) => (
            <Field key={op} layout="rail">
              <span className="font-mono">{op.toUpperCase()}</span>
              <Textarea
                rows={dialect === 'ndjson' ? 2 : 1}
                value={templates[dialect][op]}
                maxLength={4096}
                onChange={(e) =>
                  configure({
                    templates: { ...templates, [dialect]: { ...templates[dialect], [op]: e.target.value } },
                  })
                }
              />
            </Field>
          ))}
          <div className="row">
            <Button
              size="xs"
              onClick={() => configure({ templates: { ...templates, [dialect]: defaults[dialect] } })}
            >
              恢复默认
            </Button>
          </div>
        </div>
      )}
      {hardware && <DeviceDiscoveryHub />}
      {(!hardware || !!(profile.attributes.length + profile.actions.length + runtime.bindings.length)) && (
        <div className="param-table" key={group}>
          <div className="param-head">
            <span>参数 / 动作</span>
            <span>键名标识</span>
            <span>当前值</span>
            <span>设定值输入</span>
            <span>状态</span>
            <span>操作</span>
          </div>
          {runtime.bindings
            .filter((b) => group === 'all' || group === b.group)
            .map((b) => {
              const point = runtime.extractor.points.get(b.ruleId),
                v = point?.stats.value;
              return (
                <article key={b.id} className="param-row">
                  <strong>{b.name}</strong>
                  <code>{b.id}</code>
                  <div className="param-val">
                    <b>{typeof v === 'number' ? v.toFixed(point?.rule.precision ?? 2) : (v ?? '—')}</b>{' '}
                    {b.unit}
                  </div>
                  <span className="text-muted-foreground">
                    {point?.rule.name ?? '测点已移除，请重新关联'}
                  </span>
                  <Badge tone="info">仅上报</Badge>
                  <div className="param-ops">
                    <EditItem target={b} />
                  </div>
                </article>
              );
            })}
          {attributes.map((a) => (
            <AttributeRow key={a.id} a={a} />
          ))}
          {actions.map((a) => {
            const txStatus = runtime.items[a.id]!.txStatus;
            return (
              <article
                className="param-row"
                key={a.id}
                onMouseEnter={() => select({ id: a.id, operation: 'exec' })}
              >
                <strong className="truncate">{a.name}</strong>
                <code className="text-muted-foreground truncate">{a.id}</code>
                <div className="param-val text-muted-foreground">—</div>
                <div className="text-muted-foreground">动作指令（点击右侧执行）</div>
                <Badge tone={statusToneMap[txStatus]} className={txStatus}>
                  {statuses[txStatus]}
                </Badge>
                <div className="param-ops">
                  <TxButton id={a.id} op="exec" />
                  <EditItem target={a} />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function PreviewBar() {
  const { preview, invalid, eol, dialect, profile, selection, mode, manual } = useBench();
  const masked = preview?.previewText !== preview?.redactedPreviewText;
  const activeDialect =
    'quick' in selection
      ? selection.quick
      : 'manual' in selection
        ? mode
        : (preview?.dialect ?? dialect).toUpperCase();
  return (
    <footer className="preview">
      <strong className="font-mono">TX 预览</strong>
      <Badge variant="topbar" mono>
        {activeDialect} · {activeDialect === 'HEX' ? 'BINARY' : profile.encoding.toUpperCase()}
      </Badge>
      {'manual' in selection && !manual.trim() ? (
        <span className="text-muted-foreground grow">在终端输入指令或选择参数项以预览发送帧</span>
      ) : preview ? (
        <>
          <code>{JSON.stringify(preview.redactedPreviewText).slice(1, -1).replaceAll('\\"', '"')}</code>
          <span className="sf-num font-mono">{preview.byteLength} B</span>
          <code>HEX {masked ? '敏感字段已隐藏' : preview.hexPreview}</code>
        </>
      ) : (
        <span className="text-warning grow">{invalid}</span>
      )}
      <span className="font-mono">
        {'quick' in selection
          ? quickEol(selection, eol)
          : preview?.dialect === 'hex'
            ? 'NONE'
            : (preview?.eol ?? eol)}
      </span>
    </footer>
  );
}
