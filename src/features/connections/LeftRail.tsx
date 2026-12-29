import { CalibrationButton } from '../calibration/WeightCalibrationWizardModal';
import { FactoryQcModal } from '../automation/FactoryQcModal';
import { EspFlasherDrawer } from '../esp/EspFlasherDrawer';
import { ImprovWifiModal } from '../esp/ImprovWifiModal';
import { SessionSwitcher, TransportOptions } from './TransportOptions';
import { PollControls, ProtocolOptions, ReplayControls, RecordControls } from './SessionTools';
import {
  Cable,
  Unplug,
  Plug,
  Weight,
  Scale,
  RefreshCw,
  SlidersHorizontal,
  Radio,
  RotateCcw,
  Minus,
  Plus,
} from 'lucide-react';
import { useState } from 'react';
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
      <fieldset disabled={runtime.state !== 'disconnected'} className="grid grid-cols-2 gap-2">
        <label className="col-span-2">
          波特率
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
          {[9600, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000, 12000000].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </datalist>
        {(['dataBits', 'stopBits', 'parity', 'flowControl', 'bufferSize'] as const).map((key, i) =>
          !native && (key === 'bufferSize' || (key === 'flowControl' && source === 'usb')) ? null : (
            <label key={key} className={i === 4 ? 'col-span-2' : ''}>
              {['数据位', '停止位', '校验', '流控', '接收缓冲区'][i]}
              <select
                value={settings[key]}
                onChange={(e) =>
                  patch({ [key]: typeof settings[key] === 'number' ? +e.target.value : e.target.value })
                }
              >
                {[
                  [7, 8],
                  [1, 2],
                  ['none', 'even', 'odd'],
                  ['none', 'hardware'],
                  [1048576, 65536],
                ][i]!.map((v) => (
                  <option key={v} value={v}>
                    {i === 4 ? (v === 1048576 ? '1 MiB · 自动回退' : '64 KiB') : v}
                  </option>
                ))}
              </select>
            </label>
          ),
        )}
      </fieldset>
      {native && connected && (
        <div className="text-muted">
          {serial.label} · {serial.openOptions.bufferSize / 1024} KiB
        </div>
      )}
      <div className="row">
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
        <div className="row">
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
  useRefresh(33);
  const load = simulator.loadGrams;
  const tare = { id: 'weight.tare', operation: 'exec' } as const;
  const weight = runtime.items['weight.value']?.reportedValue;
  return (
    <section className="rail-block">
      <h3>
        <Scale />
        称重实验
      </h3>
      <div className="scale-screen">
        <div className="row justify-between text-muted">
          <span>当前读数</span>
          <Weight />
        </div>
        <div className="weight sf-num font-mono">
          {connected && typeof weight === 'number' ? weight.toFixed(2) : '—'} <small>g</small>
        </div>
        <div className="platform" aria-label={'砝码 ' + load + ' g'}>
          {load > 0 && <div className="mass font-mono">{load} g</div>}
          <div className="pan" />
          <div className="base" />
        </div>
      </div>
      <div className="row">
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
      </div>
      <button
        disabled={!connected}
        onMouseEnter={() => select(tare)}
        onFocus={() => select(tare)}
        onClick={() => dispatch(tare)}
      >
        <Scale />
        去皮清零
      </button>
      <CalibrationButton />
    </section>
  );
}
export function LeftRail() {
  const {
    source,
    runtime,
    settings,
    slot: {
      transports: { simulator, websocket },
    },
  } = useBench();
  useRefresh();
  const [tool, setTool] = useState('');
  const close = () => setTool('');
  const connected = runtime.state === 'connected';
  const busy = runtime.state === 'connecting' || runtime.state === 'closing';
  const idle = runtime.state === 'disconnected';
  const { parseErrors, droppedSamples, memoryBudgetUsedBytes, memoryBudgetLimitBytes } = runtime.metrics;
  return (
    <aside className="rail pane">
      <h2>
        <Cable />
        设备连接
      </h2>
      <div className="overflow-y-auto">
        <SessionSwitcher />
        <section className="rail-block">
          <label>
            传输方式
            <select
              disabled={busy || runtime.state === 'fault'}
              value={source}
              onChange={(e) => changeSource(e.target.value as Source)}
            >
              <option value="simulator">{simulator.label}</option>
              <option value="serial">Web Serial</option>
              <option value="usb">WebUSB (Android OTG / 免驱)</option>
              <option value="ble">Web Bluetooth (BLE UART)</option>
              <option value="websocket">WebSocket 远程串口桥</option>
              <option value="replay">录制回放 · Replay &amp; 故障注入</option>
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
            className={idle ? 'primary' : 'unplug'}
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
        {source !== 'replay' && (
          <section className="rail-block">
            <h3>设备工具</h3>
            <div className="row flex-wrap">
              <button className={runtime.improv.detected ? 'accent' : ''} onClick={() => setTool('wifi')}>
                Improv Wi-Fi
              </button>
              {(source === 'serial' || source === 'simulator') && (
                <button disabled={!connected} onClick={() => setTool('flash')}>
                  固件烧录
                </button>
              )}
              <button disabled={!connected || runtime.readOnly} onClick={() => setTool('qc')}>
                出厂质检
              </button>
            </div>
            {tool === 'wifi' && <ImprovWifiModal close={close} />}
            {tool === 'flash' && <EspFlasherDrawer close={close} />}
            {tool === 'qc' && <FactoryQcModal close={close} />}
          </section>
        )}
        {source !== 'replay' && <ProtocolOptions />}
        {source === 'simulator' && !runtime.readOnly && runtime.items['weight.value'] && (
          <ScaleBench connected={connected} />
        )}
        {!runtime.readOnly && (
          <section className="rail-block">
            <h3>
              <SlidersHorizontal />
              请求控制
            </h3>
            <label className="row justify-between">
              帧间隔 (ms)
              <input
                className="short"
                type="number"
                min="0"
                max="5000"
                defaultValue={runtime.interFrameDelayMs}
                key={source}
                onChange={(e) => {
                  runtime.interFrameDelayMs = Math.min(5000, Math.max(0, +e.target.value));
                }}
              />
            </label>
            <button disabled={!connected} onClick={pollAll}>
              <RefreshCw />
              全部查询 · Poll All
            </button>
            <PollControls />
          </section>
        )}
        <RecordControls key={source} />
        <section className="rail-block">
          <h3>
            <Radio />
            链路诊断
          </h3>
          <div className="row justify-between text-muted">
            缓冲区{' '}
            <b>
              {(memoryBudgetUsedBytes / 1048576).toFixed(1)} / {memoryBudgetLimitBytes / 1048576} MiB
            </b>
          </div>
          <div className="sf-num font-mono text-muted">
            CRC {runtime.metrics.crcErrors} · ACK P95 {runtime.metrics.ackLatencyP95Ms.toFixed(1)} ms
            <br />
            绘制 {runtime.metrics.renderFps} fps · 录制积压 {runtime.metrics.recordingBacklogBytes} B
          </div>
          <progress className="w-full" max={memoryBudgetLimitBytes} value={memoryBudgetUsedBytes} />
          <div className="row text-muted justify-between">
            解析错误 <b className={parseErrors ? 'text-vermilion' : ''}>{parseErrors}</b>
          </div>
          <div className="row text-muted justify-between">
            丢失采样 <b className={droppedSamples ? 'text-vermilion' : ''}>{droppedSamples}</b>
          </div>
        </section>
      </div>
    </aside>
  );
}
