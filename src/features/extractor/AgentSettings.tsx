import { useEffect, useState, useMemo } from 'react';
import { OpenAICompatibleClient, loadTabKey, saveTabKey } from '../../core/agent/OpenAICompatibleClient';
import { agentPreview } from '../../core/agent/AgentRedactor';
import type { Candidate } from '../../core/extractor/LogRuleAgent';
import { requireOwner, type SampleSnapshot } from '../../core/extractor/SampleSnapshot';
import { useBench } from '../../stores/workbench';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { Field } from '../../components/ui/field';
import { CodeBlock } from '../../components/ui/code-block';
import { Alert } from '../../components/ui/alert';

export function AgentSettings({
  snapshot,
  hint,
  accept,
}: {
  snapshot: SampleSnapshot;
  hint: string;
  accept: (rows: Candidate[]) => void;
}) {
  const preview = useMemo(() => agentPreview(snapshot, hint), [snapshot, hint]);
  const [client] = useState(() => new OpenAICompatibleClient());
  const [config, set] = useState(loadTabKey);
  const [remember, keep] = useState(!!config.key),
    [model, setModel] = useState(''),
    [busy, setBusy] = useState(false),
    [error, fail] = useState('');
  useEffect(() => () => client.cancel(), [client, snapshot, hint]);
  function change(next: typeof config, persist = remember) {
    set(next);
    keep(persist);
    try {
      saveTabKey(next.baseUrl, next.key, persist);
    } catch {
      fail('标签页存储不可用');
    }
  }
  async function send() {
    try {
      requireOwner(snapshot.owner, useBench.getState());
      setBusy(true);
      fail('');
      const rows = await client.enhance(snapshot, hint, { ...config, model });
      requireOwner(snapshot.owner, useBench.getState());
      accept(rows);
    } catch (e) {
      fail('增强失败或取消，请检查模型格式、跨域权限或网络。' + String(e).slice(0, 160));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <Alert variant="warning">
        仅向可信服务发送。浏览器密钥和自动脱敏均有风险，请核对下方内容。离线文件可能受跨域限制。
      </Alert>
      <div className="m9-grid">
        <Field>
          Base URL
          <Input
            disabled={busy}
            value={config.baseUrl}
            onChange={(e) => change({ baseUrl: e.target.value, key: '' }, false)}
          />
        </Field>
        <Field>
          模型
          <Input disabled={busy} value={model} onChange={(e) => setModel(e.target.value)} />
        </Field>
        <Field>
          API Key（可选）
          <Input
            disabled={busy}
            autoComplete="off"
            type="password"
            value={config.key}
            onChange={(e) => change({ ...config, key: e.target.value })}
          />
        </Field>
      </div>
      <CheckboxField>
        <Checkbox checked={remember} onChange={(e) => change(config, e.target.checked)} />
        仅在当前标签页记住密钥
      </CheckboxField>
      <strong>即将发送的脱敏样本预览</strong>
      <CodeBlock className="m9-preview">{preview}</CodeBlock>
      {error && <Alert>{error}</Alert>}
      {busy ? (
        <Button onClick={() => client.cancel()}>取消请求</Button>
      ) : (
        <Button disabled={!model.trim() || !snapshot.frames.length} onClick={send}>
          调用 AI 模型增强解析
        </Button>
      )}
    </div>
  );
}
