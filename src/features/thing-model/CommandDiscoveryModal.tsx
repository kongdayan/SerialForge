import { useMemo, useState } from 'react';
import {
  agentOwner,
  freezeSamples,
  requireOwner,
  type AgentOwner,
} from '../../core/extractor/SampleSnapshot';
import type { Candidate } from '../../core/extractor/LogRuleAgent';
import { inferCommands, mergeCommands, type CommandCandidate } from '../../core/discovery/CommandInference';
import { bluetoothAtLibrary } from '../../core/at/bluetoothAtLibrary';
import { atProfileCandidates } from '../../core/at/AtProfileConverter';
import { applyMeasurements, patchProfileItems, useBench } from '../../stores/workbench';
import { Dialog, DialogBody } from '../../components/ui/dialog';
import { NativeSelect } from '../../components/ui/native-select';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { Alert } from '../../components/ui/alert';
import { CodeBlock } from '../../components/ui/code-block';
import { activeShare } from '../../core/tailcat/TailcatShareHost';

type Results = { commands: CommandCandidate[]; passive?: Candidate[]; owner: AgentOwner; close: () => void };
export function DiscoveryResults({ commands, passive = [], owner, close }: Results) {
  const [picked, set] = useState(() => commands.map((c) => c.checked).concat(passive.map(() => false)));
  const [error, fail] = useState('');
  const tick = (i: number) => (
    <Checkbox
      checked={picked[i]}
      onChange={(e) => set(picked.map((p, j) => (i === j ? e.target.checked : p)))}
    />
  );
  function apply() {
    try {
      const state = useBench.getState();
      requireOwner(owner, state);
      const items = mergeCommands(
        state.profile,
        commands.filter((_, i) => picked[i]),
      );
      const selected = passive.filter((_, i) => picked[i + commands.length]);
      const rules = selected.map((c) => ({
        ...c.rule,
        id: 'rx.' + owner.extractorRevision + '.' + c.rule.id,
      }));
      if (rules.length)
        applyMeasurements(
          rules,
          'append',
          rules.map(({ id, name, unit }, i) => ({
            id,
            ruleId: id,
            name,
            unit,
            group: 'channel',
            type: selected[i]!.stats.numericHits ? 'number' : 'string',
          })),
          items,
        );
      else patchProfileItems(items);
      close();
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <>
      {picked.length === 0 && (
        <p className="text-muted-foreground">没有足够的指令证据，试试手动新增或导入配置。</p>
      )}
      <div className="m9-discovery-list space-y-2">
        {commands.map(({ item, operation, confidence, evidence, warning }, i) => (
          <div className="space-y-1" key={i}>
            <CheckboxField>
              {tick(i)}
              {item.name} · {item.key}{' '}
              <Badge>{operation === 'get' ? '查询' : operation === 'set' ? '写入' : '动作'}</Badge>
              <Badge>置信度 {confidence}</Badge>
              {warning && <Badge tone="warning">{warning}</Badge>}
            </CheckboxField>
            <CodeBlock>
              {evidence}
              {operation === 'set' ? '\n模板 ' + item.tx?.set : ''}
            </CodeBlock>
          </div>
        ))}
        {activeShare && passive.length > 0 && <Alert variant="warning">共享中的测点可能对观众可见。</Alert>}
        {passive.map(({ rule, stats, warning }, i) => (
          <CheckboxField key={rule.id}>
            {tick(i + commands.length)}
            {rule.name}
            <Badge>仅上报</Badge>
            <Badge>置信度 {warning ? '低' : '中'}</Badge> 命中 {stats.matchedFrames} 帧 ·{' '}
            {stats.examples.join(' → ')} {rule.unit}
          </CheckboxField>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="row justify-end">
        <Button onClick={close}>取消</Button>
        <Button variant="default" disabled={!picked.some(Boolean)} onClick={apply}>
          导入所选项（不发送）
        </Button>
      </div>
    </>
  );
}
export function CommandDiscoveryModal({ library, close }: { library: boolean; close: () => void }) {
  const [owner] = useState(() => agentOwner(useBench.getState()));
  const [snapshot] = useState(() => freezeSamples(owner, { tx: true }));
  const [logs] = useState(() => (library ? undefined : inferCommands(snapshot)));
  const [module, pick] = useState(bluetoothAtLibrary[0]!);
  const entries = useMemo(() => (library ? atProfileCandidates(module) : []), [library, module]);
  return (
    <Dialog title={library ? '从 AT 模组库导入' : '从收发日志推导'} onClose={close}>
      <DialogBody className="space-y-3">
        {library ? (
          <>
            <NativeSelect
              aria-label="选择 AT 模组"
              value={module.id}
              onChange={(e) => pick(bluetoothAtLibrary.find((m) => m.id === e.target.value)!)}
            >
              {bluetoothAtLibrary.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </NativeSelect>
            <Alert variant="warning">
              {module.atEntryNote}{' '}
              仅预选普通查询。配对密码指令已排除，请核对固件版本。写入示例不会填入设备草稿。
            </Alert>
            <DiscoveryResults key={module.id} owner={owner} commands={entries} close={close} />
          </>
        ) : (
          <>
            <p>
              已冻结当前连接 {snapshot.frames.length} 帧 TX + RX {snapshot.truncated ? '（已截断）' : ''}
              。相邻响应仅作为证据，请核对设备手册。
            </p>
            <DiscoveryResults owner={owner} {...logs!} close={close} />
          </>
        )}
      </DialogBody>
    </Dialog>
  );
}
