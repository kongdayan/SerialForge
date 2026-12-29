import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Copy, Download, X } from 'lucide-react';
import { configure, update, useBench } from '../../stores/workbench';
import { BoundedStreamDemuxer } from '../../core/protocol/demux/BoundedStreamDemuxer';
import { TypedRxMatcher } from '../../core/protocol/matcher/TypedRxMatcher';
import { encodeText } from '../../core/protocol/encoding/textCodec';
import { ProtocolTemplateEngine } from '../../core/protocol/template/ProtocolTemplateEngine';
import type { OpenThingProfile, Operation } from '../../profiles/schema/openThingSchema';
import { download } from '../files';
import {
  type Item,
  exampleRx,
  operations,
  protocolHeader,
  protocolMarkdown,
  sampleValue,
  txSource,
} from './firmware';

const engine = new ProtocolTemplateEngine();
function changeItem(profile: OpenThingProfile, item: Item) {
  return 'access' in item
    ? { ...profile, attributes: profile.attributes.map((a) => (a.id === item.id ? item : a)) }
    : { ...profile, actions: profile.actions.map((a) => (a.id === item.id ? item : a)) };
}
function close() {
  update({ playground: false, binding: undefined });
}
function Modal({
  title,
  children,
  compact = false,
}: {
  title: string;
  children: ReactNode;
  compact?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (el.showModal) el.showModal();
    else el.open = true;
    return () => el.close?.();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close} className={'lab ' + (compact ? 'compact' : '')}>
      <h2>
        {title}
        <span className="spacer" />
        <button aria-label="关闭" onClick={close}>
          <X />
        </button>
      </h2>
      {children}
    </dialog>
  );
}
export function BindAttributeModal() {
  const { binding, profile } = useBench();
  const [id, setId] = useState(binding?.id ?? '');
  const [template, setTemplate] = useState(binding?.template ?? '');
  if (!binding) return null;
  const item = profile.attributes.find((a) => a.id === id) ?? profile.attributes[0];
  let error = '';
  try {
    if (
      !new TypedRxMatcher(
        template,
        item ? { key: item.key, id: item.id, legacyId: item.legacyId } : {},
      ).match(binding.line)
    )
      error = '模板与原文不匹配';
  } catch (e) {
    error = String(e);
  }
  return (
    <Modal title="绑定属性" compact>
      <section className="space-y-3 p-4">
        <pre>{binding.line}</pre>
        <label>
          目标属性
          <select value={item?.id} onChange={(e) => setId(e.target.value)}>
            {profile.attributes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id} · {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          RX 响应模板
          <textarea
            rows={3}
            maxLength={4096}
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
          />
        </label>
        <div className="row justify-between">
          <span className="text-vermilion">{error}</span>
          <button
            className="primary"
            disabled={!!error || !item}
            onClick={() => {
              if (item)
                configure({
                  profile: changeItem(profile, { ...item, rx: { ...item.rx, response: template } }),
                });
              close();
            }}
          >
            保存绑定
          </button>
        </div>
      </section>
    </Modal>
  );
}

export function simulateRx(profile: OpenThingProfile, item: Item, text: string, seq?: number) {
  const demux = new BoundedStreamDemuxer({ ...profile, enabledDemuxers: ['line-matcher', 'ndjson'] });
  demux.pendingId = item.id;
  const captures: unknown[] = [];
  let ack = false,
    hasValue = false;
  const completion = item.transaction.completion;
  for (const f of demux.push(encodeText(text + '\n', profile.encoding))) {
    if ((f.id && f.id !== item.id) || f.seq !== seq) continue;
    if (f.captures || f.value !== undefined) captures.push(f.captures ?? f.value);
    if (f.unsolicited) continue;
    if (f.ack === false) return { status: 'Error', captures };
    if (f.value !== undefined) hasValue = true;
    if (f.ack) ack = true;
    if ((ack || completion === 'value-only') && (hasValue || completion === 'ack-only'))
      return { status: hasValue ? 'Verified' : 'Ack', captures };
  }
  return { status: 'Unmatched', captures };
}
const names = { response: '响应', success: '确认', error: '错误', unsolicited: '主动上报' };
function LabEditor({ item, op, tab }: { item: Item; op: Operation; tab: string }) {
  const { profile, templates } = useBench();
  const [tx, setTx] = useState(txSource(profile, item, op));
  const [rx, setRx] = useState(item.rx ?? {});
  const [reply, setReply] = useState(() => exampleRx(profile, item));
  const [draft, setDraft] = useState(() => {
    const v = sampleValue(item);
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
  const [completion, setCompletion] = useState(item.transaction.completion);
  const shared = templates[profile.dialect][op];
  const overrides = { ...item.tx, [op]: tx === shared ? undefined : tx };
  const edited = { ...item, tx: overrides, rx, transaction: { ...item.transaction, completion } };
  const next = changeItem(profile, edited);
  let error = '',
    packet,
    simulation;
  try {
    const value =
      op === 'set' && 'type' in item
        ? item.type === 'composite'
          ? JSON.parse(draft)
          : item.type === 'number' && draft.length
            ? Number(draft)
            : draft
        : undefined;
    packet = engine.compile({
      item: edited,
      operation: op,
      value,
      encoding: profile.encoding,
      eol: profile.eol,
      dialect: profile.dialect,
      templates: templates[profile.dialect],
      seq: 1,
    });
    simulation = simulateRx(next, edited, reply, packet.seq);
  } catch (e) {
    error = e instanceof SyntaxError ? '请输入有效的 JSON 草稿' : String(e);
  }
  if (tab !== '收发测试') return <ExportTab key={tab} file={tab} profile={next} />;
  return (
    <>
      <div className="lab-grid">
        <section>
          <h3 className="text-amber">
            TX · {profile.dialect.toUpperCase()} / {profile.encoding}{' '}
            {profile.dialect === 'hex' ? '' : profile.eol}
          </h3>
          <label>
            发送模板
            <textarea maxLength={4096} rows={3} value={tx} onChange={(e) => setTx(e.target.value)} />
          </label>
          <button onClick={() => setTx(shared)}>使用方言模板</button>
          {op === 'set' && (
            <label>
              测试草稿{'fields' in item && item.fields ? ' (JSON)' : ''}
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                type={'fields' in item && item.fields?.some((f) => f.secret) ? 'password' : 'text'}
              />
            </label>
          )}
          {packet && (
            <>
              <div className="row justify-between">
                冻结预览 <b className="text-amber">{packet.byteLength} B</b>
              </div>
              <pre>{JSON.stringify(packet.redactedPreviewText)}</pre>
              <pre className="text-amber">
                HEX　
                {packet.previewText === packet.redactedPreviewText ? packet.hexPreview : '敏感字段已隐藏'}
              </pre>
            </>
          )}
          <small className="text-muted">测试使用 seq = 1。所有操作仅在本地模拟。</small>
        </section>
        <section>
          <h3 className="text-cyan">RX · 匹配与事务</h3>
          {(['response', 'success', 'error', 'unsolicited'] as const).map((name) => (
            <label className="row" key={name}>
              <span>{names[name]}</span>
              <input
                placeholder={
                  name === 'success' ? 'OK' : name === 'error' ? 'ERROR:{{rest:reason}}' : '使用内置解析'
                }
                maxLength={4096}
                value={rx[name] ?? ''}
                onChange={(e) => setRx({ ...rx, [name]: e.target.value || undefined })}
              />
            </label>
          ))}
          <label className="row">
            <span>完成条件</span>
            <select value={completion} onChange={(e) => setCompletion(e.target.value as typeof completion)}>
              {['value-and-ack', 'ack-only', 'value-only'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            模拟 RX 回包
            <textarea rows={3} maxLength={65536} value={reply} onChange={(e) => setReply(e.target.value)} />
          </label>
          {simulation && (
            <pre
              role="status"
              className={
                simulation.status === 'Error'
                  ? 'text-vermilion'
                  : simulation.status === 'Unmatched'
                    ? 'text-amber'
                    : 'text-emerald'
              }
            >
              {simulation.status}　{JSON.stringify(simulation.captures)}
            </pre>
          )}
        </section>
      </div>
      <div className="row p-4 border-t border-bezel">
        <span className="text-vermilion">{error}</span>
        <span className="spacer" />
        <button
          className="primary"
          disabled={!!error}
          onClick={() => {
            configure({ profile: next });
            close();
          }}
        >
          保存模板
        </button>
      </div>
    </>
  );
}

function ExportTab({ file, profile }: { file: string; profile: OpenThingProfile }) {
  const [feedback, setFeedback] = useState('');
  let text = '';
  try {
    text = file.endsWith('.h') ? protocolHeader(profile) : protocolMarkdown(profile);
  } catch (e) {
    return <p className="p-4 text-vermilion">{String(e)}</p>;
  }
  return (
    <section className="p-4 space-y-3">
      <div className="row">
        当前配置 · {profile.dialect.toUpperCase()}
        <span className="spacer" />
        {feedback}
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setFeedback('已复制');
            } catch {
              setFeedback('无法访问剪贴板，请下载文件');
            }
          }}
        >
          <Copy />
          复制
        </button>
        <button className="accent" onClick={() => download(file, text)}>
          <Download />
          下载
        </button>
      </div>
      <pre className="lab-export">{text}</pre>
    </section>
  );
}
export function ProtocolPlaygroundModal() {
  const { profile, selection } = useBench();
  const options = [...profile.attributes, ...profile.actions].flatMap((item) =>
    operations(item).map((op) => ({ item, op, key: item.id + '/' + op })),
  );
  const [key, setKey] = useState('id' in selection ? selection.id + '/' + selection.operation : '');
  const selected = options.find((o) => o.key === key) ?? options[0];
  const [tab, setTab] = useState('收发测试');
  return (
    <Modal title="协议实验室">
      <div className="lab-tabs row p-3">
        {['收发测试', 'PROTOCOL.md', 'serialforge_protocol.h'].map((name) => (
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
        <span className="spacer" />
        {tab === '收发测试' && (
          <select aria-label="测试指令" value={selected?.key} onChange={(e) => setKey(e.target.value)}>
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.op.toUpperCase()} · {o.item.id} · {o.item.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {selected ? (
        <LabEditor key={selected.key} item={selected.item} op={selected.op} tab={tab} />
      ) : (
        <p>当前配置没有指令</p>
      )}
    </Modal>
  );
}
