import * as React from 'react';
import { cn } from '../../lib/utils';

export interface LabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  tone?: 'default' | 'muted';
}

export const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, tone = 'muted', ...props }, ref) => (
    <label
      ref={ref}
      className={cn(tone === 'muted' ? 'text-muted-foreground' : 'text-foreground', className)}
      {...props}
    />
  ),
);
Label.displayName = 'Label';

export interface FieldProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  layout?: 'stack' | 'inline' | 'rail' | 'pair';
}

export const Field = React.forwardRef<HTMLLabelElement, FieldProps>(
  ({ className, layout = 'stack', ...props }, ref) => (
    <label
      ref={ref}
      data-layout={layout}
      className={cn(
        layout === 'rail'
          ? 'sf-field-rail rail-field'
          : layout === 'pair'
            ? 'sf-field-pair rail-pair'
            : layout === 'inline'
              ? 'sf-field-inline row'
              : 'sf-field-stack',
        className,
      )}
      {...props}
    />
  ),
);
Field.displayName = 'Field';

export interface FieldSetProps extends React.FieldsetHTMLAttributes<HTMLFieldSetElement> {
  variant?: 'plain' | 'group' | 'inset';
}

export const FieldSet = React.forwardRef<HTMLFieldSetElement, FieldSetProps>(
  ({ className, variant = 'plain', ...props }, ref) => (
    <fieldset
      ref={ref}
      data-variant={variant}
      className={cn('sf-fieldset min-w-0', variant === 'group' && 'sf-fieldset-group', className)}
      {...props}
    />
  ),
);
FieldSet.displayName = 'FieldSet';
