import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { useBench, sessionAt, useRefresh } from '../../stores/workbench';
import { Modal } from '../Modal';
import { siteCoiServiceWorkerPath } from '../../lib/routes';
import { DialogBody } from '../../components/ui/dialog';
import { Button } from '../../components/ui/button';

export function isolationIdle() {
  for (let i = 0; i < useBench.getState().count; i++) {
    const slot = sessionAt(i)?.slot;
    if (
      !slot ||
      Object.values(slot.runtimes).some((r) => r.state !== 'disconnected' || r.recorder.busy)
    )
      return false;
  }
  return true;
}

function detect() {
  const ua = navigator.userAgent;
  const android = /Android/i.test(ua);
  const safari =
    /iPhone|iPad|iPod/i.test(ua) || (/Safari/i.test(ua) && !/Chrome|Chromium|Edg|Android/i.test(ua));
  const serial = !!navigator.serial?.requestPort;
  const usb = !!navigator.usb?.requestDevice;
  const ble = !!navigator.bluetooth?.requestDevice;
  const ws = typeof WebSocket !== 'undefined';
  const available = [serial && 'Web Serial', usb && 'WebUSB', ble && 'BLE', ws && 'WSS Bridge'].filter(
    Boolean,
  );
  let webgl = false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    webgl = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    /* Disabled by browser policy. */
  }
  return {
    recommendation: android
      ? 'Android · Web Serial → WebUSB → BLE'
      : safari
        ? 'Safari · WSS Bridge'
        : 'Desktop · Web Serial',
    available: available.join(' → ') || '仿真器 / Replay',
    flags: {
      'Secure Context': !!globalThis.isSecureContext,
      'Web Serial': serial,
      WebUSB: usb,
      'Web Bluetooth': ble,
      WebSocket: ws,
      'BYOB Stream Reader': typeof ReadableStreamBYOBReader !== 'undefined',
      'Cross-Origin Isolated': !!globalThis.crossOriginIsolated,
      SharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
      WebGL2: webgl,
      OffscreenCanvas: typeof OffscreenCanvas !== 'undefined',
      'OPFS Storage': !!navigator.storage?.getDirectory,
    },
  };
}

export function CapabilityDiagnosticsModal({ close }: { close: () => void }) {
  const {
    runtime,
    slot: {
      transports: { serial },
    },
  } = useBench();
  useRefresh(250);
  const [isolation, setIsolation] = useState('');
  const [info] = useState(detect);
  const [ports, setPorts] = useState('—');
  const [copy, setCopy] = useState('');

  useEffect(() => {
    let active = true;
    navigator.serial?.getPorts?.().then(
      (list) => {
        if (active) setPorts(String(list.length));
      },
      () => {
        if (active) setPorts('无访问权限');
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const path = [
    runtime.transport.label,
    runtime.transport === serial &&
      (serial.usingByob ? 'BYOB' : serial.state === 'connected' ? '默认 Reader' : '未连接'),
    runtime.usingSharedMemory
      ? 'SAB 共享内存'
      : runtime.usingWorker
        ? 'Worker / Transferable'
        : '主线程解码 · Transferable 基线',
    runtime.scopeBackend,
    runtime.recorder.usingOPFS ? 'OPFS 分段写盘' : '内存录制',
  ]
    .filter(Boolean)
    .join(' · ');

  const rows = Object.entries(info.flags).map(([name, ok]) => [name, ok ? '可用' : '不可用']);
  const report = [
    ...rows,
    ['已授权串口', ports],
    ['推荐路径', info.recommendation],
    ['当前可用', info.available],
    ['Active Fallback Path', path],
  ];

  return (
    <Modal title="硬件与运行时能力诊断" compact close={close}>
      <DialogBody className="grid gap-3">
        <dl className="grid gap-2">
          {report.map(([name, value]) => (
            <div key={name} className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">{name}</dt>
              <dd
                className={
                  'text-right ' +
                  (value === '可用' ? 'text-success' : value === '不可用' ? 'text-warning' : '')
                }
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <Button
          variant="accent"
          size="sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(report.map((row) => row.join(' · ')).join('\n'));
              setCopy('已复制');
            } catch {
              setCopy('复制失败，请检查剪贴板权限');
            }
          }}
        >
          <Copy aria-hidden="true" />
          复制诊断信息
        </Button>
        {!globalThis.crossOriginIsolated && (
          <>
            <Button
              size="sm"
              disabled={
                !isolationIdle() || !navigator.serviceWorker || location.protocol === 'file:' || !!isolation
              }
              onClick={async () => {
                if (!isolationIdle()) return;
                setIsolation('注册中…');
                try {
                  await navigator.serviceWorker.register(siteCoiServiceWorkerPath(location));
                  setIsolation('已注册，请在会话空闲时手动刷新页面');
                } catch (e) {
                  setIsolation(String(e));
                }
              }}
            >
              启用跨源隔离 (SAB 极速模式)
            </Button>
            <small className="text-muted-foreground">
              {isolation || '需断开所有会话并停止录制，仅支持 HTTPS 或 localhost'}
            </small>
          </>
        )}
        {copy && <span role="status">{copy}</span>}
      </DialogBody>
    </Modal>
  );
}
