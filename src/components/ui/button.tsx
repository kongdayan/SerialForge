import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

export const buttonVariants = cva(
  'sf-button inline-flex shrink-0 items-center justify-center whitespace-nowrap font-medium select-none focus-visible:outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45',
  {
    variants: {
      variant: {
        default: 'sf-button-primary',
        secondary: 'sf-button-secondary',
        outline: 'sf-button-outline',
        accent: 'sf-button-accent',
        ghost: 'sf-button-ghost',
        destructive: 'sf-button-destructive',
        'destructive-outline': 'sf-button-destructive-outline',
        warning: 'sf-button-warning',
        toolbar: 'sf-button-toolbar',
        'rail-collapse': 'sf-rail-collapse-btn',
        link: 'bg-transparent border-transparent shadow-none text-primary underline-offset-4 hover:underline',
      },
      size: {
        xs: 'sf-size-xs',
        sm: 'sf-size-sm',
        default: 'sf-size-md',
        'icon-xs': 'sf-icon-xs',
        'icon-sm': 'sf-icon-sm',
        icon: 'sf-icon-md',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'sm',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? type : (type ?? 'button')}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
