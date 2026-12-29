import * as React from 'react';
import { cn } from '../../lib/utils';

export const CodeBlock = React.forwardRef<HTMLPreElement, React.HTMLAttributes<HTMLPreElement>>(
  ({ className, ...props }, ref) => (
    <pre ref={ref} className={cn('sf-code-block font-mono', className)} {...props} />
  ),
);
CodeBlock.displayName = 'CodeBlock';
