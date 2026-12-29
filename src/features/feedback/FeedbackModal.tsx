import { useMemo, useState } from 'react';
import { Copy, ExternalLink, Keyboard, Mail, MessageSquareText } from 'lucide-react';
import { notify, useBench } from '../../stores/workbench';
import { getUiTheme } from '../../themes/registry';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { CodeBlock } from '../../components/ui/code-block';
import { Dialog, DialogBody } from '../../components/ui/dialog';
import { Field } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';

export const GITHUB_ISSUES_NEW_URL = 'https://github.com/kongdayan/SerialForge/issues/new';
export const FEEDBACK_EMAIL = 'support@anserlabs.com';

type FeedbackCategory = 'bug' | 'feature' | 'hardware' | 'ux';

const CATEGORIES: Record<
  FeedbackCategory,
  { label: string; ghLabel: string; tag: string; placeholder: string }
> = {
  bug: {
    label: '缺陷反馈',
    ghLabel: 'bug',
    tag: 'Bug',
    placeholder: '请简述触发步骤、预期结果与实际表现（请勿粘贴真实设备密钥或 Token）…',
  },
  feature: {
    label: '功能建议',
    ghLabel: 'enhancement',
    tag: 'Feature',
    placeholder: '希望新增的工作流、协议工具或效率特性，以及你的典型调试场景…',
  },
  hardware: {
    label: '硬件与协议',
    ghLabel: 'hardware',
    tag: 'Hardware',
    placeholder: '希望适配的串口芯片 / 蓝牙模组 AT 指令集 / 传感器协议与示例帧格式…',
  },
  ux: {
    label: '界面与体验',
    ghLabel: 'ui-ux',
    tag: 'UX',
    placeholder: '关于界面布局、主题配色、分辨率适配或操作顺手度的改进建议…',
  },
};

const SHORTCUTS = [
  { keys: '⌘K / Ctrl+K', desc: '打开协议测试与代码生成' },
  { keys: 'Alt+1 ~ 4', desc: '切换终端 / 解析 / 参数 / 示波模块' },
  { keys: 'Alt+B', desc: '折叠或展开左侧配置栏' },
  { keys: 'Alt+D', desc: '快速切换浅色 / 深色模式' },
  { keys: 'Space', desc: '示波器运行 / 冻结单帧' },
  { keys: '↑ / ↓', desc: '终端输入框回溯历史指令' },
] as const;

function collectSafeDiagnostics(params: {
  uiThemeLabel: string;
  themeMode: string;
  resolvedTheme: string;
  source: string;
  state: string;
  baudRate: number;
}): string {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const caps = [
    typeof nav !== 'undefined' && 'serial' in nav ? 'WebSerial' : null,
    typeof nav !== 'undefined' && 'usb' in nav ? 'WebUSB' : null,
    typeof nav !== 'undefined' && 'bluetooth' in nav ? 'WebBluetooth' : null,
    typeof nav !== 'undefined' && 'storage' in nav ? 'OPFS' : null,
    globalThis.crossOriginIsolated ? 'COI' : null,
  ]
    .filter(Boolean)
    .join(', ');
  const viewport =
    typeof window !== 'undefined' ? `${window.innerWidth}×${window.innerHeight}` : 'unknown';

  return [
    `App: SerialForge v2.0.0`,
    `Theme: ${params.uiThemeLabel} (mode=${params.themeMode}, active=${params.resolvedTheme})`,
    `Transport: ${params.source} (${params.state}${params.source === 'serial' || params.source === 'usb' ? `, ${params.baudRate} bps` : ''})`,
    `Capabilities: ${caps || 'none'}`,
    `Viewport: ${viewport}`,
    `UA: ${nav?.userAgent ?? 'unknown'}`,
  ].join('\n');
}

export function buildFeedbackPayload(input: {
  category: FeedbackCategory;
  title: string;
  details: string;
  contact: string;
  includeDiag: boolean;
  diagnostics: string;
}) {
  const meta = CATEGORIES[input.category];
  const cleanTitle = input.title.trim() || `${meta.label}：SerialForge 使用反馈`;
  const subject = `[SerialForge][${meta.tag}] ${cleanTitle}`;
  const cleanDetails = input.details.trim() || '（请在此补充具体说明）';

  const sections = [
    `### 反馈类型\n${meta.label} (${meta.tag})`,
    `### 详细说明\n${cleanDetails}`,
  ];
  if (input.contact.trim()) {
    sections.push(`### 联系方式\n${input.contact.trim()}`);
  }
  if (input.includeDiag) {
    sections.push(`### 脱敏运行环境\n\`\`\`text\n${input.diagnostics}\n\`\`\``);
  }
  const markdownBody = sections.join('\n\n');

  const mailLines = [
    `反馈类型：${meta.label} (${meta.tag})`,
    input.contact.trim() ? `联系方式：${input.contact.trim()}` : '',
    '',
    '详细说明：',
    cleanDetails,
    ...(input.includeDiag ? ['', '--- 脱敏运行环境 ---', input.diagnostics] : []),
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));
  const plainBody = mailLines.join('\r\n');

  const githubUrl =
    `${GITHUB_ISSUES_NEW_URL}?title=${encodeURIComponent(`[${meta.tag}] ${cleanTitle}`)}` +
    `&labels=${encodeURIComponent(meta.ghLabel)}` +
    `&body=${encodeURIComponent(markdownBody)}`;

  const mailtoUrl =
    `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}` +
    `&body=${encodeURIComponent(plainBody)}`;

  return {
    subject,
    markdownBody,
    plainBody,
    githubUrl,
    mailtoUrl,
  };
}

export function FeedbackModal({ onClose }: { onClose: () => void }) {
  const { uiTheme, theme, themeMode, source, runtime, settings } = useBench();
  const [category, setCategory] = useState<FeedbackCategory>('feature');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [contact, setContact] = useState('');
  const [includeDiag, setIncludeDiag] = useState(true);

  const diagnostics = useMemo(
    () =>
      collectSafeDiagnostics({
        uiThemeLabel: getUiTheme(uiTheme).label,
        themeMode,
        resolvedTheme: theme,
        source,
        state: runtime.state,
        baudRate: settings.baudRate,
      }),
    [uiTheme, themeMode, theme, source, runtime.state, settings.baudRate],
  );

  const payload = useMemo(
    () =>
      buildFeedbackPayload({
        category,
        title,
        details,
        contact,
        includeDiag,
        diagnostics,
      }),
    [category, title, details, contact, includeDiag, diagnostics],
  );

  async function copyText(text: string, okMsg: string) {
    try {
      await navigator.clipboard?.writeText(text);
      notify(okMsg);
    } catch {
      notify('当前浏览器环境限制剪贴板写入，请手动选中复制');
    }
  }

  return (
    <Dialog title="意见反馈与快捷键" onClose={onClose}>
      <DialogBody className="sf-feedback-modal">
        <div className="sf-feedback-header">
          <div className="row flex-wrap">
            <MessageSquareText aria-hidden="true" />
            <span>欢迎提交问题、新硬件协议需求或体验建议。支持直接创建 GitHub Issue 或发送邮件至</span>
            <Badge tone="info" mono>
              {FEEDBACK_EMAIL}
            </Badge>
            <Button
              size="xs"
              aria-label="复制反馈邮箱"
              onClick={() => void copyText(FEEDBACK_EMAIL, `已复制邮箱 ${FEEDBACK_EMAIL}`)}
            >
              <Copy aria-hidden="true" />
              复制邮箱
            </Button>
          </div>
        </div>

        <div className="sf-feedback-form">
          <div className="row flex-wrap justify-between">
            <span className="text-muted-foreground">反馈类型</span>
            <ToggleGroup variant="segment" aria-label="反馈类型">
              {(Object.keys(CATEGORIES) as FeedbackCategory[]).map((key) => (
                <ToggleGroupItem
                  key={key}
                  active={category === key}
                  onClick={() => setCategory(key)}
                >
                  {CATEGORIES[key].label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          <Field>
            <span>反馈标题</span>
            <Input
              aria-label="反馈标题"
              placeholder="一句话概括问题或建议，例如：希望增加某款 BLE 模组 AT 指令…"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>

          <Field>
            <span>详细说明</span>
            <Textarea
              aria-label="详细说明"
              rows={4}
              placeholder={CATEGORIES[category].placeholder}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
          </Field>

          <div className="sf-feedback-meta-row">
            <Field className="grow">
              <span>联系邮箱或称呼（选填，便于我们回复进展）</span>
              <Input
                aria-label="联系邮箱（选填）"
                placeholder="例如：engineer@example.com"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
              />
            </Field>
          </div>

          <div className="sf-feedback-diag">
            <CheckboxField>
              <Checkbox
                checked={includeDiag}
                onChange={(e) => setIncludeDiag(e.target.checked)}
              />
              附带脱敏运行环境信息（仅包含主题、浏览器能力与连接类型，不含任何串口收发内容）
            </CheckboxField>
            {includeDiag && <CodeBlock className="sf-feedback-diag-code">{diagnostics}</CodeBlock>}
          </div>
        </div>

        <div className="sf-feedback-actions">
          <Button variant="default" size="default" asChild>
            <a
              href={payload.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="在 GitHub 提交 Issue"
            >
              <ExternalLink aria-hidden="true" />
              在 GitHub 提交 Issue
            </a>
          </Button>
          <Button variant="accent" size="default" asChild>
            <a href={payload.mailtoUrl} aria-label="发送邮件至 support@anserlabs.com">
              <Mail aria-hidden="true" />
              发邮件至 {FEEDBACK_EMAIL}
            </a>
          </Button>
          <Button
            variant="secondary"
            size="default"
            onClick={() =>
              void copyText(
                `收件人：${FEEDBACK_EMAIL}\n主题：${payload.subject}\n\n${payload.plainBody}`,
                '已复制完整反馈内容，可直接粘贴发送',
              )
            }
          >
            <Copy aria-hidden="true" />
            复制反馈正文
          </Button>
        </div>

        <section className="sf-shortcut-card" aria-label="常用快捷键">
          <div className="sf-shortcut-title">
            <Keyboard aria-hidden="true" />
            <strong>效率快捷键速查</strong>
          </div>
          <div className="sf-shortcut-grid">
            {SHORTCUTS.map((item) => (
              <div key={item.keys} className="sf-shortcut-item">
                <kbd className="font-mono">{item.keys}</kbd>
                <span className="text-muted-foreground">{item.desc}</span>
              </div>
            ))}
          </div>
        </section>
      </DialogBody>
    </Dialog>
  );
}
