import { useState } from 'react';
import { Modal } from '../Modal';
import { useBench } from '../../stores/workbench';
import { download } from '../files';
import { QcRunner, standardQc, exportQc, type Report } from './QcRunner';
import { Button } from '../../components/ui/button';
import { CodeBlock } from '../../components/ui/code-block';
import { DialogBody } from '../../components/ui/dialog';
import { Field } from '../../components/ui/field';
import { Textarea } from '../../components/ui/textarea';

const preset = JSON.stringify(standardQc, null, 2);

export function FactoryQcModal({ close }: { close: () => void }) {
  const runtime = useBench((s) => s.runtime);
  const [text, setText] = useState(preset);
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState<AbortController>();
  const [error, setError] = useState('');

  async function start() {
    const controller = new AbortController();
    setBusy(controller);
    setReport(undefined);
    setError('');
    try {
      const input = JSON.parse(text);
      if (
        runtime.transport.kind !== 'simulator' &&
        !window.confirm('请核对测试步骤，确认向当前硬件发送指令？')
      )
        return;
      setReport(await new QcRunner(runtime).run(input, setReport, controller.signal));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Modal
      title="自动化串口测试脚本"
      close={() => {
        if (!busy) close();
      }}
    >
      <DialogBody className="grid gap-3">
        <div>
          <Button size="sm" disabled={!!busy} onClick={() => setText(preset)}>
            通用串口测试预设 (5 步)
          </Button>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field>
            <span>测试步骤 JSON</span>
            <Textarea
              aria-label="测试步骤 JSON"
              style={{ height: '38vh' }}
              maxLength={65536}
              disabled={!!busy}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          <div className="overflow-auto sf-num font-mono" style={{ maxHeight: '42vh' }}>
            {report?.rows.map((r, i) => (
              <div key={i} className="row py-1">
                <span>
                  {i + 1}. {r.step} {r.detail}
                </span>
                <span className="spacer" />
                {r.ms} ms{' '}
                <b className={r.status === 'PASS' ? 'text-success' : 'text-destructive'}>{r.status}</b>
              </div>
            ))}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
          </div>
        </div>
        <details>
          <summary className="cursor-pointer text-muted-foreground">步骤格式</summary>
          <CodeBlock className="mt-2">
            {JSON.stringify(
              [
                { kind: 'send', text: 'AT' },
                { kind: 'expect', text: 'OK', timeoutMs: 1000 },
                { kind: 'repeat', count: 2, steps: [{ kind: 'delay', ms: 100 }, ...standardQc.slice(0, 2)] },
              ],
              null,
              2,
            )}
          </CodeBlock>
        </details>
        <div className="row flex-wrap">
          {(runtime.readOnly || runtime.state !== 'connected') && (
            <span className="text-muted-foreground">请先连接可写会话</span>
          )}
          {busy ? (
            <Button variant="destructive-outline" onClick={() => busy.abort()}>
              停止脚本
            </Button>
          ) : (
            <Button
              variant="default"
              disabled={runtime.state !== 'connected' || runtime.readOnly}
              onClick={start}
            >
              运行脚本
            </Button>
          )}
          {!busy && report && (
            <>
              <strong>{report.status}</strong>
              {(['md', 'json', 'csv'] as const).map((format) => (
                <Button
                  key={format}
                  size="sm"
                  onClick={() =>
                    download('serial-test-' + report.status + '.' + format, exportQc(report, format))
                  }
                >
                  {format === 'md' ? 'Markdown' : format.toUpperCase()}
                </Button>
              ))}
            </>
          )}
        </div>
      </DialogBody>
    </Modal>
  );
}
