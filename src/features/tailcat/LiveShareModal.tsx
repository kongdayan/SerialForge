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
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { FieldSet } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableViewport,
} from '../../components/ui/table';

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
              <Badge mono>S{slot}</Badge>
              <strong>
                {share ? '已绑定源' : '当前选定源'}　会话 {slot} ·{' '}
                {share?.transportLabel ?? runtime.transport.label}
              </strong>
              <span className="spacer" />
              <label className="row text-muted-foreground">
                有效期
                <NativeSelect
                  density="sm"
                  width="auto"
                  value={share?.duration ?? duration}
                  disabled={!!share}
                  onChange={(e) => setDuration(+e.target.value as Duration)}
                >
                  {[10, 30, 60].map((n) => (
                    <option key={n} value={n}>
                      {n} 分钟
                    </option>
                  ))}
                </NativeSelect>
              </label>
            </div>
            <FieldSet className="tc-policies">
              <legend>允许观众查看</legend>
              {policies.map(([key, title]) => (
                <CheckboxField key={key}>
                  <Checkbox
                    checked={policy[key]}
                    disabled={!!share && !live}
                    onChange={(e) => {
                      const next = { ...policy, [key]: e.target.checked };
                      if (share) share.setDisclosure(next);
                      else setDraft(next);
                    }}
                  />
                  {title}
                </CheckboxField>
              ))}
              <p className="text-warning">
                持有链接即可查看。过滤无法识别所有敏感内容，停止分享也无法撤回观众已保存的数据。
              </p>
            </FieldSet>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            {!share ? (
              <div className="row">
                {runtime.state !== 'connected' && <span className="text-muted-foreground">请先连接当前会话</span>}
                <span className="spacer" />
                <Button variant="default" disabled={runtime.state !== 'connected'} onClick={start}>
                  开启加密分享
                </Button>
              </div>
            ) : live ? (
              <>
                <div className="row">
                  <Input
                    className="grow"
                    aria-label="分享链接"
                    readOnly
                    value={share.url}
                    onFocus={(e) => e.target.select()}
                  />
                  <Button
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
                  </Button>
                </div>
                <div className="row font-mono">
                  <b className="text-success">在线观众 {share.online} / 3</b>
                  <span>TX {share.txBytes.toLocaleString()} B</span>
                  <span className="spacer" />
                  <span>剩余有效时间 {remaining(share.expiresAtMs)}</span>
                </div>
                <TableViewport>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>节点指纹</TableHead>
                        <TableHead>已发送字节</TableHead>
                        <TableHead>状态</TableHead>
                        <TableHead>操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Array.from(share.viewers.values(), (v) => (
                        <TableRow key={v.id}>
                          <TableCell className="font-mono">{v.peer}</TableCell>
                          <TableCell numeric>{v.sent}</TableCell>
                          <TableCell>{!v.ready ? '等待握手' : v.gap ? '等待额度' : '在线'}</TableCell>
                          <TableCell>
                            <Button size="xs" onClick={() => share.remove(v.id, true)}>
                              移除并封禁
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {!share.viewers.size && (
                        <TableRow>
                          <TableCell colSpan={4} className="text-muted-foreground">
                            等待观众接入
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableViewport>
                <div className="row">
                  <small className="text-muted-foreground">
                    封禁仅对当前节点密钥生效。链接泄露时请立即停止分享。
                  </small>
                  <span className="spacer" />
                  <Button variant="destructive-outline" onClick={() => share.stopShare()}>
                    停止并销毁链接
                  </Button>
                </div>
              </>
            ) : (
              <div className="row" role="status">
                <span>
                  {share.stage === 'loading'
                    ? '正在加载 Tailcat WASM 加密引擎...'
                    : '正在连接官方 DERP 中继...'}
                </span>
                <span className="spacer" />
                <Button onClick={() => share.stopShare()}>取消</Button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
