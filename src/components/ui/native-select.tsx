import * as React from 'react';
import { cn } from '../../lib/utils';

export interface NativeSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  density?: 'xs' | 'sm' | 'default';
  width?: 'auto' | 'full';
}

export const NativeSelect = React.forwardRef<HTMLSelectElement, NativeSelectProps>(
  ({ className, density = 'default', width = 'full', ...props }, ref) => (
    <select
      ref={ref}
      data-density={density}
      className={cn(
        'sf-select min-w-0 cursor-pointer focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        width === 'full' ? 'w-full' : 'w-auto',
        className,
      )}
      {...props}
    />
  ),
);
NativeSelect.displayName = 'NativeSelect';
