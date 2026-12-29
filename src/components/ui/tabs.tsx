import * as React from 'react';
import { cn } from '../../lib/utils';

export const TabsList = React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement>>(
  ({ className, ...props }, ref) => (
    <nav ref={ref} role="tablist" className={cn('sf-tabs-list', className)} {...props} />
  ),
);
TabsList.displayName = 'TabsList';

export interface TabsTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  selected: boolean;
}

export const TabsTrigger = React.forwardRef<HTMLButtonElement, TabsTriggerProps>(
  ({ selected, className, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      role="tab"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      className={cn('sf-tab focus-visible:outline-none', className)}
      {...props}
    />
  ),
);
TabsTrigger.displayName = 'TabsTrigger';
