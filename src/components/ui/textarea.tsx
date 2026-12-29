import * as React from 'react';
import { cn } from '../../lib/utils';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  density?: 'xs' | 'sm' | 'default';
  mono?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, density = 'default', mono = true, ...props }, ref) => (
    <textarea
      ref={ref}
      data-density={density}
      className={cn(
        'sf-textarea w-full min-w-0 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        mono && 'font-mono',
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = 'Textarea';
