import * as React from 'react';
import { cn } from '../../lib/utils';
import { Button, type ButtonProps } from './button';

export interface DisclosureTriggerProps extends ButtonProps {
  open: boolean;
}

export const DisclosureTrigger = React.forwardRef<HTMLButtonElement, DisclosureTriggerProps>(
  ({ open, className, variant = 'ghost', size = 'xs', ...props }, ref) => (
    <Button
      ref={ref}
      variant={variant}
      size={size}
      aria-expanded={open}
      className={cn('sf-disclosure-trigger', className)}
      {...props}
    />
  ),
);
DisclosureTrigger.displayName = 'DisclosureTrigger';
