import * as React from 'react';
import { cn } from '../../lib/utils';

export interface ToggleGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'segment' | 'compact' | 'filter' | 'topbar' | 'tabs-underline';
}

export const ToggleGroup = React.forwardRef<HTMLDivElement, ToggleGroupProps>(
  ({ className, variant = 'segment', role = 'group', ...props }, ref) => (
    <div
      ref={ref}
      role={role}
      data-variant={variant}
      className={cn(
        variant === 'topbar'
          ? 'sf-toggle-group sf-toggle-group-topbar segment top-seg'
          : variant === 'compact'
            ? 'sf-toggle-group sf-toggle-group-compact segment compact-seg'
            : variant === 'filter'
              ? 'sf-toggle-group sf-toggle-group-filter compact-groups'
              : variant === 'tabs-underline'
                ? 'sf-toggle-group sf-toggle-group-underline tabs'
                : 'sf-toggle-group sf-toggle-group-segment segment',
        className,
      )}
      {...props}
    />
  ),
);
ToggleGroup.displayName = 'ToggleGroup';

export interface ToggleGroupItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active: boolean;
}

export const ToggleGroupItem = React.forwardRef<HTMLButtonElement, ToggleGroupItemProps>(
  ({ active, className, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      aria-pressed={active}
      className={cn('sf-toggle-item focus-visible:outline-none', className)}
      {...props}
    />
  ),
);
ToggleGroupItem.displayName = 'ToggleGroupItem';
