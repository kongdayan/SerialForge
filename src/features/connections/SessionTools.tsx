import { ArchiveBrowser } from './ArchiveBrowser';
import { remainingStorage } from '../../core/recording/SessionRecorder';
import { useState, useEffect } from 'react';
import { Circle, FileDown, FolderOpen, Play, Pause, StepForward } from 'lucide-react';
import {
  autoPoll,
  configure,
  importProfile,
  loadReplay,
  notify,
  run,
  setDemux,
  update,
  useBench,
} from '../../stores/workbench';
import { demoCapture, speeds, type Faults } from '../../core/transport/replay/ReplayTransport';
import { exportCapture, parseCapture, telemetryCsv } from '../../core/recording/SessionRecorder';
import { cleanProfile, encodeProfileHash, parseProfile } from '../../profiles/urlCodec';
import type { Encoding } from '../../core/protocol/encoding/textCodec';
import { download, readFile } from '../files';
import { RailSection } from '../../components/layout/workbench-shell';
import { Button } from '../../components/ui/button';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { Field, FieldSet } from '../../components/ui/field';
import { FileButton } from '../../components/ui/file-button';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';

export function PollControls() {
  const { runtime } = useBench();
  const [interval, setIntervalMs] = useState(useBench.getState().pollInterval);
  return (
    <>
      <CheckboxField>
        <Checkbox
          title={!runtime.readable ? '当前配置没有可查询参数' : undefined}
          disabled={runtime.readOnly || runtime.state !== 'connected' || !runtime.readable || runtime.probing}
          checked={runtime.polling}
          onChange={(e) => autoPoll(interval, e.target.checked)}
        />
        自动轮询
      </CheckboxField>
      <Input
        density="xs"
        aria-label="轮询间隔 (ms)"
        type="number"
        min={250}
        max={10000}
        step={250}
        value={interval || ''}
        onChange={(e) => setIntervalMs(+e.target.value)}
        onBlur={() => {
          const ms = Math.min(10000, Math.max(250, interval));
          setIntervalMs(ms);
          autoPoll(ms, runtime.polling);
        }}
      />
      <span className="text-muted-foreground poll-unit">间隔 ms</span>
    </>
  );
}

export function ProtocolOptions() {
  const { profile, runtime, source } = useBench();
  const [link, setLink] = useState('');
  const idle = runtime.state === 'disconnected';
  const mode = profile.enabledDemuxers.includes('justfloat')
    ? 'justfloat'
    : profile.enabledDemuxers.includes('firewater')
      ? 'firewater'
      : 'line';
  return (
    <RailSection>
      <h3>协议与解码</h3>
      <Field layout="rail">
        <span>文本编码</span>
        <NativeSelect
          density="xs"
          value={profile.encoding}
          disabled={!idle || runtime.recorder.active}
          onChange={(e) => configure({ profile: { ...profile, encoding: e.target.value as Encoding } })}
        >
          {['utf-8', 'ascii', 'gbk'].map((x) => (
            <option key={x} value={x}>
              {x.toUpperCase()}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field layout="rail">
        <span>数据格式</span>
        <NativeSelect
          density="xs"
          disabled={(!idle && source !== 'simulator') || runtime.recorder.active}
          value={mode}
          onChange={(e) => setDemux(e.target.value as typeof mode)}
        >
          <option value="line">文本 / NDJSON</option>
          <option value="firewater">VOFA+ FireWater</option>
          <option value="justfloat">VOFA+ JustFloat · 4 通道</option>
        </NativeSelect>
      </Field>
      {source === 'simulator' && (
        <CheckboxField>
          <Checkbox
            disabled={runtime.recorder.active}
            checked={mode === 'justfloat'}
            onChange={(e) => setDemux(e.target.checked ? 'justfloat' : 'line')}
          />
          50 kHz JustFloat 高速压测模式
        </CheckboxField>
      )}
      {mode === 'justfloat' && <small className="text-warning">二进制接收模式 · 已禁用发送</small>}
      <div className="rail-actions-3">
        <FileButton
          size="xs"
          title={!idle ? '断开连接后可导入配置' : '导入 JSON 配置'}
          disabled={!idle}
          accept=".json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file)
              void run(async () => {
                const input = parseProfile(await readFile(file, 131072));
                if (useBench.getState().runtime === runtime) importProfile(input);
              });
          }}
        >
          <FolderOpen aria-hidden="true" />
          导入配置
        </FileButton>
        <Button
          size="xs"
          onClick={() =>
            run(async () => download('profile.json', JSON.stringify(cleanProfile(profile), null, 2)))
          }
        >
          <FileDown aria-hidden="true" />
          导出配置
        </Button>
        <Button
          size="xs"
          title="复制压缩配置分享链接"
          onClick={() =>
            run(async () => {
              const url = location.href.split('#')[0] + (await encodeProfileHash(profile));
              setLink(url);
              await navigator.clipboard?.writeText(url);
              notify('已复制配置分享链接');
            })
          }
        >
          复制配置链接
        </Button>
      </div>
      {link && (
        <Input density="xs" aria-label="配置链接" readOnly value={link} onFocus={(e) => e.target.select()} />
      )}
    </RailSection>
  );
}

export function RecordControls() {
  const { runtime, profile, capture, source } = useBench();
  const recorder = runtime.recorder;
  const [estimate, setEstimate] = useState<number>();
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    void remainingStorage().then(setEstimate);
  }, [runtime]);
  const remaining = recorder.active ? recorder.available : estimate;
  const speed = runtime.metrics.rxBytesPerSec + runtime.metrics.txBytesPerSec;
  const [raw, setRaw] = useState(false);
  return (
    <RailSection>
      <h3>
        <Circle className={recorder.active ? 'text-destructive' : ''} aria-hidden="true" />
        <span>会话录制</span>
        <span className="spacer" />
        {remaining != null && (
          <small
            className={
              (remaining < 32 * 1024 ** 2 ? 'text-warning' : 'text-muted-foreground') + ' font-normal'
            }
          >
            {(remaining / 1024 ** 2).toFixed(0)} MiB
            {speed > 0 && ' · ' + Math.floor(remaining / speed / 60) + 'm'}
          </small>
        )}
      </h3>
      {source !== 'replay' && (
        <CheckboxField>
          <Checkbox
            disabled={recorder.active}
            checked={raw}
            onChange={(e) =>
              setRaw(e.target.checked && window.confirm('原始录制可能包含密码等敏感数据。确认保留原始字节？'))
            }
          />
          原始字节（含敏感数据）
        </CheckboxField>
      )}
      <div className="row rail-tight-row">
        {source !== 'replay' && (
          <Button
            size="xs"
            variant={recorder.active ? 'destructive-outline' : 'secondary'}
            disabled={checking || (!recorder.active && (recorder.busy || runtime.state !== 'connected'))}
            className="grow"
            onClick={() =>
              run(async () => {
                if (recorder.active) recorder.stop();
                else {
                  const epoch = runtime.sessionEpoch;
                  setChecking(true);
                  const available = await remainingStorage();
                  setChecking(false);
                  if (
                    runtime !== useBench.getState().runtime ||
                    runtime.state !== 'connected' ||
                    runtime.sessionEpoch !== epoch
                  )
                    return;
                  recorder.start(profile, raw ? 'raw' : 'redacted', available);
                  runtime.timeline('connect', '开始录制 · ' + runtime.transport.label);
                  if (source === 'serial')
                    runtime.timeline('baud', useBench.getState().settings.baudRate + ' baud');
                  update({ capture: recorder.capture });
                }
              })
            }
          >
            {recorder.active ? '停止录制' : raw ? '开始原始录制' : '开始脱敏录制'}
          </Button>
        )}
        <Button
          size="xs"
          className={source === 'replay' ? 'grow' : ''}
          disabled={!runtime.ring.length}
          onClick={() => download('telemetry.csv', telemetryCsv(runtime.ring))}
        >
          导出波形 CSV
        </Button>
      </div>
      {recorder.warning && (
        <small role="alert" className="text-warning">
          {recorder.warning}
        </small>
      )}
      {recorder.archive && (
        <small className="text-primary">
          OPFS · {recorder.archive.slice(12, 20)} · {recorder.count} 包
        </small>
      )}
      {recorder.dropped > 0 && <small className="text-destructive">录制丢弃 {recorder.dropped} 包</small>}
      {capture && (
        <>
          <small className={capture.mode === 'raw' ? 'text-warning' : 'text-muted-foreground'}>
            {capture.mode === 'raw' ? '原始' : '脱敏'} · {capture.packets.length} 包{' '}
            {recorder.full ? ' · 内存导出已达上限' : ''}
          </small>
          <div className="row rail-tight-row flex-wrap">
            {(['sforge.json', 'jsonl', 'csv'] as const).map((f) => (
              <Button
                size="xs"
                className="grow"
                key={f}
                onClick={() => run(async () => download('capture.' + f, exportCapture(capture, f)))}
              >
                .{f}
              </Button>
            ))}
          </div>
        </>
      )}
    </RailSection>
  );
}

const labels: Record<keyof Faults, string> = {
  fragment: '随机拆包 Fragment',
  coalesce: '多帧粘包 Coalesce',
  drop: '5% 丢帧 Drop',
  corrupt: 'CRC/字节污染 Corrupt',
};

export function ReplayControls() {
  const {
    runtime,
    capture,
    slot: {
      transports: { replay },
    },
  } = useBench();
  const idle = runtime.state === 'disconnected';
  return (
    <div className="space-y-2">
      <div className="row">
        <Button size="xs" disabled={!idle} onClick={() => loadReplay(demoCapture)}>
          内置演示
        </Button>
        <Button
          size="xs"
          className="grow"
          disabled={!idle || !capture}
          onClick={() => capture && loadReplay(capture)}
        >
          最近录制
        </Button>
      </div>
      <FileButton
        size="xs"
        disabled={!idle}
        accept=".json"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f)
            void run(async () => {
              const input = parseCapture(await readFile(f, 24 * 1024 * 1024));
              if (useBench.getState().runtime === runtime) loadReplay(input);
            });
        }}
      >
        <FolderOpen aria-hidden="true" />
        导入 .sforge.json
      </FileButton>
      <ArchiveBrowser />
      <p className="text-warning">
        只读 ·{' '}
        {replay.capture === demoCapture ? '内置演示' : replay.capture === capture ? '最近录制' : '导入文件'} ·{' '}
        {replay.capture.packets.length} 包
      </p>
      <FieldSet className="row" disabled={runtime.state !== 'connected'}>
        <Button size="xs" onClick={() => (replay.playing ? replay.pause() : replay.play())}>
          {replay.playing ? (
            <>
              <Pause aria-hidden="true" />
              暂停
            </>
          ) : (
            <>
              <Play aria-hidden="true" />
              播放
            </>
          )}
        </Button>
        <Button size="xs" onClick={() => replay.step()}>
          <StepForward aria-hidden="true" />
          单帧
        </Button>
        <NativeSelect
          density="xs"
          width="auto"
          aria-label="回放倍速"
          value={replay.speed}
          onChange={(e) => replay.setSpeed(+e.target.value as typeof replay.speed)}
        >
          {speeds.map((n) => (
            <option value={n} key={n}>
              {n}x
            </option>
          ))}
        </NativeSelect>
      </FieldSet>
      {!idle && (
        <p className="font-mono">
          {replay.position} / {replay.length} RX · 丢弃 {replay.dropped}
        </p>
      )}
      {(Object.keys(labels) as (keyof Faults)[]).map((k) => (
        <CheckboxField key={k}>
          <Checkbox
            checked={replay.faults[k]}
            onChange={(e) => {
              replay.faults[k] = e.target.checked;
            }}
          />
          {labels[k]}
        </CheckboxField>
      ))}
    </div>
  );
}
