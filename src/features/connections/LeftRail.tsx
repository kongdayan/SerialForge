import { SessionSwitcher, TransportOptions } from './TransportOptions';
import { PollControls, ProtocolOptions, ReplayControls, RecordControls } from './SessionTools';
import {
  Cable,
  Unplug,
  Plug,
  Scale,
  RefreshCw,
  SlidersHorizontal,
  Radio,
  RotateCcw,
  Minus,
  Plus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  changeSource,
  dispatch,
  pollAll,
  run,
  select,
  update,
  useBench,
  useRefresh,
  type Source,
} from '../../stores/workbench';
import type { ResetSequence } from '../../core/transport/serial/WebSerialTransport';
import type { SerialOpenOptions } from '../../core/transport/types';

function SerialOptions({ connected }: { connected: boolean }) {
  const {
    settings,
    source,
    runtime,
    signals,
    slot: {
      transports: { serial },
    },
  } = useBench();
  const native = source === 'serial';
  const setSignals = (next: typeof signals) => {
    if (useBench.getState().runtime === runtime) update({ signals: next });
  };
  const [reset, setReset] = useState<ResetSequence>('classic-esp32');

  const hardware = source !== 'usb' && settings.flowControl === 'hardware';
  const patch = (changes: Partial<SerialOpenOptions>) => update({ settings: { ...settings, ...changes } });
  return (
    <>
      <fieldset disabled={runtime.state !== 'disconnected'} className="rail-form">
        <label className="rail-field">
          <span>波特率</span>
          <input
            type="number"
            min="1"
            max="12000000"
            list="baud"
            value={settings.baudRate || ''}
            onChange={(e) => patch({ baudRate: +e.target.value })}
          />
        </label>
        <datalist id="baud">
          {[9600, 38400, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000, 12000000].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </datalist>
        <div className="rail-pair-grid">
          {(['dataBits', 'stopBits', 'parity', 'flowControl'] as const).map((key, i) =>
            !native && key === 'flowControl' && source === 'usb' ? null : (
              <label key={key} className="rail-pair">
                <span>{['数据位', '停止位', '校验', '流控'][i]}</span>
                <select
                  value={settings[key]}
                  onChange={(e) =>
                    patch({ [key]: typeof settings[key] === 'number' ? +e.target.value : e.target.value })
                  }
                >
                  {[[7, 8], [1, 2], ['none', 'even', 'odd'], ['none', 'hardware']][i]!.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            ),
          )}
        </div>
        {native && (
          <label className="rail-field">
            <span>接收缓冲区</span>
            <select
              value={settings.bufferSize}
              onChange={(e) => patch({ bufferSize: +e.target.value })}
            >
              <option value={1048576}>1 MiB (自动回退)</option>
              <option value={65536}>64 KiB</option>
            </select>
          </label>
        )}
      </fieldset>
      <div className="row rail-tight-row">
        {(['dtr', 'rts', 'brk'] as const).map((k) =>
          source === 'usb' && k === 'brk' ? null : (
            <button
              key={k}
              className="flex-1"
              disabled={
                !connected || !runtime.transport.capabilities.canControlSignals || (hardware && k === 'rts')
              }
              aria-pressed={connected && signals[k]}
              onClick={() =>
                run(async () => {
                  const next = { ...signals, [k]: !signals[k] };
                  await runtime.transport.setSignals!({ [k]: next[k] });
                  setSignals(next);
                })
              }
            >
              {k === 'brk' ? 'Break' : k.toUpperCase()}
            </button>
          ),
        )}
      </div>
      {native && (
        <div className="row rail-tight-row">
          <select
            aria-label="复位序列"
            value={reset}
            onChange={(e) => setReset(e.target.value as ResetSequence)}
          >
            <option value="classic-esp32">Classic ESP32</option>
            <option value="esp-usb-jtag">ESP USB-JTAG</option>
            <option value="dtr-pulse">DTR Pulse</option>
          </select>
          <button
            title="复位"
            disabled={!connected || (hardware && reset !== 'dtr-pulse')}
            onClick={() =>
              run(async () => {
                await serial.reset(reset);
                runtime.timeline('reset', '复位 · ' + reset);
                setSignals({ ...signals, dtr: false, rts: reset === 'dtr-pulse' ? signals.rts : false });
              })
            }
          >
            <RotateCcw />
            复位
          </button>
        </div>
      )}
      {native && connected && (
        <small className="text-muted">
          {serial.label} · {serial.openOptions.bufferSize / 1024} KiB
        </small>
      )}
      {hardware && <small>硬件流控已接管 RTS</small>}
      {native && !connected && serial.closeDurationMs > 0 && (
        <small>上次关闭耗时 {serial.closeDurationMs.toFixed(1)} ms</small>
      )}
    </>
  );
}

function ScaleBench({ connected }: { connected: boolean }) {
  const {
    runtime,
    slot: {
      transports: { simulator },
    },
  } = useBench();
  useRefresh(50);
  const load = simulator.loadGrams;
  const tare = { id: 'weight.tare', operation: 'exec' } as const;
  const weight = runtime.items['weight.value']?.reportedValue;
  return (
    <section className="rail-block scale-compact">
      <div className="row justify-between">
        <h3>
          <Scale />
          称重实验
        </h3>
        <span aria-label={'砝码 ' + load + ' g'} className="row">
          {load > 0 && <span className="mass font-mono">{load} g</span>}
          <b className="text-cyan sf-num font-mono">
            {connected && typeof weight === 'number' ? weight.toFixed(2) : '—'} g
          </b>
        </span>
      </div>
      <div className="row rail-tight-row">
        <button className="grow accent" disabled={!connected} onClick={() => simulator.injectTestLoad(500)}>
          <Plus />
          500g 放砝码
        </button>
        <button
          title="取下 500g"
          disabled={!connected || !load}
          onClick={() => simulator.injectTestLoad(-500)}
        >
          <Minus />
          500g
        </button>
        <button
          disabled={!connected}
          onMouseEnter={() => select(tare)}
          onFocus={() => select(tare)}
          onClick={() => dispatch(tare)}
        >
          去皮清零
        </button>
      </div>
    </section>
  );
}

export function LeftRail() {
  const {
    source,
    runtime,
    settings,
    pendingBaudRate,
    slot: {
      transports: { websocket },
    },
  } = useBench();
  useRefresh();

  const [, refresh] = useState(0);
  const connected = runtime.state === 'connected';
  const busy = runtime.state === 'connecting' || runtime.state === 'closing';
  const idle = runtime.state === 'disconnected';
  useEffect(() => {
    if (idle && pendingBaudRate && useBench.getState().runtime === runtime) {
      update({ settings: { ...settings, baudRate: pendingBaudRate }, pendingBaudRate: undefined });
    }
  }, [idle, pendingBaudRate, runtime, settings]);
  const { parseErrors, droppedSamples, crcErrors, memoryBudgetUsedBytes, memoryBudgetLimitBytes } =
    runtime.metrics;
  return (
    <aside className="rail pane">
      <h2>
        <Cable />
        串口与连接
      </h2>
      <div className="rail-body">
        <SessionSwitcher />
        <section className="rail-block">
          <label className="rail-field">
            <span>传输方式</span>
            <select
              disabled={busy || runtime.state === 'fault'}
              value={source}
              onChange={(e) => changeSource(e.target.value as Source)}
            >
              <option value="serial">Web Serial (物理串口)</option>
              <option value="simulator">
                {runtime.profile.enabledDemuxers.includes('justfloat')
                  ? '内置设备仿真源 (50 kHz)'
                  : '内置设备仿真源 (100Hz)'}
              </option>
              <option value="usb">WebUSB (OTG免驱)</option>
              <option value="ble">蓝牙串口 (BLE)</option>
              <option value="websocket">WebSocket 远程串口</option>
              <option value="replay">录波文件回放</option>
            </select>
          </label>
          {source === 'replay' && <ReplayControls />}
          <TransportOptions />
          {(source === 'serial' ||
            source === 'usb' ||
            (source === 'websocket' &&
              websocket.options.protocol === 'sforge-v1' &&
              !websocket.readOnly)) && <SerialOptions key={runtime.sessionEpoch} connected={connected} />}
          <button
            className={(idle ? 'primary' : 'unplug') + ' connect-btn'}
            disabled={busy}
            onClick={() =>
              run(() => {
                if (!idle) return runtime.disconnect();
                update({ signals: { dtr: false, rts: false, brk: false } });
                return runtime.connect(source === 'usb' ? { ...settings, flowControl: 'none' } : settings);
              })
            }
          >
            {idle ? <Plug /> : <Unplug />}
            {busy
              ? '请稍候'
              : idle
                ? source === 'replay'
                  ? '载入回放'
                  : '连接设备'
                : runtime.state === 'fault'
                  ? '关闭故障端口'
                  : '断开连接'}
          </button>
          {runtime.state === 'fault' && <div className="text-vermilion">{runtime.lastError}</div>}
        </section>

        <section className="rail-block byte-counts">
          <h3>
            <Radio />
            收发与链路诊断
            <span className="spacer" />
            <button
              onClick={() => {
                runtime.resetByteCounts();
                refresh((n) => n + 1);
              }}
            >
              计数清零
            </button>
          </h3>
          <div className="byte-grid">
            <div className="byte-box">
              <b className="text-cyan">RX</b>
              <output aria-label="RX 累计字节">{runtime.rxBytes}</output>
            </div>
            <div className="byte-box">
              <b className="text-amber">TX</b>
              <output aria-label="TX 累计字节">{runtime.txBytes}</output>
            </div>
          </div>
          <div className="diag-grid sf-num font-mono">
            <span>
              解析错误 <b className={parseErrors ? 'text-vermilion' : ''}>{parseErrors}</b>
            </span>
            <span>
              CRC <b className={crcErrors ? 'text-vermilion' : ''}>{crcErrors}</b>
            </span>
            <span>
              丢失采样 <b className={droppedSamples ? 'text-vermilion' : ''}>{droppedSamples}</b>
            </span>
            <span>
              缓冲{' '}
              <b>
                {(memoryBudgetUsedBytes / 1048576).toFixed(1)}/{memoryBudgetLimitBytes / 1048576}M
              </b>
            </span>
          </div>
          <progress className="w-full" max={memoryBudgetLimitBytes} value={memoryBudgetUsedBytes} />
        </section>

        {source !== 'replay' && <ProtocolOptions />}

        {!runtime.readOnly && (
          <section className="rail-block">
            <h3>
              <SlidersHorizontal />
              请求控制
            </h3>
            <div className="poll-grid">
              <label htmlFor="sf-frame-delay" className="truncate">
                帧间隔 (ms)
              </label>
              <input
                id="sf-frame-delay"
                type="number"
                min="0"
                max="5000"
                defaultValue={runtime.interFrameDelayMs}
                key={source}
                onChange={(e) => {
                  runtime.interFrameDelayMs = Math.min(5000, Math.max(0, +e.target.value));
                }}
              />
              <button disabled={!connected} onClick={pollAll}>
                <RefreshCw />
                全部读取
              </button>
              <PollControls />
            </div>
          </section>
        )}

        <RecordControls key={source} />

        {source === 'simulator' && !runtime.readOnly && runtime.items['weight.value'] && (
          <ScaleBench connected={connected} />
        )}
      </div>
    </aside>
  );
}
