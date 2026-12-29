import { DeviceItemEditorModal } from '../thing-model/DeviceItemEditorModal';
import { Modal } from '../Modal';
import { useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { patchProfileItems, update, useBench } from '../../stores/workbench';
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
import { Button } from '../../components/ui/button';
import { CodeBlock } from '../../components/ui/code-block';
import { DialogBody } from '../../components/ui/dialog';
import { Field } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Textarea } from '../../components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';

const engine = new ProtocolTemplateEngine();

function changeItem(profile: OpenThingProfile, item: Item) {
  return 'access' in item
    ? { ...profile, attributes: profile.attributes.map((a) => (a.id === item.id ? item : a)) }
    : { ...profile, actions: profile.actions.map((a) => (a.id === item.id ? item : a)) };
}

function close() {
  update({ playground: false, binding: undefined });
}

export function BindAttributeModal() {
  const { binding, profile } = useBench();
  const [id, setId] = useState(binding?.id ?? '');
  const [failure, fail] = useState('');
  const [template, setTemplate] = useState(binding?.template ?? '');
  if (!binding) return null;
  if (!profile.attributes.some((a) => a.id === binding.id))
    return <DeviceItemEditorModal binding={binding} close={close} />;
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
    <Modal close={close} title="绑定属性" compact>
      <DialogBody className="space-y-3">
        <CodeBlock>{binding.line}</CodeBlock>
        <Field>
          <span>目标属性</span>
          <NativeSelect value={item?.id} onChange={(e) => setId(e.target.value)}>
            {profile.attributes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id} · {a.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <span>RX 响应模板</span>
          <Textarea
            rows={3}
            maxLength={4096}
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
          />
        </Field>
        <div className="row justify-between">
          <span className="text-destructive">{error || failure}</span>
          <Button
            variant="default"
            disabled={!!error || !item}
            onClick={() => {
              try {
                if (item)
                  patchProfileItems(
                    changeItem(profile, {
                      ...item,
                      rx: {
                        ...item.rx,
                        response: template,
                        unsolicited: item.rx?.unsolicited === template ? undefined : item.rx?.unsolicited,
                      },
                    }),
                  );
                close();
              } catch (e) {
                fail(String(e));
              }
            }}
          >
            保存绑定
          </Button>
        </div>
      </DialogBody>
    </Modal>
  );
}

export function simulateRx(
  profile: OpenThingProfile,
  item: Item,
  text: string,
  seq?: number,
  op: Operation = operations(item)[0]!,
) {
  const demux = new BoundedStreamDemuxer({ ...profile, enabledDemuxers: ['line-matcher', 'ndjson'] });
  demux.pendingId = item.id;
  demux.pendingOperation = op;
  const captures: unknown[] = [];
  let ack = false,
    hasValue = false;
  const completion = item.operations?.[op]?.completion ?? item.transaction.completion;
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
  const [failure, fail] = useState('');
  const [tx, setTx] = useState(txSource(profile, item, op));
  const [rx, setRx] = useState(item.rx ?? {});
  const [reply, setReply] = useState(() => exampleRx(profile, item, undefined, op));
  const [draft, setDraft] = useState(() => {
    const v = sampleValue(item);
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
  const [completion, setCompletion] = useState(
    item.operations?.[op]?.completion ?? item.transaction.completion,
  );
  const shared = templates[profile.dialect][op];
  const overrides = { ...item.tx, [op]: tx === shared ? undefined : tx };
  const edited = {
    ...item,
    tx: overrides,
    rx,
    ...(item.operations
      ? { operations: { ...item.operations, [op]: { ...item.operations[op], completion } } }
      : { transaction: { ...item.transaction, completion } }),
  };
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
    simulation = simulateRx(next, edited, reply, packet.seq, op);
  } catch (e) {
    error = e instanceof SyntaxError ? '请输入有效的 JSON 草稿' : String(e);
  }
  if (tab !== '收发测试') return <ExportTab key={tab} file={tab} profile={next} />;
  return (
    <>
      <div className="lab-grid">
        <section>
          <h3 className="text-warning">
            TX · {profile.dialect.toUpperCase()} / {profile.encoding}{' '}
            {profile.dialect === 'hex' ? '' : (packet?.eol ?? profile.eol)}
          </h3>
          <Field>
            <span>发送模板</span>
            <Textarea maxLength={4096} rows={3} value={tx} onChange={(e) => setTx(e.target.value)} />
          </Field>
          <div>
            <Button size="sm" onClick={() => setTx(shared)}>
              使用方言模板
            </Button>
          </div>
          {op === 'set' && (
            <Field>
              <span>测试草稿{'fields' in item && item.fields ? ' (JSON)' : ''}</span>
              <Input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                type={'fields' in item && item.fields?.some((f) => f.secret) ? 'password' : 'text'}
              />
            </Field>
          )}
          {packet && (
            <>
              <div className="row justify-between">
                <span>冻结预览</span>
                <b className="text-warning">{packet.byteLength} B</b>
              </div>
              <CodeBlock>{JSON.stringify(packet.redactedPreviewText)}</CodeBlock>
              <CodeBlock className="text-warning">
                HEX　
                {packet.previewText === packet.redactedPreviewText ? packet.hexPreview : '敏感字段已隐藏'}
              </CodeBlock>
            </>
          )}
          <small className="text-muted-foreground">测试使用 seq = 1。所有操作仅在本地模拟。</small>
        </section>
        <section>
          <h3 className="text-primary">RX · 匹配与事务</h3>
          {(['response', 'success', 'error', 'unsolicited'] as const).map((name) => (
            <Field layout="inline" key={name}>
              <span>{names[name]}</span>
              <Input
                placeholder={
                  name === 'success' ? 'OK' : name === 'error' ? 'ERROR:{{rest:reason}}' : '使用内置解析'
                }
                maxLength={4096}
                value={rx[name] ?? ''}
                onChange={(e) => setRx({ ...rx, [name]: e.target.value || undefined })}
              />
            </Field>
          ))}
          <Field layout="inline">
            <span>完成条件</span>
            <NativeSelect
              value={completion}
              onChange={(e) => setCompletion(e.target.value as typeof completion)}
            >
              {['value-and-ack', 'ack-only', 'value-only'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <span>模拟 RX 回包</span>
            <Textarea rows={3} maxLength={65536} value={reply} onChange={(e) => setReply(e.target.value)} />
          </Field>
          {simulation && (
            <CodeBlock
              role="status"
              className={
                simulation.status === 'Error'
                  ? 'text-destructive'
                  : simulation.status === 'Unmatched'
                    ? 'text-warning'
                    : 'text-success'
              }
            >
              {simulation.status}　{JSON.stringify(simulation.captures)}
            </CodeBlock>
          )}
        </section>
      </div>
      <div className="row p-4 border-t border-border">
        <span className="text-destructive">{error || failure}</span>
        <span className="spacer" />
        <Button
          variant="default"
          disabled={!!error}
          onClick={() => {
            try {
              patchProfileItems(next);
              close();
            } catch (e) {
              fail(String(e));
            }
          }}
        >
          保存模板
        </Button>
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
    return <p className="p-4 text-destructive">{String(e)}</p>;
  }
  return (
    <section className="p-4 space-y-3">
      <div className="row">
        <span>当前配置 · {profile.dialect.toUpperCase()}</span>
        <span className="spacer" />
        <span>{feedback}</span>
        <Button
          size="sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setFeedback('已复制');
            } catch {
              setFeedback('无法访问剪贴板，请下载文件');
            }
          }}
        >
          <Copy aria-hidden="true" />
          复制
        </Button>
        <Button variant="accent" size="sm" onClick={() => download(file, text)}>
          <Download aria-hidden="true" />
          下载
        </Button>
      </div>
      <CodeBlock className="lab-export">{text}</CodeBlock>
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
    <Modal close={close} title="协议测试与代码生成">
      <div className="lab-tabs row p-3">
        <ToggleGroup variant="segment" aria-label="实验室视图">
          {['收发测试', 'PROTOCOL.md', 'serialforge_protocol.h'].map((name) => (
            <ToggleGroupItem key={name} active={tab === name} onClick={() => setTab(name)}>
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="spacer" />
        {tab === '收发测试' && (
          <NativeSelect
            density="sm"
            width="auto"
            aria-label="测试指令"
            value={selected?.key}
            onChange={(e) => setKey(e.target.value)}
          >
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.op.toUpperCase()} · {o.item.id} · {o.item.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
      {selected ? (
        <LabEditor key={selected.key} item={selected.item} op={selected.op} tab={tab} />
      ) : (
        <p className="p-4 text-muted-foreground">当前配置没有指令</p>
      )}
    </Modal>
  );
}
