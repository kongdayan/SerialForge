import { useEffect, useState } from 'react';
import { useBench, useRefresh } from '../../stores/workbench';
import { Modal } from '../Modal';
import { ImprovBleService } from './ImprovBleService';

export function ImprovWifiModal({ close }: { close: () => void }) {
  const runtime = useBench((s) => s.runtime);
  const [ble] = useState(() => new ImprovBleService());
  const [viaBle, setViaBle] = useState(false);
  const [aps, setAps] = useState<string[][]>([]);
  const [ssid, setSsid] = useState('');
  const [pwd, setPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const client = viaBle ? ble.client : runtime.improv;
  useRefresh(250);
  useEffect(() => () => ble.close(), [ble]);
  const available = viaBle
    ? client.detected
    : runtime.state === 'connected' &&
      !runtime.readOnly &&
      runtime.profile.enabledDemuxers.includes('improv-serial');
  async function run(action: () => Promise<string>) {
    setBusy(true);
    setStatus('');
    try {
      setStatus(await action());
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  }
  let url = '';
  try {
    const address = new URL(client.url);
    if (['http:', 'https:'].includes(address.protocol) && !address.username && !address.password)
      url = address.href;
  } catch {
    /* A URL is optional. */
  }
  return (
    <Modal
      compact
      title="Improv Wi-Fi 配网"
      close={() => {
        if (!busy) close();
      }}
    >
      <section className="rail-block">
        <div className="row">
          <button
            disabled={busy}
            aria-pressed={!viaBle}
            onClick={() => {
              ble.close();
              setViaBle(false);
              setAps([]);
              setPwd('');
              setStatus('');
            }}
          >
            Serial
          </button>
          <button
            disabled={busy || (viaBle && client.detected) || !navigator.bluetooth}
            aria-pressed={viaBle}
            onClick={() =>
              run(async () => {
                await ble.connect();
                setViaBle(true);
                setAps([]);
                setPwd('');
                return 'Improv BLE 已连接';
              })
            }
          >
            连接 Improv BLE
          </button>
          <span>{['未就绪', '需设备授权', '就绪', '配网中', '已配网'][client.state]}</span>
        </div>
        <fieldset disabled={busy || !available} className="grid gap-3">
          <div className="row">
            {!viaBle && (
              <button
                onClick={() =>
                  run(async () => {
                    await client.request(2);
                    return '状态已更新';
                  })
                }
              >
                读取状态
              </button>
            )}
            <button onClick={() => run(async () => (await client.request(3)).flat().join(' · '))}>
              设备信息
            </button>
            <button
              className="accent"
              onClick={() =>
                run(async () => {
                  const fields = (await client.request(4)).flat();
                  const rows: string[][] = [];
                  for (let i = 0; i + 2 < fields.length; i += 3) rows.push(fields.slice(i, i + 3));
                  setAps(rows);
                  return rows.length + ' 个接入点';
                })
              }
            >
              扫描 Wi-Fi
            </button>
          </div>
          {aps.map(([name, rssi, auth], i) => (
            <button
              key={i}
              className="justify-between"
              aria-pressed={name === ssid}
              onClick={() => setSsid(name!)}
            >
              {name}
              <span className="sf-num">
                {rssi} dBm · {auth === 'YES' ? '加密' : auth}
              </span>
            </button>
          ))}
          <label>
            SSID
            <input value={ssid} maxLength={32} onChange={(e) => setSsid(e.target.value)} />
          </label>
          <label>
            Wi-Fi 密码
            <input
              type="password"
              autoComplete="new-password"
              maxLength={64}
              value={pwd}
              onChange={(e) => setPwd(e.target.value)}
            />
          </label>
          <button
            className="primary"
            disabled={!ssid || client.state === 1}
            onClick={() =>
              run(async () => {
                try {
                  await client.request(1, [ssid, pwd]);
                  return '配网成功';
                } finally {
                  setPwd('');
                }
              })
            }
          >
            发送配网信息
          </button>
        </fieldset>
        {!available && <p className="text-amber">请连接支持 Improv 的串口设备或选择 BLE 服务</p>}
        <p role="status">{busy ? '等待设备响应…' : status}</p>
        {url && (
          <a
            className="text-cyan break-all"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (!window.confirm('打开设备返回的地址？ ' + url)) e.preventDefault();
            }}
          >
            打开设备 · {url}
          </a>
        )}
      </section>
    </Modal>
  );
}
