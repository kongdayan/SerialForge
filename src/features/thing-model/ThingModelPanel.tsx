import { CalibrationButton } from '../calibration/WeightCalibrationWizardModal';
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

const dialects = { at: 'AT', kv: '冒号 KV', cli: 'CLI', ndjson: 'NDJSON', hex: 'HEX' };
const groups = {
  all: '全部',
  weight: '称重',
  sensor: '感知',
  network: '网络',
  system: '系统',
  actions: '动作',
};
const statuses = { idle: '未读', pending: '待确认', synced: '已同步', error: '失败', timeout: '超时' };
function display(value?: Value) {
  if (typeof value === 'object' && value) return String(value.ssid ?? '—');
  return value ?? '—';
}
function TxButton({ id, op }: { id: string; op: Operation }) {
  const runtime = useBench((s) => s.runtime);
  const selection = { id, operation: op };
  const preview = () => select(selection);
  return (
    <button
      disabled={runtime.readOnly || runtime.state !== 'connected'}
      onFocus={preview}
      onMouseEnter={preview}
      onClick={() => dispatch(selection)}
      className={op !== 'get' ? 'accent' : ''}
    >
      {op === 'get' ? '查询' : op === 'set' ? '写入' : '执行'}
    </button>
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
            <input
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
              <button aria-label={show ? '隐藏密码' : '显示密码'} onClick={() => setShow(!show)}>
                {show ? <EyeOff /> : <Eye />}
              </button>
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
        <input
          aria-label={a.name + ' 滑块'}
          type="range"
          min={a.min}
          max={a.max}
          step={a.step}
          value={typeof value === 'number' ? value : Number(state.reportedValue ?? a.min)}
          onFocus={focus}
          onChange={(e) => change(e.target.value, true)}
        />
      )}
      <input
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
function AttributeRow({ a }: { a: Attribute }) {
  const runtime = useBench((s) => s.runtime);
  const state = runtime.items[a.id]!;
  const writable = a.access.includes('set');
  const view = () =>
    select({ id: a.id, operation: writable && state.draftValue !== undefined ? 'set' : 'get' });
  return (
    <article className="param-row" onMouseEnter={view}>
      <strong className="truncate" title={a.name}>
        {a.name}
      </strong>
      <code className="text-muted truncate" title={a.id}>
        {a.id}
      </code>
      <div className="param-val font-mono sf-num">
        <b>{display(state.reportedValue)}</b>
        {a.unit ? <span className="text-muted"> {a.unit}</span> : null}
      </div>
      <div className={state.draftValue !== undefined ? 'draft' : ''}>
        {writable ? (
          <Editor a={a} />
        ) : (
          <span className="text-muted">只读</span>
        )}
        {state.txStatus === 'pending' && state.pendingValue !== undefined && (
          <small className="text-amber"> 待确认 {display(state.pendingValue)}</small>
        )}
      </div>
      <span className={'pill ' + state.txStatus}>{statuses[state.txStatus]}</span>
      <div className="param-ops">
        {a.access.includes('get') && <TxButton id={a.id} op="get" />}
        {writable && <TxButton id={a.id} op="set" />}
      </div>
    </article>
  );
}
export function ThingModelPanel() {
  const { runtime, dialect, templates, live, profile } = useBench();
  const [group, setGroup] = useState('all');
  const [open, setOpen] = useState(false);
  useRefresh();
  return (
    <aside className="model pane">
      <div className="flat-bar">
        <span className="text-muted">格式:</span>
        <div className="segment compact-seg">
          {(Object.keys(dialects) as Dialect[]).map((key) => (
            <button
              key={key}
              aria-pressed={key === dialect}
              onClick={() => configure({ dialect: key })}
            >
              {dialects[key]}
            </button>
          ))}
        </div>
        <span className="bar-sep">│</span>
        <div className="compact-groups">
          {Object.entries(groups).map(([key, label]) => (
            <button key={key} aria-pressed={key === group} onClick={() => setGroup(key)}>
              {label}
            </button>
          ))}
        </div>
        <span className="text-muted font-mono">
          {group === 'all'
            ? profile.attributes.length + ' 项属性 · ' + profile.actions.length + ' 个动作'
            : '称重参数'}
        </span>
        <span className="spacer" />
        {(group === 'weight' || (runtime.transport.kind !== 'simulator' && group === 'all')) && (
          <CalibrationButton />
        )}
        <label className="row">
          <input
            type="checkbox"
            disabled={runtime.readOnly}
            checked={live}
            onChange={(e) => update({ live: e.target.checked })}
          />
          滑块实时发送
        </label>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          编辑模板
        </button>
        <button className="accent" onClick={() => update({ playground: true })}>
          协议测试与代码生成
        </button>
      </div>
      {open && (
        <div className="template-strip">
          {(['get', 'set', 'exec'] as const).map((op) => (
            <label key={op} className="rail-field">
              <span className="font-mono">{op.toUpperCase()}</span>
              <textarea
                className="font-mono"
                rows={dialect === 'ndjson' ? 2 : 1}
                value={templates[dialect][op]}
                maxLength={4096}
                onChange={(e) =>
                  configure({
                    templates: { ...templates, [dialect]: { ...templates[dialect], [op]: e.target.value } },
                  })
                }
              />
            </label>
          ))}
          <div className="row">
            <button onClick={() => configure({ templates: { ...templates, [dialect]: defaults[dialect] } })}>
              恢复默认
            </button>
          </div>
        </div>
      )}
      <div className="param-table" key={group}>
        <div className="param-head">
          <span>参数 / 动作</span>
          <span>键名标识</span>
          <span>当前值</span>
          <span>设定值输入</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {profile.attributes
          .filter((a) => group === 'all' || a.group === group)
          .map((a) => (
            <AttributeRow key={a.id} a={a} />
          ))}
        {profile.actions
          .filter((a) => group === 'all' || group === 'actions' || a.group === group)
          .map((a) => (
            <article
              className="param-row"
              key={a.id}
              onMouseEnter={() => select({ id: a.id, operation: 'exec' })}
            >
              <strong className="truncate">{a.name}</strong>
              <code className="text-muted truncate">{a.id}</code>
              <div className="param-val text-muted">—</div>
              <div className="text-muted">动作指令（点击右侧执行）</div>
              <span className={'pill ' + runtime.items[a.id]!.txStatus}>
                {statuses[runtime.items[a.id]!.txStatus]}
              </span>
              <div className="param-ops">
                <TxButton id={a.id} op="exec" />
              </div>
            </article>
          ))}
      </div>
    </aside>
  );
}
export function PreviewBar() {
  const { preview, invalid, eol, dialect, profile, selection, mode } = useBench();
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
      <span className="pill font-mono">
        {activeDialect} · {activeDialect === 'HEX' ? 'BINARY' : profile.encoding.toUpperCase()}
      </span>
      {preview ? (
        <>
          <code>
            {JSON.stringify(preview.redactedPreviewText).slice(1, -1).replaceAll('\\"', '"')}
          </code>
          <span className="sf-num font-mono">{preview.byteLength} B</span>
          <code>HEX {masked ? '敏感字段已隐藏' : preview.hexPreview}</code>
        </>
      ) : (
        <span className="text-amber grow">{invalid}</span>
      )}
      <span className="font-mono">
        {'quick' in selection ? quickEol(selection, eol) : preview?.dialect === 'hex' ? 'NONE' : eol}
      </span>
    </footer>
  );
}
