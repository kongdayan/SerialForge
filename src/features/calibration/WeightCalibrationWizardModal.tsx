import { useState } from 'react';
import { useBench, useRefresh } from '../../stores/workbench';
import { SmartScaleSimulatorTransport } from '../../core/transport/simulator/SmartScaleSimulatorTransport';
import { Modal } from '../Modal';
import { WeightCalibration } from './WeightCalibration';

export function WeightCalibrationWizardModal({ close }: { close: () => void }) {
  const runtime = useBench((s) => s.runtime);
  const [wizard] = useState(() => new WeightCalibration(runtime));
  const [step, setStep] = useState(1);
  const [reference, setReference] = useState(500);
  const [tolerance, setTolerance] = useState(1);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [result, setResult] = useState('');
  const sim = runtime.transport instanceof SmartScaleSimulatorTransport ? runtime.transport : null;
  useRefresh();
  async function next() {
    setBusy(true);
    setResult('');
    try {
      if (step === 1) {
        if (sim?.loadGrams) throw Error('请先清空秤盘');
        const zero = await wizard.tare();
        setNote('零点 ' + zero + ' g');
        setStep(2);
      } else if (step === 2) {
        const { scale, offset } = await wizard.calibrate(reference);
        setNote('W1 ' + scale.toFixed(6) + ' · W2 ' + offset.toFixed(4));
        setStep(3);
      } else {
        const { status, error } = await wizard.verify(reference, tolerance);
        setResult(status + ' · 误差 ' + error.toFixed(3) + ' g');
      }
    } catch (e) {
      setResult(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      compact
      title="两点称重校准"
      close={() => {
        if (!busy) close();
      }}
    >
      <section className="rail-block">
        <b>
          {step} / 3 ·{' '}
          {['清空秤盘，等待读数稳定', '放置标准砝码，等待读数稳定', '保留砝码，验证读数'][step - 1]}
        </b>
        <strong className="weight sf-num">
          {String(runtime.items['weight.value']?.reportedValue ?? '—')} g
        </strong>
        <fieldset disabled={busy} className="grid gap-3">
          {step === 1 && sim && (
            <button onClick={() => sim.injectTestLoad(-sim.loadGrams)}>清空模拟秤盘</button>
          )}
          {step === 2 && (
            <>
              <label>
                参考重量 (g)
                <input type="number" value={reference} onChange={(e) => setReference(+e.target.value)} />
              </label>
              {sim && <button onClick={() => sim.injectTestLoad(500)}>+500g 模拟放砝码</button>}
            </>
          )}
          {step === 3 && (
            <label>
              容差 ±g · 参考 {reference} g
              <input
                type="number"
                min={0}
                step="any"
                value={tolerance}
                onChange={(e) => setTolerance(+e.target.value)}
              />
            </label>
          )}
          <p className="sf-num">{note}</p>
          <button className="primary" onClick={next}>
            {['空载去皮', '计算并写入 W1 / W2', '读取并验证'][step - 1]}
          </button>
          {step > 1 && (
            <button
              onClick={() => {
                setStep(1);
                setNote('');
                setResult('');
              }}
            >
              重新校准
            </button>
          )}
        </fieldset>
        <p role="status" className={'sf-num ' + (result.startsWith('PASS') ? 'text-emerald' : 'text-amber')}>
          {result}
        </p>
      </section>
    </Modal>
  );
}
export function CalibrationButton() {
  const runtime = useBench((s) => s.runtime);
  const [open, setOpen] = useState(false);
  if (!['weight.tare', 'weight.value', 'weight.scale', 'weight.offset'].every((id) => runtime.items[id]))
    return null;
  return (
    <>
      <button
        className="accent"
        disabled={runtime.state !== 'connected' || runtime.readOnly}
        onClick={() => setOpen(true)}
      >
        两点校准向导
      </button>
      {open && <WeightCalibrationWizardModal close={() => setOpen(false)} />}
    </>
  );
}
