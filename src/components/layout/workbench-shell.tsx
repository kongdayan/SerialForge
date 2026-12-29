import * as React from 'react';
import { cn } from '../../lib/utils';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { StatusDot } from '../ui/status-dot';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableViewport,
} from '../ui/table';
import { TabsList, TabsTrigger } from '../ui/tabs';

export interface WorkbenchShellProps extends React.HTMLAttributes<HTMLElement> {
  topBar: React.ReactNode;
  footer?: React.ReactNode;
  overlays?: React.ReactNode;
}

export function WorkbenchShell({
  topBar,
  footer,
  overlays,
  className,
  children,
  ...props
}: WorkbenchShellProps) {
  return (
    <main className={cn('sf-workbench workbench', className)} {...props}>
      {topBar}
      {children}
      {footer}
      {overlays}
    </main>
  );
}

export function Toolbar({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('sf-toolbar flat-bar', className)} {...props} />;
}

export function Rail({
  title,
  icon,
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & { title: string; icon?: React.ReactNode }) {
  return (
    <Card as="aside" surface="panel" className={cn('sf-rail rail', className)} {...props}>
      <h2 className="sf-panel-header">
        {icon}
        <span>{title}</span>
      </h2>
      <div className="sf-rail-body rail-body">{children}</div>
    </Card>
  );
}

export function RailSection({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return <Card as="section" surface="rail-section" className={className} {...props} />;
}

export interface ModuleTabItem<K extends string = string> {
  readonly key: K;
  readonly title: string;
}

export interface ModuleNavigationProps<K extends string = string> {
  tabs: readonly ModuleTabItem<K>[];
  activeTab: K;
  onSelectTab: (key: K) => void;
  hideRail: boolean;
  onToggleHideRail: () => void;
  mobileRailOpen: boolean;
  onToggleMobileRail: () => void;
  mobileRailLabel?: string;
  splittable?: boolean;
  split?: boolean;
  onToggleSplit?: () => void;
  tabIdPrefix?: string;
  panelId?: string;
}

export function ModuleNavigation<K extends string = string>({
  tabs,
  activeTab,
  onSelectTab,
  hideRail,
  onToggleHideRail,
  mobileRailOpen,
  onToggleMobileRail,
  mobileRailLabel = '连接',
  splittable = false,
  split = false,
  onToggleSplit,
  tabIdPrefix = 'tab-',
  panelId = 'module',
}: ModuleNavigationProps<K>) {
  return (
    <div className="sf-module-bar module-bar">
      <Button
        variant="rail-collapse"
        size="xs"
        className="rail-collapse"
        aria-pressed={hideRail}
        title="折叠或展开左侧配置栏"
        onClick={onToggleHideRail}
      >
        {hideRail ? '» 展开配置' : '« 隐藏配置'}
      </Button>
      <Button
        variant="secondary"
        size="xs"
        className="rail-toggle"
        aria-expanded={mobileRailOpen}
        onClick={onToggleMobileRail}
      >
        {mobileRailOpen ? '收起' : mobileRailLabel}
      </Button>
      <TabsList aria-label="工作模块">
        {tabs.map((item, i) => (
          <TabsTrigger
            key={item.key}
            id={tabIdPrefix + item.key}
            selected={item.key === activeTab}
            aria-controls={panelId}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]!;
              const el = document.getElementById(tabIdPrefix + next.key);
              el?.focus();
              onSelectTab(next.key);
            }}
            onClick={() => onSelectTab(item.key)}
          >
            {item.title}
          </TabsTrigger>
        ))}
      </TabsList>
      {splittable && onToggleSplit && (
        <Button
          variant="secondary"
          size="xs"
          className="split-toggle"
          aria-pressed={split}
          title="与串口终端上下分屏"
          onClick={onToggleSplit}
        >
          {split ? '取消分屏' : '与终端分屏'}
        </Button>
      )}
    </div>
  );
}

export interface MeasurementRowView {
  id: string;
  index: number;
  name: string;
  plotInScope?: boolean;
  summary: string;
  valueText: string;
  unitText: string;
  minText: string;
  maxText: string;
  avgText: string;
  count: number;
  status: '等待' | '正常' | '超上限' | '超下限' | string;
}

const MONITOR_HEADINGS = [
  '序号',
  '测点名称',
  '提取规则摘要',
  '当前实时值',
  '单位',
  '最小值',
  '最大值',
  '平均值',
  '采样次数',
  '状态',
] as const;

function statusTone(status: string): 'ok' | 'alarm' | 'idle' {
  if (status === '正常') return 'ok';
  if (status.startsWith('超')) return 'alarm';
  return 'idle';
}

export function MeasurementTable({
  rows,
  renderActions,
  emptyMessage,
}: {
  rows: readonly MeasurementRowView[];
  renderActions?: (row: MeasurementRowView) => React.ReactNode;
  emptyMessage?: string;
}) {
  return (
    <TableViewport>
      <Table>
        <TableHeader>
          <TableRow>
            {MONITOR_HEADINGS.map((heading, idx) => (
              <TableHead key={heading} align={idx >= 3 && idx <= 8 ? 'right' : 'left'}>
                {heading}
              </TableHead>
            ))}
            {renderActions && <TableHead>操作</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const tone = statusTone(row.status);
            return (
              <TableRow key={row.id} data-status={row.status} tone={tone}>
                <TableCell>{row.index}</TableCell>
                <TableCell>
                  <strong>{row.name}</strong>
                  {row.plotInScope && (
                    <Badge tone="info" variant="soft" mono className="scope-tag" title="已送入示波器">
                      [波形]
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="font-mono text-muted-foreground">{row.summary}</TableCell>
                <TableCell align="right" numeric emphasis>
                  <strong>{row.valueText}</strong>
                </TableCell>
                <TableCell align="right" numeric>
                  {row.unitText}
                </TableCell>
                <TableCell align="right" numeric>
                  {row.minText}
                </TableCell>
                <TableCell align="right" numeric>
                  {row.maxText}
                </TableCell>
                <TableCell align="right" numeric>
                  {row.avgText}
                </TableCell>
                <TableCell align="right" numeric>
                  {row.count}
                </TableCell>
                <TableCell>
                  <span className="status-cell">
                    <StatusDot tone={tone === 'ok' ? 'online' : tone === 'alarm' ? 'fault' : 'idle'} />
                    <strong>{row.status}</strong>
                  </span>
                </TableCell>
                {renderActions && <TableCell className="op-cell">{renderActions(row)}</TableCell>}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!rows.length && emptyMessage && <p className="p-3 text-muted-foreground">{emptyMessage}</p>}
    </TableViewport>
  );
}
