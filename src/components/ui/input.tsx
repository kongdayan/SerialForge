import * as React from 'react';
import { cn } from '../../lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  density?: 'xs' | 'sm' | 'default';
  mono?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, density = 'default', mono = true, ...props }, ref) => (
    <input
      ref={ref}
      data-density={density}
      className={cn(
        'sf-input w-full min-w-0 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        mono && 'font-mono',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';
