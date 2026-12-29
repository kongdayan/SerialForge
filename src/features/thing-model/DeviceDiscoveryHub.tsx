import { useState } from 'react';
import { agentOwner, requireOwner } from '../../core/extractor/SampleSnapshot';
import {
  assignedProfile,
  assignHardwareProfile,
  hardwareProfiles,
  deleteHardwareProfile,
  saveHardwareProfile,
} from '../../profiles/hardwareProfileStore';
import { genericSerialProfile } from '../../profiles/builtin/genericSerialProfile';
import { parseProfile } from '../../profiles/urlCodec';
import { importProfile, notify, patchProfileItems, update, useBench } from '../../stores/workbench';
import type { OpenThingProfile } from '../../profiles/schema/openThingSchema';
import { CommandDiscoveryModal } from './CommandDiscoveryModal';
import { DeviceItemEditorModal } from './DeviceItemEditorModal';
import { ProbeConfirmationModal } from './ProbeConfirmationModal';
import { Toolbar } from '../../components/layout/workbench-shell';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { Dialog, DialogBody } from '../../components/ui/dialog';
import { FileButton } from '../../components/ui/file-button';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Alert } from '../../components/ui/alert';
import { Separator } from '../../components/ui/separator';

export function SharedProfileBanner() {
  const { pendingSharedProfile: shared, source, runtime } = useBench();
  if (!shared) return null;
  return (
    <Alert variant="info" className="flex-wrap">
      已载入共享配置 · {shared.name} · {shared.attributes.length} 参数 / {shared.actions.length} 动作 ·{' '}
      {shared.dialect} / {shared.eol}
      {source !== 'simulator' && source !== 'replay' ? (
        <Button
          disabled={runtime.state !== 'disconnected'}
          title="请在断开时应用"
          onClick={() => {
            try {
              importProfile(shared, 'shared');
              update({ pendingSharedProfile: undefined });
            } catch (e) {
              update({ error: String(e) });
            }
          }}
        >
          应用共享配置到当前串口设备
        </Button>
      ) : (
        <span>切换到硬件来源后可应用</span>
      )}
      <Button onClick={() => update({ pendingSharedProfile: undefined })}>忽略</Button>
    </Alert>
  );
}
export function DeviceDiscoveryHub() {
  const { profile, runtime, source, pendingSharedProfile: shared } = useBench();
  const [panel, open] = useState('');
  const [names, refresh] = useState(hardwareProfiles);
  const [name, setName] = useState(''),
    [id, pick] = useState('');
  const [error, fail] = useState(''),
    [remove, ask] = useState(false);
  const [incoming, preview] = useState<OpenThingProfile>();
  const [assignment, assign] = useState(() => assignedProfile(source)?.id);
  const close = () => {
    open('');
    fail('');
    preview(undefined);
  };
  const idle = runtime.state === 'disconnected';
  const empty = !profile.actions.length && !profile.attributes.length && !runtime.bindings.length;
  const entries = names.filter((p) => p.source === source);
  const current = entries.find((p) => p.id === id);
  function attempt(fn: () => void) {
    try {
      fail('');
      fn();
    } catch (e) {
      fail(String(e));
    }
  }
  function saved(ok: boolean) {
    refresh(hardwareProfiles());
    ask(false);
    if (!ok) fail('存储不可用，仅本页生效');
    else notify('设备配置已更新');
  }
  function applyShared() {
    attempt(() => {
      importProfile(shared!, 'shared');
      update({ pendingSharedProfile: undefined });
      close();
    });
  }
  const choices = (
    <div className="space-y-3">
      {empty && panel !== 'choose' && (
        <>
          <h3>当前设备尚未建立参数与指令表</h3>
          <p className="text-muted-foreground">
            串口只负责传输数据。请依据日志或固件手册添加指令，仅上报字段不会发送查询。
          </p>
        </>
      )}
      <div className="m9-grid">
        <Button variant="accent" onClick={() => open('logs')}>
          ✨ 从收发日志推导
        </Button>
        <Button onClick={() => open('library')}>📚 从 AT 模组库导入</Button>
        <Button onClick={() => open('manual')}>➕ 手动新增参数 / 动作 / 仅上报字段</Button>
        <Button onClick={() => open('import')}>📂 导入配置 / 共享配置 / 载入演示模板</Button>
      </div>
      <Separator />
      <div className="row flex-wrap">
        <Button onClick={() => open('probe')}>🔍 主动查询设备能力（需发送指令）</Button>
        <span className="text-warning">会向设备发送数据，需单独确认</span>
      </div>
    </div>
  );
  return (
    <>
      <Toolbar>
        <Badge tone="info">
          {runtime.origin === 'builtin-demo'
            ? '演示模板'
            : runtime.origin === 'blank'
              ? '协议未确认'
              : profile.name}
        </Badge>
        <Button size="xs" variant="accent" onClick={() => open('choose')}>
          + 新增 / 发现指令
        </Button>
        <NativeSelect
          width="auto"
          density="xs"
          aria-label="具名硬件配置"
          value={id}
          onChange={(e) => {
            pick(e.target.value);
            ask(false);
          }}
        >
          <option value="">选择已保存配置</option>
          {entries.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
        <Button
          size="xs"
          disabled={!idle || !current}
          title="断开后载入"
          onClick={() =>
            attempt(() => importProfile(current!.profile, 'saved', current!.bindings, current!.rules))
          }
        >
          载入
        </Button>
        {current && (
          <>
            <CheckboxField>
              <Checkbox
                checked={assignment === id}
                onChange={(e) =>
                  attempt(() => {
                    const value = e.target.checked ? id : '';
                    assignHardwareProfile(source, value);
                    assign(value);
                  })
                }
              />
              此来源默认载入
            </CheckboxField>
            <Button
              size="xs"
              onClick={() =>
                attempt(() => {
                  if (!remove) return ask(true);
                  saved(deleteHardwareProfile(id));
                  pick('');
                })
              }
            >
              {remove ? '确认删除配置' : '删除配置'}
            </Button>
          </>
        )}
        <Input
          className="w-36"
          density="xs"
          placeholder="设备配置名称"
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          size="xs"
          disabled={!name.trim()}
          onClick={() =>
            attempt(() => {
              if (source === 'simulator' || source === 'replay') return;
              const title = name.trim();
              if (entries.some((p) => p.name === title)) throw Error('名称已存在，请使用新的名称');
              const id = crypto.randomUUID?.() ?? 'device-' + Date.now();
              const rules = runtime.extractor
                .rules()
                .filter((r) => runtime.bindings.some((b) => b.ruleId === r.id));
              if (runtime.bindings.some((b) => !rules.some((r) => r.id === b.ruleId)))
                throw Error('请先重新关联已移除的测点');
              saved(
                saveHardwareProfile({
                  id,
                  name: title,
                  source,
                  profile: { ...profile, name: title },
                  bindings: runtime.bindings,
                  rules,
                  updatedAt: Date.now(),
                }),
              );
              pick(id);
              setName('');
            })
          }
        >
          保存为新配置
        </Button>
      </Toolbar>
      <SharedProfileBanner />
      {error && !panel && <Alert>{error}</Alert>}
      {empty && <div className="param-table p-4">{choices}</div>}
      {panel === 'choose' && (
        <Dialog title="新增 / 发现指令" onClose={close}>
          <DialogBody>{choices}</DialogBody>
        </Dialog>
      )}
      {(panel === 'logs' || panel === 'library') && (
        <CommandDiscoveryModal library={panel === 'library'} close={close} />
      )}
      {panel === 'manual' && <DeviceItemEditorModal close={close} />}
      {panel === 'probe' && <ProbeConfirmationModal close={close} />}
      {panel === 'import' && (
        <Dialog title="导入配置" onClose={close}>
          <DialogBody className="space-y-3">
            <p>完整替换前请断开设备。合并只追加参数与动作，保留当前通道和协议。</p>
            <div className="row flex-wrap">
              <FileButton
                accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const owner = agentOwner(useBench.getState());
                  try {
                    if (file.size > 131072) throw Error('配置超过 128 KiB');
                    const data = parseProfile(await file.text());
                    requireOwner(owner, useBench.getState());
                    preview(data);
                    fail('');
                  } catch (e) {
                    fail(String(e));
                  }
                }}
              >
                导入 JSON 配置
              </FileButton>
              {shared && (
                <Button disabled={!idle} onClick={applyShared}>
                  应用共享配置到当前串口设备
                </Button>
              )}
              <Button
                disabled={!idle}
                onClick={() =>
                  attempt(() => {
                    importProfile(genericSerialProfile, 'builtin-demo');
                    close();
                  })
                }
              >
                载入通用演示模板
              </Button>
              <Badge tone="warning">演示模板</Badge>
            </div>
            {!shared && <p className="text-muted-foreground">打开 #profile= 共享链接后可应用到指定设备。</p>}
            {incoming && (
              <>
                <p>
                  {incoming.name} · {incoming.attributes.length} 参数 / {incoming.actions.length} 动作 ·{' '}
                  {profile.dialect} / {profile.eol} → {incoming.dialect} / {incoming.eol}
                </p>
                <div className="row">
                  <Button
                    disabled={
                      incoming.dialect !== profile.dialect ||
                      incoming.eol !== profile.eol ||
                      incoming.encoding !== profile.encoding
                    }
                    onClick={() =>
                      attempt(() => {
                        patchProfileItems({
                          attributes: [...profile.attributes, ...incoming.attributes],
                          actions: [...profile.actions, ...incoming.actions],
                        });
                        close();
                      })
                    }
                  >
                    合并
                  </Button>
                  <Button
                    disabled={!idle}
                    onClick={() =>
                      attempt(() => {
                        importProfile(incoming);
                        close();
                      })
                    }
                  >
                    替换当前配置
                  </Button>
                </div>
              </>
            )}
            {error && <Alert>{error}</Alert>}
          </DialogBody>
        </Dialog>
      )}
    </>
  );
}
