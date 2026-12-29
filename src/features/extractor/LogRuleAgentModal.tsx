import { useState } from 'react';
import {
  agentOwner,
  freezeSamples,
  requireOwner,
  type SampleSnapshot,
} from '../../core/extractor/SampleSnapshot';
import { analyzeLogs, verifyCandidate, type Candidate } from '../../core/extractor/LogRuleAgent';
import { summary } from '../../core/extractor/CustomExtractorEngine';
import { activeShare } from '../../core/tailcat/TailcatShareHost';
import { applyMeasurements, useBench } from '../../stores/workbench';
import { AgentSettings } from './AgentSettings';
import { Alert } from '../../components/ui/alert';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { Dialog, DialogBody } from '../../components/ui/dialog';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { NativeSelect } from '../../components/ui/native-select';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';
import {
  Table,
  TableViewport,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import type { Frame } from '../../core/protocol/demux/BoundedStreamDemuxer';

export function AgentButton({ filter, hex }: { filter?: (frame: Frame) => boolean; hex?: boolean }) {
  const [snapshot, set] = useState<SampleSnapshot>();
  return (
    <>
      <Button
        variant="accent"
        size="xs"
        onClick={() => set(freezeSamples(agentOwner(useBench.getState()), { limit: 200, filter, hex }))}
      >
        {filter ? '✨ 智能提取测点' : '✨ 智能日志生成测点'}
      </Button>
      {snapshot && <LogRuleAgentModal initial={snapshot} close={() => set(undefined)} />}
    </>
  );
}
export function LogRuleAgentModal({ initial, close }: { initial: SampleSnapshot; close: () => void }) {
  const [snapshot, setSnapshot] = useState(initial);
  const [pending, setPending] = useState(false);
  const [analysis, set] = useState(() => analyzeLogs(initial));
  const [paste, setPaste] = useState(''),
    [hint, setHint] = useState(''),
    [error, fail] = useState('');
  const [hex, setHex] = useState(initial.format === 'hex'),
    [limit, setLimit] = useState(200);
  const [sync, bind] = useState(false),
    [ai, enable] = useState(false);
  const [mode, setMode] = useState<'append' | 'replace'>('append');
  const { owner } = snapshot,
    used = owner.runtime.extractor.points.size;
  const selected = analysis.candidates.filter((c) => c.checked),
    count = selected.length + (mode === 'append' ? used : 0);
  function analyze(recent = false) {
    try {
      requireOwner(owner, useBench.getState());
      const next =
        recent || paste.trim()
          ? freezeSamples(owner, { hex, paste: recent ? undefined : paste, limit: recent ? limit : 500 })
          : snapshot;
      set(analyzeLogs(next, hint));
      setSnapshot({ ...next });
      setPending(false);
      setHex(next.format === 'hex');
      fail('');
      if (recent) setPaste('');
    } catch (e) {
      fail(String(e));
    }
  }
  function patch(index: number, change: Partial<Candidate>) {
    set({
      ...analysis,
      candidates: analysis.candidates.map((c, i) => (i === index ? { ...c, ...change } : c)),
    });
  }
  function apply() {
    try {
      requireOwner(owner, useBench.getState());
      const ids = new Set(owner.runtime.extractor.points.keys());
      const rules = selected.map((c) => {
        const { rule, stats } = verifyCandidate(c, snapshot);
        if (!stats.accepted) throw Error('样本验证失败');
        let n = 1;
        while (
          ids.has('measure' + n) ||
          owner.runtime.items['measure' + n] ||
          owner.runtime.bindings.some((b) => b.id === 'measure' + n)
        )
          n++;
        const id = 'measure' + n;
        ids.add(id);
        return { ...rule, id };
      });
      applyMeasurements(
        rules,
        mode,
        sync
          ? rules.map(({ id, name, unit }, i) => ({
              id,
              name,
              unit,
              ruleId: id,
              group: 'channel',
              type: selected[i]!.stats.numericHits ? 'number' : 'string',
            }))
          : [],
      );
      close();
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <Dialog title="智能日志生成测点" size="wide" onClose={close}>
      <DialogBody className="space-y-3">
        <div className="row flex-wrap">
          <Badge tone="success">本地离线分析</Badge>
          <span>
            S{owner.sessionIndex + 1} · {owner.source} · 已冻结 {snapshot.frames.length} 帧{' '}
            {snapshot.format.toUpperCase()} {snapshot.truncated ? '（已截断）' : ''}
          </span>
          <span className="spacer" />
          <NativeSelect
            width="auto"
            aria-label="最近帧数"
            value={limit}
            onChange={(e) => setLimit(+e.target.value)}
          >
            {[50, 200, 500].map((n) => (
              <option key={n} value={n}>
                {n} 帧
              </option>
            ))}
          </NativeSelect>
          <Button onClick={() => analyze(true)}>重新采集全部 RX</Button>
        </div>
        <Textarea
          aria-label="粘贴样本"
          rows={3}
          maxLength={524288}
          placeholder="粘贴文本或 HEX，每行一帧。留空使用冻结日志。"
          value={paste}
          onChange={(e) => {
            setPaste(e.target.value);
            setPending(true);
          }}
        />
        <div className="row">
          <CheckboxField>
            <Checkbox checked={hex} onChange={(e) => setHex(e.target.checked)} />
            HEX
          </CheckboxField>
          <Input
            aria-label="解析提示"
            maxLength={512}
            placeholder="例如 只提取电压，电压低于 3.2 报警，画波形"
            value={hint}
            onChange={(e) => setHint(e.target.value)}
          />
          <Button variant="default" onClick={() => analyze()}>
            本地分析
          </Button>
        </div>
        {pending && <Alert variant="info">样本已变更，请点击「本地分析」重新冻结并验证。</Alert>}
        {analysis.unknown.length > 0 && (
          <Alert variant="warning">未理解或未匹配的提示 · {analysis.unknown.join('、')}</Alert>
        )}
        {analysis.rejected > 0 && <p>已排除 {analysis.rejected} 个未通过回放验证的候选</p>}
        {analysis.candidates.length ? (
          <TableViewport className="m9-results">
            <Table>
              <TableHeader>
                <TableRow>
                  {['选择', '测点名称 / 规则', '单位', '精度', '下限', '上限', '波形', '样本回放'].map(
                    (t) => (
                      <TableHead key={t}>{t}</TableHead>
                    ),
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {analysis.candidates.map(({ rule, stats, checked, warning }, i) => {
                  const fmt = (n: string | number) =>
                    typeof n === 'number' ? n.toFixed(Math.max(0, Math.min(6, rule.precision ?? 2))) : n;
                  const examples = stats.examples.map(fmt).join(' → ');
                  return (
                    <TableRow key={i}>
                      <TableCell>
                        <Checkbox
                          aria-label={'选择 ' + rule.name}
                          checked={checked}
                          onChange={(e) => patch(i, { checked: e.target.checked })}
                        />
                      </TableCell>
                      {(['name', 'unit', 'precision', 'lowAlarm', 'highAlarm'] as const).map((k, j) => (
                        <TableCell key={k}>
                          <Input
                            className={j ? 'w-16' : 'w-40'}
                            density="xs"
                            type={j < 2 ? 'text' : 'number'}
                            step={j === 2 ? 1 : 'any'}
                            aria-label={['测点名称', '单位', '精度', '下限', '上限'][j]}
                            value={rule[k] ?? (j === 2 ? 2 : '')}
                            onChange={(e) =>
                              patch(i, {
                                rule: {
                                  ...rule,
                                  [k]:
                                    j < 2
                                      ? e.target.value
                                      : e.target.value === ''
                                        ? undefined
                                        : +e.target.value,
                                },
                              })
                            }
                          />
                          {!j && (
                            <div>
                              <Badge title={summary(rule)}>
                                <span className="truncate max-w-40">{summary(rule)}</span>
                              </Badge>
                              {warning && <p className="text-warning">{warning}</p>}
                            </div>
                          )}
                        </TableCell>
                      ))}
                      <TableCell>
                        <Checkbox
                          aria-label={'波形 ' + rule.name}
                          checked={!!rule.plotInScope}
                          onChange={(e) => patch(i, { rule: { ...rule, plotInScope: e.target.checked } })}
                        />
                      </TableCell>
                      <TableCell>
                        命中 {stats.matchedFrames}/{stats.totalFrames} 帧 · 数值有效{' '}
                        {Math.round((100 * stats.numericHits) / stats.matchedFrames)}%<br />
                        <span className="font-mono">
                          {rule.scale === 0.001
                            ? stats.examples.map((n) => Number(n) * 1000).join(' → ') + ' mV ⇒ '
                            : ''}
                          {examples.slice(0, 90)} {rule.unit}
                        </span>
                        <div className="text-muted-foreground">
                          目标 {stats.eligibleFrames} 帧 · 误匹配 {stats.falseMatches}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableViewport>
        ) : (
          <p className="text-muted-foreground">暂无可验证测点，请采集更多 RX 或粘贴样本。</p>
        )}
        <div className="row flex-wrap">
          <ToggleGroup aria-label="应用方式">
            {(['append', 'replace'] as const).map((m) => (
              <ToggleGroupItem key={m} active={mode === m} onClick={() => setMode(m)}>
                {m === 'append' ? '追加保留现有测点' : '替换现有测点'}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Badge tone={count > 32 ? 'danger' : 'info'}>
            当前已用 {used}/32 · 应用后 {count}/32
          </Badge>
        </div>
        {mode === 'replace' && <Alert variant="warning">替换会清除原测点、波形和相关仅上报绑定。</Alert>}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <CheckboxField>
            <Checkbox checked={sync} onChange={(e) => bind(e.target.checked)} />
            同步在「参数与指令表」生成仅上报观测项
          </CheckboxField>
          {snapshot.format === 'text' && (
            <CheckboxField>
              <Checkbox checked={ai} onChange={(e) => enable(e.target.checked)} />
              可选 AI 模型增强（需要发送脱敏样本）
            </CheckboxField>
          )}
        </div>
        {activeShare && <Alert variant="warning">正在共享，新增测点可能对远程观众可见。</Alert>}
        {ai && !pending && snapshot.format === 'text' && (
          <AgentSettings
            snapshot={snapshot}
            hint={hint}
            accept={(rows) => set({ ...analysis, candidates: rows })}
          />
        )}
        {error && <Alert>{error}</Alert>}
        <div className="row justify-end">
          <Button onClick={close}>取消</Button>
          <Button variant="default" disabled={pending || !selected.length || count > 32} onClick={apply}>
            应用 {selected.length} 个测点
          </Button>
        </div>
      </DialogBody>
    </Dialog>
  );
}
