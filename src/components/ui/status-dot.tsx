import * as React from 'react';
import { cn } from '../../lib/utils';
import { resolveTelemetryColorKey } from '../../themes/types';

export type StatusDotTone = 'idle' | 'online' | 'busy' | 'fault';

export interface StatusDotProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: StatusDotTone;
  channelColor?: string;
}

export function StatusDot({ tone = 'idle', channelColor, className, style, ...props }: StatusDotProps) {
  const resolvedStyle = channelColor
    ? {
        ...style,
        backgroundColor: `rgb(var(--sf-${resolveTelemetryColorKey(channelColor)}))`,
      }
    : style;

  return (
    <span
      aria-hidden="true"
      data-tone={channelColor ? undefined : tone}
      className={cn('sf-status-dot', className)}
      style={resolvedStyle}
      {...props}
    />
  );
}
