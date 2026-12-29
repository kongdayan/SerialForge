import * as React from 'react';
import { cn } from '../../lib/utils';

export type CheckboxProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>;

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    type="checkbox"
    className={cn('sf-checkbox shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50', className)}
    {...props}
  />
));
Checkbox.displayName = 'Checkbox';

export interface CheckboxFieldProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  children: React.ReactNode;
}

export function CheckboxField({ className, children, ...props }: CheckboxFieldProps) {
  return (
    <label className={cn('sf-checkbox-field inline-flex items-center gap-1.5 cursor-pointer select-none', className)} {...props}>
      {children}
    </label>
  );
}
