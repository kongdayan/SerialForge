import * as React from 'react';
import { ArrowLeft } from 'lucide-react';
import { cn } from '../../lib/utils';
import { isPlainLeftClick } from '../../lib/routes';
import { StatusDot, type StatusDotTone } from '../ui/status-dot';

export function InstrumentBar({ className, children, ...props }: React.HTMLAttributes<HTMLElement>) {
  return (
    <header className={cn('sf-instrument-bar top', className)} {...props}>
      {children}
    </header>
  );
}

export function ProductBrand({
  subtitle = 'UART',
  homeHref,
  onNavigateHome,
}: {
  subtitle?: string;
  homeHref?: string;
  onNavigateHome?: () => void;
}) {
  if (homeHref && onNavigateHome) {
    const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (isPlainLeftClick(e)) {
        e.preventDefault();
        onNavigateHome();
      }
    };
    return (
      <div className="sf-brand-nav">
        <a
          href={homeHref}
          aria-label="返回产品首页"
          title="返回产品介绍首页（⌘/Ctrl+点击可在新标签页打开）"
          className="sf-home-back-pill"
          onClick={handleClick}
        >
          <ArrowLeft aria-hidden="true" />
          <span>首页</span>
        </a>
        <a
          href={homeHref}
          title="返回 SerialForge 产品首页"
          className="sf-brand sf-brand-link brand"
          onClick={handleClick}
        >
          <span>SerialForge</span>
          <span className="sf-brand-sub brand-sub">{subtitle}</span>
        </a>
      </div>
    );
  }
  return (
    <div className="sf-brand brand">
      <span>SerialForge</span>
      <span className="sf-brand-sub brand-sub">{subtitle}</span>
    </div>
  );
}

const stateToneMap: Record<string, StatusDotTone> = {
  connected: 'online',
  connecting: 'busy',
  closing: 'busy',
  confirm: 'idle',
  disconnected: 'idle',
  closed: 'idle',
  fault: 'fault',
  error: 'fault',
};

export function ConnectionStatus({ state, label }: { state: string; label: string }) {
  const tone = stateToneMap[state] ?? 'idle';
  return (
    <div className={cn('sf-link-state link-state', state)} data-tone={tone}>
      <StatusDot tone={tone} />
      <span>{label}</span>
    </div>
  );
}
