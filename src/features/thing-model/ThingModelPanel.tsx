import { CalibrationButton } from '../calibration/WeightCalibrationWizardModal';
import { useState } from 'react';
import { Boxes, Code2, Eye, EyeOff, Play, RotateCcw, Braces } from 'lucide-react';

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
      {op === 'get' ? (
        '查询'
      ) : op === 'set' ? (
        '写入'
      ) : (
        <>
          <Play />
          执行
        </>
      )}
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
      <div className="space-y-2">
        {a.fields.map((f) => (
          <div className="row" key={f.key}>
            <input
              aria-label={f.label}
              autoComplete="off"
              placeholder={f.label + (f.minLength ? ' · 至少 ' + f.minLength + ' 位' : '')}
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
        placeholder="草稿 (回车写入)"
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
function AttributeCard({ a }: { a: Attribute }) {
  const runtime = useBench((s) => s.runtime);
  const state = runtime.items[a.id]!;
  const writable = a.access.includes('set');
  const view = () =>
    select({ id: a.id, operation: writable && state.draftValue !== undefined ? 'set' : 'get' });
  return (
    <article className="attribute" onMouseEnter={view}>
      <div className="row justify-between">
        <strong>{a.name}</strong>
        <span className={'pill ' + state.txStatus}>{statuses[state.txStatus]}</span>
      </div>
      <div className="id font-mono">
        {a.id}
        {a.legacyId !== a.id && <span className="opacity-60"> · {a.legacyId}</span>}
      </div>
      {writable && (
        <div className={state.draftValue !== undefined ? 'draft' : ''}>
          <Editor a={a} />
        </div>
      )}
      <div className="row">
        <div className="reported">
          <span className="text-muted">上报 </span>
          <b className="font-mono sf-num">{display(state.reportedValue)}</b> {a.unit}
        </div>
        {a.access.includes('get') && <TxButton id={a.id} op="get" />}
        {writable && <TxButton id={a.id} op="set" />}
      </div>
      {state.txStatus === 'pending' && state.pendingValue !== undefined && (
        <small className="text-amber">待确认 {display(state.pendingValue)}</small>
      )}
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
      <h2>
        <Boxes />
        物模型
        <span className="spacer" />
        <button className="accent" onClick={() => update({ playground: true })}>
          协议测试与代码生成
        </button>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <Code2 />
          编辑模板
        </button>
      </h2>
      <div className="model-head">
        <div className="segment">
          {(Object.keys(dialects) as Dialect[]).map((key) => (
            <button
              className="flex-1"
              key={key}
              aria-pressed={key === dialect}
              onClick={() => configure({ dialect: key })}
            >
              {dialects[key]}
            </button>
          ))}
        </div>
        {open && (
          <div className="drawer">
            {(['get', 'set', 'exec'] as const).map((op) => (
              <label key={op}>
                {op.toUpperCase()}
                <textarea
                  className="font-mono"
                  rows={dialect === 'ndjson' ? 3 : 1}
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
            <button onClick={() => configure({ templates: { ...templates, [dialect]: defaults[dialect] } })}>
              <RotateCcw />
              恢复默认
            </button>
          </div>
        )}
        <div className="tabs">
          {Object.entries(groups).map(([key, label]) => (
            <button key={key} aria-pressed={key === group} onClick={() => setGroup(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="card-scroll" key={group}>
        {(group === 'all' || group === 'weight') && (
          <div className="row justify-between text-muted">
            <span>
              {group === 'all'
                ? profile.attributes.length + ' 项属性 · ' + profile.actions.length + ' 个动作'
                : '称重参数'}
            </span>
            <label className="row">
              <input
                type="checkbox"
                disabled={runtime.readOnly}
                checked={live}
                onChange={(e) => update({ live: e.target.checked })}
              />
              滑块实时发送
            </label>
          </div>
        )}
        {(group === 'weight' || (runtime.transport.kind !== 'simulator' && group === 'all')) && (
          <CalibrationButton />
        )}
        {profile.attributes
          .filter((a) => group === 'all' || a.group === group)
          .map((a) => (
            <AttributeCard key={a.id} a={a} />
          ))}
        {profile.actions
          .filter((a) => group === 'all' || group === 'actions' || a.group === group)
          .map((a) => (
            <article
              className="attribute"
              key={a.id}
              onMouseEnter={() => select({ id: a.id, operation: 'exec' })}
            >
              <div className="row">
                <strong>{a.name}</strong>
                <span className={'pill ' + runtime.items[a.id]!.txStatus}>
                  {statuses[runtime.items[a.id]!.txStatus]}
                </span>
                <span className="spacer" />
                <TxButton id={a.id} op="exec" />
              </div>
              <div className="id font-mono">
                {a.id}
                {a.legacyId !== a.id && <span className="opacity-60"> · {a.legacyId}</span>}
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
    <footer className="preview bg-panel">
      <strong className="row text-amber">
        <Braces />
        TX 预览
      </strong>
      <span className="pill font-mono">
        {activeDialect} · {activeDialect === 'HEX' ? 'BINARY' : profile.encoding.toUpperCase()}
      </span>
      {preview ? (
        <>
          <code className="text-ink">
            {JSON.stringify(preview.redactedPreviewText).slice(1, -1).replaceAll('\\"', '"')}
          </code>
          <span className="text-muted sf-num">{preview.byteLength} B</span>
          <code className="text-muted">HEX　{masked ? '敏感字段已隐藏' : preview.hexPreview}</code>
        </>
      ) : (
        <span className="text-amber grow">{invalid}</span>
      )}
      <span className="font-mono text-muted">
        {'quick' in selection ? quickEol(selection, eol) : preview?.dialect === 'hex' ? 'NONE' : eol}
      </span>
    </footer>
  );
}
