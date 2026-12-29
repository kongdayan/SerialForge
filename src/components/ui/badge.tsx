import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

export const badgeVariants = cva(
  'sf-badge inline-flex items-center gap-1 whitespace-nowrap font-medium',
  {
    variants: {
      tone: {
        neutral: 'sf-badge-neutral',
        info: 'sf-badge-info',
        success: 'sf-badge-success',
        warning: 'sf-badge-warning',
        danger: 'sf-badge-danger',
        pending: 'sf-badge-pending',
        live: 'sf-badge-live',
      },
      variant: {
        soft: 'sf-badge-soft',
        outline: 'sf-badge-outline',
        solid: 'sf-badge-solid',
        topbar: 'sf-badge-topbar',
      },
      mono: {
        true: 'font-mono sf-num',
        false: '',
      },
    },
    defaultVariants: {
      tone: 'neutral',
      variant: 'soft',
      mono: false,
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, tone, variant, mono, ...props }, ref) => (
    <span
      ref={ref}
      className={cn(badgeVariants({ tone, variant, mono }), className)}
      {...props}
    />
  ),
);
Badge.displayName = 'Badge';
