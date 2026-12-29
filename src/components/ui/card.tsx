import * as React from 'react';
import { cn } from '../../lib/utils';

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div' | 'aside' | 'article';
  surface?: 'panel' | 'rail-section' | 'inset';
}

export const Card = React.forwardRef<HTMLElement, CardProps>(
  ({ as: Comp = 'section', surface = 'panel', className, ...props }, ref) => (
    <Comp
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ref={ref as any}
      data-surface={surface}
      className={cn(
        surface === 'rail-section'
          ? 'sf-rail-section rail-block'
          : surface === 'inset'
            ? 'sf-card-inset'
            : 'sf-panel pane',
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = 'Card';

export const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('sf-card-header flex items-center gap-2', className)} {...props} />
  ),
);
CardHeader.displayName = 'CardHeader';

export const CardTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => <h3 ref={ref} className={cn('sf-card-title', className)} {...props} />,
);
CardTitle.displayName = 'CardTitle';

export const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => <div ref={ref} className={cn('sf-card-content', className)} {...props} />,
);
CardContent.displayName = 'CardContent';
