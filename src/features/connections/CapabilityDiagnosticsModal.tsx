import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { useBench } from '../../stores/workbench';
import { Modal } from '../Modal';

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
    runtime.usingWorker ? 'Worker / Transferable' : '主线程解码',
    'Canvas2D',
    '内存录制',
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
      <section className="rail-block">
        <dl className="grid gap-2">
          {report.map(([name, value]) => (
            <div key={name} className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted">{name}</dt>
              <dd
                className={
                  'text-right ' + (value === '可用' ? 'text-emerald' : value === '不可用' ? 'text-amber' : '')
                }
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <button
          className="accent"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(report.map((row) => row.join(' · ')).join('\n'));
              setCopy('已复制');
            } catch {
              setCopy('复制失败，请检查剪贴板权限');
            }
          }}
        >
          <Copy />
          复制诊断信息
        </button>
        {copy && <span role="status">{copy}</span>}
      </section>
    </Modal>
  );
}
