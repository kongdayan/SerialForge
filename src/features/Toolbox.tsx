import { useState } from 'react';
import { Cpu, Wifi, Scale, ClipboardCheck, ScanLine, Wrench } from 'lucide-react';
import { useBench, useRefresh } from '../stores/workbench';
import { CalibrationButton } from './calibration/WeightCalibrationWizardModal';
import { FactoryQcModal } from './automation/FactoryQcModal';
import { EspFlasherDrawer } from './esp/EspFlasherDrawer';
import { ImprovWifiModal } from './esp/ImprovWifiModal';
import { CapabilityDiagnosticsModal } from './connections/CapabilityDiagnosticsModal';

export function Toolbox() {
  const { runtime, source } = useBench();
  useRefresh();
  const [tool, setTool] = useState('');
  const close = () => setTool('');
  const connected = runtime.state === 'connected';
  const ready = connected && !runtime.readOnly;
  const tools = [
    [
      'flash',
      Cpu,
      'ESP32 固件烧录',
      '选择固件与写入地址，烧录完成后恢复串口监视。',
      '固件烧录',
      connected && (source === 'serial' || source === 'simulator'),
    ],
    [
      'wifi',
      Wifi,
      '无线网络配置',
      '通过 Improv Serial 或蓝牙扫描网络并配置设备。',
      'Improv Wi-Fi',
      source !== 'replay',
    ],
    ['calibrate', Scale, '称重校准', '空载去皮，放置标准砝码，写入并验证 W1 / W2。', '', ready],
    ['qc', ClipboardCheck, '出厂检测', '按测试步骤执行设备检查，导出质检报告。', '出厂质检', ready],
    ['diagnostics', ScanLine, '运行环境', '检查硬件接口、浏览器支持情况与当前运行模式。', '能力诊断', true],
  ] as const;
  return (
    <section className="pane toolbox">
      <h2>
        <Wrench />
        工程工具
        <span className="spacer" />
        <small className="text-muted">{runtime.transport.label}</small>
      </h2>
      <div className="overflow-auto">
        {tools.map(([key, Icon, name, description, button, enabled]) => (
          <article key={key}>
            <Icon />
            <div>
              <h3>{name}</h3>
              <p>{description}</p>
            </div>
            {key === 'calibrate' ? (
              <CalibrationButton />
            ) : (
              <button disabled={!enabled} onClick={() => setTool(key)}>
                {button}
              </button>
            )}
          </article>
        ))}
        {!ready && (
          <p className="p-4 text-muted">连接可写设备后可进行校准和质检。固件烧录支持物理串口及内置仿真源。</p>
        )}
      </div>
      {tool === 'flash' && <EspFlasherDrawer close={close} />}
      {tool === 'wifi' && <ImprovWifiModal close={close} />}
      {tool === 'qc' && <FactoryQcModal close={close} />}
      {tool === 'diagnostics' && <CapabilityDiagnosticsModal close={close} />}
    </section>
  );
}
