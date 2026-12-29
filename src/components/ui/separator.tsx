import * as React from 'react';
import { cn } from '../../lib/utils';

export interface SeparatorProps extends React.HTMLAttributes<HTMLSpanElement> {
  orientation?: 'horizontal' | 'vertical';
}

export function Separator({ orientation = 'horizontal', className, ...props }: SeparatorProps) {
  return (
    <span
      role="separator"
      aria-orientation={orientation}
      className={cn(
        orientation === 'vertical' ? 'sf-separator-v' : 'sf-separator-h',
        className,
      )}
      {...props}
    />
  );
}
