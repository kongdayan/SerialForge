import { useState } from 'react';
import { Modal } from '../Modal';
import { useBench } from '../../stores/workbench';
import { download } from '../files';
import { QcRunner, standardQc, exportQc, type Report } from './QcRunner';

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
      <section className="rail-block">
        <button disabled={!!busy} onClick={() => setText(preset)}>
          通用串口测试预设 (5 步)
        </button>
        <div className="grid gap-3 md:grid-cols-2">
          <label>
            测试步骤 JSON
            <textarea
              aria-label="测试步骤 JSON"
              className="font-mono"
              style={{ height: '40vh' }}
              maxLength={65536}
              disabled={!!busy}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="overflow-auto sf-num font-mono" style={{ maxHeight: '45vh' }}>
            {report?.rows.map((r, i) => (
              <div key={i} className="row py-1">
                <span>
                  {i + 1}. {r.step} {r.detail}
                </span>
                <span className="spacer" />
                {r.ms} ms{' '}
                <b className={r.status === 'PASS' ? 'text-emerald' : 'text-vermilion'}>{r.status}</b>
              </div>
            ))}
            {error && (
              <p role="alert" className="text-vermilion">
                {error}
              </p>
            )}
          </div>
        </div>
        <details>
          <summary>步骤格式</summary>
          <pre>
            {JSON.stringify(
              [
                { kind: 'send', text: 'AT' },
                { kind: 'expect', text: 'OK', timeoutMs: 1000 },
                { kind: 'repeat', count: 2, steps: [{ kind: 'delay', ms: 100 }, ...standardQc.slice(0, 2)] },
              ],
              null,
              2,
            )}
          </pre>
        </details>
        <div className="row flex-wrap">
          {(runtime.readOnly || runtime.state !== 'connected') && <span>请先连接可写会话</span>}
          {busy ? (
            <button onClick={() => busy.abort()}>停止脚本</button>
          ) : (
            <button
              className="primary"
              disabled={runtime.state !== 'connected' || runtime.readOnly}
              onClick={start}
            >
              运行脚本
            </button>
          )}
          {!busy && report && (
            <>
              <strong>{report.status}</strong>
              {(['md', 'json', 'csv'] as const).map((format) => (
                <button
                  key={format}
                  onClick={() => download('serial-test-' + report.status + '.' + format, exportQc(report, format))}
                >
                  {format === 'md' ? 'Markdown' : format.toUpperCase()}
                </button>
              ))}
            </>
          )}
        </div>
      </section>
    </Modal>
  );
}
