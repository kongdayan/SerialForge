import * as React from 'react';
import { cn } from '../../lib/utils';
import { buttonVariants, type ButtonProps } from './button';

export interface FileButtonProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  title?: string;
  children: React.ReactNode;
}

export function FileButton({
  className,
  variant = 'secondary',
  size = 'xs',
  title,
  disabled,
  children,
  ...props
}: FileButtonProps) {
  return (
    <label
      title={title}
      data-disabled={disabled ? 'true' : undefined}
      className={cn(
        buttonVariants({ variant, size }),
        'file-control relative overflow-hidden cursor-pointer',
        disabled && 'opacity-45 pointer-events-none cursor-not-allowed',
        className,
      )}
    >
      {children}
      <input
        type="file"
        disabled={disabled}
        className="absolute inset-0 opacity-0 cursor-pointer disabled:cursor-not-allowed"
        {...props}
      />
    </label>
  );
}
