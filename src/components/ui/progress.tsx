import * as React from 'react';
import { cn } from '../../lib/utils';

export const Progress = React.forwardRef<
  HTMLProgressElement,
  React.ProgressHTMLAttributes<HTMLProgressElement>
>(({ className, ...props }, ref) => (
  <progress ref={ref} className={cn('sf-progress w-full', className)} {...props} />
));
Progress.displayName = 'Progress';
