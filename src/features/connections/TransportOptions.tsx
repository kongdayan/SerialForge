import { useState } from 'react';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { usbDrivers } from '../../core/transport/usb/WebUsbSerialTransport';
import { chunkSizes, type BleOptions } from '../../core/transport/ble/WebBluetoothTransport';
import {
  addSession,
  bridge,
  maxSessions,
  run,
  sessionAt,
  switchSession,
  update,
  useBench,
} from '../../stores/workbench';
import { stateLabels } from './TopInstrumentBar';

export function SessionSwitcher() {
  const { index, count, runtime } = useBench();
  const [target, setTarget] = useState(index === 0 ? 1 : 0);
  const indices = Array.from({ length: count }, (_, i) => i);
  const peers = indices.filter((i) => i !== index);
  const effectiveTarget = peers.includes(target) ? target : (peers[0] ?? 0);
  const other = effectiveTarget !== index ? sessionAt(effectiveTarget)?.runtime : undefined;
  const running = bridge.state === 'running';
  const pair = indices
    .filter((i) => bridge.includes(sessionAt(i)!.runtime))
    .map((i) => '会话 ' + (i + 1))
    .join(' ⇄ ');
  return (
    <section className="rail-block">
      <div className="row">
        <select aria-label="当前会话" value={index} onChange={(e) => switchSession(+e.target.value)}>
          {indices.map((i) => (
            <option key={i} value={i}>
              会话 {i + 1} · {stateLabels[sessionAt(i)!.runtime.state]}
            </option>
          ))}
        </select>
        <button
          aria-label="新建会话"
          title="新建会话（最多 4 个）"
          disabled={count >= maxSessions}
          onClick={addSession}
        >
          <Plus />
        </button>
      </div>
      {count > 1 && (
        <>
          <h3>
            <ArrowLeftRight />
            透明桥接 A ⇄ B
          </h3>
          {running ? (
            <>
              <span className="text-emerald">{pair}</span>
              <button onClick={() => bridge.stop()}>停止桥接</button>
            </>
          ) : (
            <div className="row">
              <select
                aria-label="桥接目标"
                value={effectiveTarget}
                onChange={(e) => setTarget(+e.target.value)}
              >
                {peers.map((i) => (
                  <option key={i} value={i}>
                    会话 {i + 1}
                  </option>
                ))}
              </select>
              <button
                disabled={
                  !other ||
                  runtime.state !== 'connected' ||
                  other.state !== 'connected' ||
                  runtime.readOnly ||
                  other.readOnly
                }
                onClick={() => run(async () => bridge.start(runtime, other!))}
              >
                开始桥接
              </button>
            </div>
          )}
          {!running && <small className="text-muted">需两个已连接的可写会话。原始字节将双向转发。</small>}
        </>
      )}
    </section>
  );
}

export function TransportOptions() {
  const {
    source,
    runtime,
    slot: {
      transports: { usb, ble, websocket },
    },
  } = useBench();
  const idle = runtime.state === 'disconnected';
  const b = ble.options,
    w = websocket.options;
  const driver = usbDrivers.find((d) => d.id === usb.filter) ?? (!idle ? usb.driver : undefined);
  function patch<T extends object>(options: T, changes: Partial<T>) {
    Object.assign(options, changes);
    update({});
  }
  if (source === 'usb')
    return (
      <fieldset disabled={!idle} className="rail-form">
        <label className="rail-field">
          <span>USB 驱动</span>
          <select
            value={usb.filter}
            onChange={(e) => patch(usb, { filter: e.target.value as typeof usb.filter })}
          >
            <option value="auto">自动识别</option>
            {usbDrivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label} · {d.tier}
              </option>
            ))}
          </select>
        </label>
        {driver && (
          <small className={driver.tier === 'experimental' ? 'text-amber' : 'text-muted'}>
            {driver.label} · {driver.tier === 'experimental' ? '实验性 (experimental)' : driver.tier}
          </small>
        )}
      </fieldset>
    );
  if (source === 'ble')
    return (
      <fieldset disabled={!idle} className="rail-form">
        <label className="rail-field">
          <span>BLE 配置</span>
          <select
            value={b.profile}
            onChange={(e) => patch(b, { profile: e.target.value as BleOptions['profile'] })}
          >
            <option value="nus">Nordic UART · NUS</option>
            <option value="hm10">HM-10</option>
            <option value="microchip">Microchip</option>
            <option value="custom">自定义 GATT</option>
          </select>
        </label>
        {b.profile === 'custom' &&
          (['service', 'tx', 'rx'] as const).map((key) => (
            <label key={key} className="rail-field">
              <span>{key.toUpperCase()} UUID</span>
              <input
                placeholder="16 / 128 bit"
                value={b[key]}
                onChange={(e) => patch(b, { [key]: e.target.value })}
              />
            </label>
          ))}
        <label className="rail-field">
          <span>写入分片</span>
          <select
            value={b.configuredChunkBytes}
            onChange={(e) =>
              patch(b, { configuredChunkBytes: +e.target.value as BleOptions['configuredChunkBytes'] })
            }
          >
            {chunkSizes.map((size) => (
              <option key={size} value={size}>
                {size} B{size === 20 ? ' · 推荐' : ''}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
    );
  if (source === 'websocket')
    return (
      <fieldset disabled={!idle} className="rail-form">
        <label className="rail-field">
          <span>桥接地址</span>
          <input type="url" value={w.url} onChange={(e) => patch(w, { url: e.target.value })} />
        </label>
        <label className="rail-field">
          <span>桥接协议</span>
          <select
            value={w.protocol}
            onChange={(e) => patch(w, { protocol: e.target.value as typeof w.protocol })}
          >
            <option value="sforge-v1">sforge-v1</option>
            <option value="raw">Raw Binary</option>
          </select>
        </label>
        {w.protocol === 'sforge-v1' && (
          <label className="rail-field">
            <span>配对 Token</span>
            <input
              autoComplete="off"
              type="password"
              value={w.token}
              onChange={(e) => patch(w, { token: e.target.value })}
            />
          </label>
        )}
        <label className="row">
          <input
            type="checkbox"
            checked={w.readOnly}
            onChange={(e) => patch(w, { readOnly: e.target.checked })}
          />
          只读旁听
        </label>
      </fieldset>
    );
  return null;
}
