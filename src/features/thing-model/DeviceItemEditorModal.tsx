import { useState } from 'react';
import { applyMeasurements, patchProfileItems, useBench } from '../../stores/workbench';
import { agentOwner, requireOwner } from '../../core/extractor/SampleSnapshot';
import { TypedRxMatcher } from '../../core/protocol/matcher/TypedRxMatcher';
import { defaults } from '../../core/protocol/template/ProtocolTemplateEngine';
import { EOL } from '../../core/protocol/eol';
import type { Item } from '../../profiles/profileValidation';
import type { PassiveBinding } from '../../profiles/hardwareProfileStore';
import type { Action, Attribute } from '../../profiles/schema/openThingSchema';
import { Dialog, DialogBody } from '../../components/ui/dialog';
import { NativeSelect } from '../../components/ui/native-select';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Field } from '../../components/ui/field';
import { Alert } from '../../components/ui/alert';
import { CodeBlock } from '../../components/ui/code-block';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';

type Target = Item | PassiveBinding;
type Binding = { line: string; template: string };
export function inferBinding({ template, line }: Binding) {
  const key = /([A-Za-z][\w.-]*)\s*[=:]\s*$/.exec(template.split('{{')[0]!)?.[1] ?? 'value';
  const unit = /\:value\}\}\s*([°℃%a-zA-Z]+)/.exec(template)?.[1] ?? '';
  let value;
  try {
    value = new TypedRxMatcher(template).match(line)?.value;
  } catch {
    /* Show validation on save. */
  }
  return {
    id: key.toLowerCase(),
    name: key,
    key,
    unit,
    type: typeof value === 'number' ? 'number' : 'string',
  } as const;
}
export function DeviceItemEditorModal({
  target,
  close,
  binding,
}: {
  target?: Target;
  close: () => void;
  binding?: Binding;
}) {
  const { profile, runtime } = useBench();
  const [owner] = useState(() => agentOwner(useBench.getState()));
  const old = target && 'transaction' in target ? target : undefined;
  const passive = target && 'ruleId' in target ? target : undefined;
  const attr = old && 'access' in old ? (old as Attribute) : undefined;
  const meta = binding ? inferBinding(binding) : undefined;
  const [kind, choose] = useState(passive || binding ? 'passive' : old && !attr ? 'exec' : 'attribute');
  const [form, set] = useState({
    id: target?.id ?? meta?.id ?? '',
    name: target?.name ?? meta?.name ?? '',
    key: old?.key ?? meta?.key ?? '',
    unit: attr?.unit ?? passive?.unit ?? meta?.unit ?? '',
    type: attr?.type ?? passive?.type ?? meta?.type ?? 'number',
    ruleId: passive?.ruleId ?? runtime.extractor.rules()[0]?.id ?? '',
    get: attr?.access.includes('get')
      ? (attr.tx?.get ?? profile.templates?.[profile.dialect]?.get ?? defaults[profile.dialect].get)
      : '',
    set: attr?.access.includes('set')
      ? (attr.tx?.set ?? profile.templates?.[profile.dialect]?.set ?? defaults[profile.dialect].set)
      : '',
    exec: old
      ? (old.tx?.exec ?? profile.templates?.[profile.dialect]?.exec ?? defaults[profile.dialect].exec)
      : '',
    response: binding?.template ?? old?.rx?.response ?? '',
    success: old?.rx?.success ?? '',
    timeout: String(old?.transaction.timeoutMs ?? 1000),
    retry: String(old?.transaction.retry ?? 0),
    completion: old?.operations?.get?.completion ?? old?.transaction.completion ?? 'value-only',
    eol: old?.operations?.get?.eol ?? old?.operations?.exec?.eol ?? profile.eol,
    setEol: old?.operations?.set?.eol ?? profile.eol,
    setCompletion:
      old?.operations?.set?.completion ??
      (attr?.access.includes('set') ? attr.transaction.completion : 'ack-only'),
    existing: profile.attributes[0]?.id ?? '',
  });
  const [error, fail] = useState(''),
    [confirm, ask] = useState(false);
  const field = (k: keyof typeof form, label: string, options?: string[]) => {
    const props = {
      value: form[k],
      onChange: (e: { target: { value: string } }) => set({ ...form, [k]: e.target.value }),
    };
    return (
      <Field>
        <span>{label}</span>
        {options ? (
          <NativeSelect {...props}>
            {options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </NativeSelect>
        ) : (
          <Input {...props} />
        )}
      </Field>
    );
  };
  function save(remove = false) {
    try {
      requireOwner(owner, useBench.getState());
      const attributes = profile.attributes.filter((a) => a !== target),
        actions = profile.actions.filter((a) => a !== target),
        bindings = runtime.bindings.filter((b) => b !== target);
      const { id, name, unit, ruleId, response, success, type, eol } = form;
      if (!remove) {
        if (binding && !new TypedRxMatcher(response).match(binding.line)) throw Error('模板与原文不匹配');
        if (kind === 'existing') {
          const item = attributes.find((a) => a.id === form.existing)!;
          attributes[attributes.indexOf(item)] = {
            ...item,
            rx: {
              ...item.rx,
              response,
              unsolicited: item.rx?.unsolicited === response ? undefined : item.rx?.unsolicited,
            },
          };
        } else if (kind === 'passive') {
          const linked = binding ? 'bound.' + id : ruleId;
          if (!binding && !runtime.extractor.points.has(linked)) throw Error('请先创建或选择测点');
          const b: PassiveBinding = {
            id,
            ruleId: linked,
            name,
            unit,
            type: type === 'number' ? 'number' : 'string',
            group: 'channel',
          };
          if (binding) {
            applyMeasurements(
              [
                {
                  id: linked,
                  name,
                  unit,
                  mode: 'pattern',
                  pattern: response,
                  preprocess: { stripAnsi: true },
                },
              ],
              'append',
              [b],
            );
            close();
            return;
          }
          bindings.push(b);
        } else {
          const exec = kind === 'exec',
            get = form.get.trim() ? form.get : undefined,
            write = form.set.trim() ? form.set : undefined;
          if (exec ? !form.exec.trim() : !get && !write) throw Error('请填写已确认的发送指令');
          const key = form.key || id;
          if (write && !write.includes('{{')) throw Error('SET 需要参数变量，固定指令请创建动作');
          const completion = exec ? 'ack-only' : get ? form.completion : form.setCompletion;
          const retry = Number(form.retry);
          if (retry && (exec || write)) throw Error('动作与写入禁止自动重试');
          const item: Action = {
            ...old,
            id,
            name,
            key,
            legacyId: old?.legacyId ?? key,
            group: target?.group ?? 'system',
            tx: exec ? { exec: form.exec } : { get, set: write },
            rx: {
              ...old?.rx,
              response: response || undefined,
              success: success || undefined,
              pendingOnly: old?.rx?.pendingOnly ?? true,
            },
            transaction: { completion, timeoutMs: Number(form.timeout), retry, idempotent: !!retry },
            operations: exec
              ? { exec: { eol, completion } }
              : {
                  get: get ? { eol, completion } : undefined,
                  set: write ? { eol: form.setEol, completion: form.setCompletion } : undefined,
                },
          };
          if (exec) actions.push(item);
          else
            attributes.push({
              ...attr,
              ...item,
              type,
              unit,
              access: get ? (write ? ['get', 'set'] : ['get']) : ['set'],
            });
        }
      }
      patchProfileItems({ attributes, actions }, bindings);
      close();
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <Dialog title={binding ? '绑定属性' : target ? '编辑设备项' : '手动新增'} onClose={close}>
      <DialogBody className="space-y-3">
        {binding && <CodeBlock>{binding.line}</CodeBlock>}
        <Field>
          能力
          <NativeSelect value={kind} onChange={(e) => choose(e.target.value)}>
            {(!old || attr) && (
              <option value="attribute">
                {binding ? '新建参数并绑定' : passive ? '升级为可查询 / 写入参数' : '参数'}
              </option>
            )}
            {!old && <option value="passive">{binding ? '新建仅上报字段并绑定' : '仅上报字段'}</option>}
            {!binding && !passive && !attr && <option value="exec">动作</option>}
            {binding && profile.attributes.length > 0 && <option value="existing">绑定已有参数</option>}
          </NativeSelect>
        </Field>
        <div className="m9-grid">
          {kind === 'existing' ? (
            field(
              'existing',
              '目标属性',
              profile.attributes.map((a) => a.id),
            )
          ) : (
            <>
              {field('name', '名称')}
              {field('id', '标识')}
              {kind !== 'passive' && field('key', '键名（默认同标识）')}
              {kind !== 'exec' && (
                <>
                  {field('type', '类型', attr?.type === 'composite' ? ['composite'] : ['number', 'string'])}
                  {field('unit', '单位')}
                </>
              )}
            </>
          )}
        </div>
        {kind === 'passive' && !binding && (
          <Field>
            关联测点
            <NativeSelect value={form.ruleId} onChange={(e) => set({ ...form, ruleId: e.target.value })}>
              {runtime.extractor.rules().map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.id}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        {kind === 'attribute' && (
          <div className="m9-grid">
            {field('get', 'GET（留空禁用）')}
            {field('set', 'SET（留空禁用，可用 {{value}}）')}
          </div>
        )}
        {kind === 'exec' && field('exec', '执行指令')}
        {(binding || kind === 'attribute') && field('response', 'RX 响应模板')}
        {(kind === 'attribute' || kind === 'exec') && (
          <div className="m9-grid">
            {field('success', 'ACK 模板（默认 OK）')}
            {kind === 'exec' && field('eol', '行尾', Object.keys(EOL))}
            {kind === 'attribute' && form.get && (
              <>
                {field('eol', '查询行尾', Object.keys(EOL))}
                {field('completion', '查询完成条件', ['value-only', 'value-and-ack', 'ack-only'])}
              </>
            )}
            {kind === 'attribute' && form.set && (
              <>
                {field('setEol', '写入行尾', Object.keys(EOL))}
                {field('setCompletion', '写入完成条件', ['ack-only', 'value-only', 'value-and-ack'])}
              </>
            )}
            {field('timeout', '超时 (ms)')}
            {field('retry', '重试（仅幂等查询）')}
          </div>
        )}
        {error && <Alert>{error}</Alert>}
        <div className="row">
          {target && (
            <>
              <CheckboxField>
                <Checkbox checked={confirm} onChange={(e) => ask(e.target.checked)} />
                确认删除
              </CheckboxField>
              <Button disabled={!confirm} onClick={() => save(true)}>
                删除
              </Button>
            </>
          )}
          <span className="spacer" />
          <Button onClick={close}>取消</Button>
          <Button variant="default" onClick={() => save()}>
            {binding ? '保存绑定' : '验证并保存'}
          </Button>
        </div>
      </DialogBody>
    </Dialog>
  );
}
