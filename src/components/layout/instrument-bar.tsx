import * as React from 'react';
import { cn } from '../../lib/utils';
import { StatusDot, type StatusDotTone } from '../ui/status-dot';

export function InstrumentBar({ className, children, ...props }: React.HTMLAttributes<HTMLElement>) {
  return (
    <header className={cn('sf-instrument-bar top', className)} {...props}>
      {children}
    </header>
  );
}

export function ProductBrand({ subtitle = 'SERIAL/CONSOLE' }: { subtitle?: string }) {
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
