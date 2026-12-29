import { SessionSwitcher, TransportOptions } from './TransportOptions';
import { PollControls, ProtocolOptions, ReplayControls, RecordControls } from './SessionTools';
import { Cable, Unplug, Plug, RefreshCw, SlidersHorizontal, Radio, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  changeSource,
  pollAll,
  run,
  update,
  useBench,
  useRefresh,
  type Source,
} from '../../stores/workbench';
import type { SerialOpenOptions } from '../../core/transport/types';
import { Rail, RailSection } from '../../components/layout/workbench-shell';
import { Button } from '../../components/ui/button';
import { Field, FieldSet } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Progress } from '../../components/ui/progress';
import { Toggle } from '../../components/ui/toggle';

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

  const hardware = source !== 'usb' && settings.flowControl === 'hardware';
  const patch = (changes: Partial<SerialOpenOptions>) => update({ settings: { ...settings, ...changes } });
  return (
    <>
      <FieldSet disabled={runtime.state !== 'disconnected'} className="rail-form">
        <Field layout="rail">
          <span>波特率</span>
          <Input
            density="xs"
            type="number"
            min="1"
            max="12000000"
            list="baud"
            value={settings.baudRate || ''}
            onChange={(e) => patch({ baudRate: +e.target.value })}
          />
        </Field>
        <datalist id="baud">
          {[9600, 38400, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000, 12000000].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </datalist>
        <div className="rail-pair-grid">
          {(['dataBits', 'stopBits', 'parity', 'flowControl'] as const).map((key, i) =>
            !native && key === 'flowControl' && source === 'usb' ? null : (
              <Field key={key} layout="pair">
                <span>{['数据位', '停止位', '校验', '流控'][i]}</span>
                <NativeSelect
                  density="xs"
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
                  ][i]!.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ),
          )}
        </div>
        {native && (
          <Field layout="rail">
            <span>接收缓冲区</span>
            <NativeSelect
              density="xs"
              value={settings.bufferSize}
              onChange={(e) => patch({ bufferSize: +e.target.value })}
            >
              <option value={1048576}>1 MiB (自动回退)</option>
              <option value={65536}>64 KiB</option>
            </NativeSelect>
          </Field>
        )}
      </FieldSet>
      <div className="row rail-tight-row">
        {(['dtr', 'rts', 'brk'] as const).map((k) =>
          source === 'usb' && k === 'brk' ? null : (
            <Toggle
              key={k}
              size="xs"
              className="flex-1"
              disabled={
                !connected || !runtime.transport.capabilities.canControlSignals || (hardware && k === 'rts')
              }
              pressed={connected && signals[k]}
              onClick={() =>
                run(async () => {
                  const next = { ...signals, [k]: !signals[k] };
                  await runtime.transport.setSignals!({ [k]: next[k] });
                  setSignals(next);
                })
              }
            >
              {k === 'brk' ? 'Break' : k.toUpperCase()}
            </Toggle>
          ),
        )}
      </div>
      {native && (
        <div className="row rail-tight-row">
          <Button
            size="xs"
            className="flex-1"
            disabled={!connected}
            onClick={() =>
              run(async () => {
                await serial.reset();
                runtime.timeline('reset', 'DTR 脉冲');
                setSignals({ ...useBench.getState().signals, dtr: false });
              })
            }
          >
            <RotateCcw aria-hidden="true" />
            DTR 脉冲
          </Button>
        </div>
      )}
      {native && connected && (
        <small className="text-muted-foreground">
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
    <Rail title="串口与连接" icon={<Cable aria-hidden="true" />}>
      <SessionSwitcher />
      <RailSection>
        <Field layout="rail">
          <span>传输方式</span>
          <NativeSelect
            density="xs"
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
          </NativeSelect>
        </Field>
        {source === 'replay' && <ReplayControls />}
        <TransportOptions />
        {(source === 'serial' ||
          source === 'usb' ||
          (source === 'websocket' && websocket.options.protocol === 'sforge-v1' && !websocket.readOnly)) && (
          <SerialOptions key={runtime.sessionEpoch} connected={connected} />
        )}
        <Button
          variant={idle ? 'default' : 'destructive-outline'}
          size="default"
          className="connect-btn"
          disabled={busy}
          onClick={() =>
            run(() => {
              if (!idle) return runtime.disconnect();
              update({ signals: { dtr: false, rts: false, brk: false } });
              return runtime.connect(source === 'usb' ? { ...settings, flowControl: 'none' } : settings);
            })
          }
        >
          {idle ? <Plug aria-hidden="true" /> : <Unplug aria-hidden="true" />}
          {busy
            ? '请稍候'
            : idle
              ? source === 'replay'
                ? '载入回放'
                : '连接设备'
              : runtime.state === 'fault'
                ? '关闭故障端口'
                : '断开连接'}
        </Button>
        {runtime.state === 'fault' && <div className="text-destructive">{runtime.lastError}</div>}
      </RailSection>

      <RailSection className="byte-counts">
        <h3>
          <Radio aria-hidden="true" />
          <span>收发与链路诊断</span>
          <span className="spacer" />
          <Button
            size="xs"
            onClick={() => {
              runtime.resetByteCounts();
              refresh((n) => n + 1);
            }}
          >
            计数清零
          </Button>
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
            解析错误 <b className={parseErrors ? 'text-destructive' : ''}>{parseErrors}</b>
          </span>
          <span>
            CRC <b className={crcErrors ? 'text-destructive' : ''}>{crcErrors}</b>
          </span>
          <span>
            丢失采样 <b className={droppedSamples ? 'text-destructive' : ''}>{droppedSamples}</b>
          </span>
          <span>
            缓冲{' '}
            <b>
              {(memoryBudgetUsedBytes / 1048576).toFixed(1)}/{memoryBudgetLimitBytes / 1048576}M
            </b>
          </span>
        </div>
        <Progress max={memoryBudgetLimitBytes} value={memoryBudgetUsedBytes} />
      </RailSection>

      {source !== 'replay' && <ProtocolOptions />}

      {!runtime.readOnly && (
        <RailSection>
          <h3>
            <SlidersHorizontal aria-hidden="true" />
            <span>请求控制</span>
          </h3>
          <div className="poll-grid">
            <label htmlFor="sf-frame-delay" className="truncate text-muted-foreground">
              帧间隔 (ms)
            </label>
            <Input
              id="sf-frame-delay"
              density="xs"
              type="number"
              min="0"
              max="5000"
              defaultValue={runtime.interFrameDelayMs}
              key={source}
              onChange={(e) => {
                runtime.interFrameDelayMs = Math.min(5000, Math.max(0, +e.target.value));
              }}
            />
            <Button
              size="xs"
              disabled={!connected || runtime.readOnly || !runtime.readable || runtime.probing}
              title={!runtime.readable ? '当前配置没有可查询参数' : undefined}
              onClick={pollAll}
            >
              <RefreshCw aria-hidden="true" />
              全部读取
            </Button>
            <PollControls />
          </div>
        </RailSection>
      )}

      <RecordControls key={source} />
    </Rail>
  );
}
