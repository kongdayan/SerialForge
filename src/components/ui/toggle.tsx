import * as React from 'react';
import { cn } from '../../lib/utils';
import { Button, type ButtonProps } from './button';

export interface ToggleProps extends Omit<ButtonProps, 'onClick'> {
  pressed: boolean;
  onPressedChange?: (pressed: boolean) => void;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
}

export const Toggle = React.forwardRef<HTMLButtonElement, ToggleProps>(
  ({ pressed, onPressedChange, onClick, className, variant = 'secondary', size = 'xs', ...props }, ref) => (
    <Button
      ref={ref}
      variant={variant}
      size={size}
      aria-pressed={pressed}
      className={cn('sf-toggle', className)}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onPressedChange?.(!pressed);
      }}
      {...props}
    />
  ),
);
Toggle.displayName = 'Toggle';
