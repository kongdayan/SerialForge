import { useState } from 'react';
import { Modal } from '../Modal';
import { useBench, useRefresh } from '../../stores/workbench';
import {
  activeShare,
  defaultDisclosure,
  startShare,
  type Duration,
} from '../../core/tailcat/TailcatShareHost';
import { OFFLINE_MESSAGE } from '../../core/tailcat/TailcatWorkerClient';

export function remaining(end: number) {
  const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
const policies = [
  ['metrics', '测点监控数值表'],
  ['waveforms', '实时示波器波形 (高速流自适应 1 kHz 降采样)'],
  ['sanitizedTerminal', '脱敏终端文本日志 (仅完整解码帧并过滤常见密钥字段)'],
] as const;

export function LiveShareModal({ close }: { close: () => void }) {
  const { index, runtime } = useBench();
  const [draft, setDraft] = useState(defaultDisclosure);
  const [duration, setDuration] = useState<Duration>(30);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useRefresh(150);
  const share = activeShare;
  const policy = share?.disclosure ?? draft;
  const slot = (share?.slotIndex ?? index) + 1;
  const live = share?.stage === 'active';
  async function start() {
    setError('');
    setCopied(false);
    try {
      await startShare({ slotIndex: index, runtime, disclosure: draft, duration });
      setDraft(defaultDisclosure);
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法开启分享');
    }
  }
  return (
    <Modal title="实时分享" close={close}>
      <div className="tc-dialog">
        {__SERIALFORGE_SINGLEFILE__ ? (
          <p role="alert">{OFFLINE_MESSAGE}</p>
        ) : (
          <>
            <div className="row">
              <b className="pill font-mono">S{slot}</b>
              <strong>
                {share ? '已绑定源' : '当前选定源'}　会话 {slot} ·{' '}
                {share?.transportLabel ?? runtime.transport.label}
              </strong>
              <span className="spacer" />
              <label className="row">
                有效期
                <select
                  value={share?.duration ?? duration}
                  disabled={!!share}
                  onChange={(e) => setDuration(+e.target.value as Duration)}
                >
                  {[10, 30, 60].map((n) => (
                    <option key={n} value={n}>
                      {n} 分钟
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <fieldset className="tc-policies">
              <legend>允许观众查看</legend>
              {policies.map(([key, title]) => (
                <label className="row" key={key}>
                  <input
                    type="checkbox"
                    checked={policy[key]}
                    disabled={!!share && !live}
                    onChange={(e) => {
                      const next = { ...policy, [key]: e.target.checked };
                      if (share) share.setDisclosure(next);
                      else setDraft(next);
                    }}
                  />
                  {title}
                </label>
              ))}
              <p className="text-amber">
                持有链接即可查看。过滤无法识别所有敏感内容，停止分享也无法撤回观众已保存的数据。
              </p>
            </fieldset>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {!share ? (
              <div className="row">
                {runtime.state !== 'connected' && <span>请先连接当前会话</span>}
                <span className="spacer" />
                <button className="primary" disabled={runtime.state !== 'connected'} onClick={start}>
                  开启加密分享
                </button>
              </div>
            ) : live ? (
              <>
                <div className="row">
                  <input
                    className="font-mono grow"
                    aria-label="分享链接"
                    readOnly
                    value={share.url}
                    onFocus={(e) => e.target.select()}
                  />
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(share.url);
                        setCopied(true);
                        setError('');
                      } catch {
                        setError('剪贴板不可用，请选中链接手动复制');
                      }
                    }}
                  >
                    {copied ? '已复制' : '复制分享链接'}
                  </button>
                </div>
                <div className="row font-mono">
                  <b className="connected">在线观众 {share.online} / 3</b>
                  <span>TX {share.txBytes.toLocaleString()} B</span>
                  <span className="spacer" />
                  剩余有效时间 {remaining(share.expiresAtMs)}
                </div>
                <div className="monitor">
                  <table>
                    <thead>
                      <tr>
                        <th>节点指纹</th>
                        <th>已发送字节</th>
                        <th>状态</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from(share.viewers.values(), (v) => (
                        <tr key={v.id}>
                          <td className="font-mono">{v.peer}</td>
                          <td>{v.sent}</td>
                          <td>{!v.ready ? '等待握手' : v.gap ? '等待额度' : '在线'}</td>
                          <td>
                            <button onClick={() => share.remove(v.id, true)}>移除并封禁</button>
                          </td>
                        </tr>
                      ))}
                      {!share.viewers.size && (
                        <tr>
                          <td colSpan={4}>等待观众接入</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="row">
                  <small>封禁仅对当前节点密钥生效。链接泄露时请立即停止分享。</small>
                  <span className="spacer" />
                  <button className="unplug" onClick={() => share.stopShare()}>
                    停止并销毁链接
                  </button>
                </div>
              </>
            ) : (
              <div className="row" role="status">
                {share.stage === 'loading'
                  ? '正在加载 Tailcat WASM 加密引擎...'
                  : '正在连接官方 DERP 中继...'}
                <span className="spacer" />
                <button onClick={() => share.stopShare()}>取消</button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
