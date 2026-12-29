import { useState, useEffect, useRef } from 'react';
import { ProbeRunner, probePacket, probeCommands, type ProbePlan } from '../../core/discovery/ProbeRunner';
import { parseProbeResponses } from '../../core/discovery/CommandInference';
import { agentOwner, requireOwner } from '../../core/extractor/SampleSnapshot';
import { EOL, type Eol } from '../../core/protocol/eol';
import { useBench, useRefresh } from '../../stores/workbench';
import { Dialog, DialogBody } from '../../components/ui/dialog';
import { Field } from '../../components/ui/field';
import { NativeSelect } from '../../components/ui/native-select';
import { Button } from '../../components/ui/button';
import { Alert } from '../../components/ui/alert';
import { CodeBlock } from '../../components/ui/code-block';
import { DiscoveryResults } from './CommandDiscoveryModal';

export function ProbeConfirmationModal({ close }: { close: () => void }) {
  const { runtime, settings, source, index } = useBench();
  const [owner] = useState(() => agentOwner(useBench.getState()));
  const [plan, set] = useState<ProbePlan>({ command: 'AT', eol: runtime.profile.eol });
  const [lines, show] = useState<string[]>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useRefresh();
  useEffect(() => () => controller.current?.abort(), []);
  const packet = probePacket(plan);
  async function run() {
    try {
      requireOwner(owner, useBench.getState());
      wait(true);
      fail('');
      controller.current = new AbortController();
      const result = await new ProbeRunner(runtime).run(plan, controller.current.signal);
      requireOwner(owner, useBench.getState());
      show(result);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog title="主动查询设备能力（需发送指令）" onClose={close}>
      <DialogBody className="space-y-3">
        <Alert variant="warning">
          将向当前设备发送字节，未知固件可能执行操作。请先确认协议和行尾。已提交的数据无法撤回。
        </Alert>
        <p>
          S{index + 1} · {runtime.transport.label} ·{' '}
          {source === 'serial' || source === 'usb'
            ? settings.baudRate +
              ' / ' +
              settings.dataBits +
              settings.parity[0]!.toUpperCase() +
              settings.stopBits
            : '字节流'}{' '}
          · ASCII · 超时 1000 ms · 重试 0 次
        </p>
        <div className="m9-grid">
          <Field>
            单条指令
            <NativeSelect
              disabled={busy || !!lines}
              value={plan.command}
              onChange={(e) => set({ ...plan, command: e.target.value as ProbePlan['command'] })}
            >
              {probeCommands.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            行尾
            <NativeSelect
              disabled={busy || !!lines}
              value={plan.eol}
              onChange={(e) => set({ ...plan, eol: e.target.value as Eol })}
            >
              {Object.keys(EOL).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <CodeBlock>
          ASCII {JSON.stringify(packet.previewText)}
          {' · HEX '}
          {packet.hexPreview}
        </CodeBlock>
        {error && <Alert>{error}</Alert>}
        {lines ? (
          <>
            <CodeBlock>{lines.join('\n')}</CodeBlock>
            <DiscoveryResults
              commands={parseProbeResponses(lines, plan.eol, plan.command)}
              owner={owner}
              close={close}
            />
          </>
        ) : (
          <div className="row">
            <Button
              onClick={() => {
                controller.current?.abort();
                close();
              }}
            >
              取消
            </Button>
            <Button
              variant="default"
              disabled={busy || runtime.readOnly || runtime.state !== 'connected'}
              onClick={run}
            >
              {busy ? '正在等待响应…' : '开始发送探测帧'}
            </Button>
            {(runtime.readOnly || runtime.state !== 'connected') && <span>请先连接可写设备</span>}
          </div>
        )}
      </DialogBody>
    </Dialog>
  );
}
