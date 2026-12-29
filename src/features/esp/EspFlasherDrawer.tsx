import { useEffect, useState } from 'react';
import { useBench } from '../../stores/workbench';
import { Modal } from '../Modal';
import { chips, FlashController, loadEspTool } from './FlashController';

export function EspFlasherDrawer({ close }: { close: () => void }) {
  const runtime = useBench((s) => s.runtime);
  const simulated = runtime.transport.kind === 'simulator';
  const [, refresh] = useState(0);
  const [flash] = useState(() => new FlashController(runtime, () => refresh((n) => n + 1)));
  const [error, setError] = useState('');
  const [target, setTarget] = useState('ESP32-S3');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<{ file: File; offset: string }[]>([]);
  useEffect(() => {
    if (!simulated) void loadEspTool().catch((e) => setError(String(e)));
  }, [simulated]);
  async function start() {
    setError('');
    setBusy(true);
    try {
      if (flash.state === 'Recovery') return await flash.restore();
      if (!simulated && !window.confirm('确认覆盖当前设备固件？请核对芯片、文件与偏移，烧录期间请勿断电。'))
        return;
      if (files.reduce((s, f) => s + f.file.size, 0) > 16 * 1024 ** 2) throw Error('固件过大');
      const images = await Promise.all(
        files.map(async ({ file, offset }) => ({
          name: file.name,
          offset: offset.trim() ? Number(offset) : NaN,
          data: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      if (simulated && !images.length)
        images.push({
          name: 'demo.bin',
          offset: 0x10000,
          data: new TextEncoder().encode('SerialForge simulator'),
        });
      await flash.start(images, target);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="ESP 固件烧录"
      drawer
      compact
      close={() => {
        if (!busy && !runtime.flashing) close();
      }}
    >
      <section className="rail-block">
        <b className="text-amber">
          {simulated ? '模拟 Bootloader · Dry-Run · 未选择时使用 demo.bin' : 'Web Serial · 独占当前端口'}
        </b>
        <small>烧录前会暂停轮询与透明桥接。监控恢复后，请手动重启桥接。</small>
        <fieldset className="grid gap-3" disabled={busy || runtime.flashing}>
          <label>
            目标芯片
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {Object.keys(chips).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            固件文件 · 4 KiB 对齐
            <input
              type="file"
              multiple
              accept=".bin"
              onChange={(e) =>
                setFiles(
                  Array.from(e.target.files ?? [], (file, i) => ({ file, offset: i ? '' : '0x10000' })),
                )
              }
            />
          </label>
          {files.map(({ file, offset }, i) => (
            <label key={i} className="row justify-between">
              {file.name}
              <input
                aria-label={file.name + ' 偏移'}
                className="short"
                value={offset}
                onChange={(e) =>
                  setFiles(files.map((f, j) => (i === j ? { file, offset: e.target.value } : f)))
                }
              />
            </label>
          ))}
        </fieldset>
        <p className="font-mono sf-num">
          {flash.state} · {flash.detected || '待检测'} · {Math.round(flash.progress * 100)}%{' '}
          {flash.verified && '· MD5 PASS'}
        </p>
        <progress className="w-full" max={1} value={flash.progress} />
        {error && (
          <p role="alert" className="text-vermilion">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy || (!simulated && !files.length)} onClick={start}>
          {flash.state === 'Recovery' ? '恢复监控' : simulated ? '开始模拟烧录' : '开始烧录'}
        </button>
        {flash.state === 'Recovery' && runtime.state === 'fault' && !busy && (
          <button
            onClick={() => {
              runtime.endFlashRecovery();
              close();
            }}
          >
            退出恢复，手动重连
          </button>
        )}
        {busy && (
          <button
            disabled={flash.state === 'Monitoring' || flash.state === 'Restoring'}
            onClick={() => flash.abort()}
          >
            中止烧录
          </button>
        )}
      </section>
    </Modal>
  );
}
