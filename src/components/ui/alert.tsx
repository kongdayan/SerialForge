import * as React from 'react';
import { cn } from '../../lib/utils';

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'destructive' | 'warning' | 'info';
  floating?: boolean;
}

export const Alert = React.forwardRef<HTMLDivElement, AlertProps>(
  ({ className, variant = 'destructive', floating = false, role = 'alert', ...props }, ref) => (
    <div
      ref={ref}
      role={role}
      data-variant={variant}
      className={cn('sf-alert flex items-center gap-2', floating && 'sf-alert-floating alert', className)}
      {...props}
    />
  ),
);
Alert.displayName = 'Alert';
