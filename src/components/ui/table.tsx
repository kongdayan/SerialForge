import * as React from 'react';
import { cn } from '../../lib/utils';

export const TableViewport = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('sf-table-viewport monitor', className)} {...props} />
  ),
);
TableViewport.displayName = 'TableViewport';

export const Table = React.forwardRef<HTMLTableElement, React.TableHTMLAttributes<HTMLTableElement>>(
  ({ className, ...props }, ref) => (
    <table ref={ref} className={cn('sf-table w-full border-collapse', className)} {...props} />
  ),
);
Table.displayName = 'Table';

export const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead ref={ref} className={cn('sf-table-header', className)} {...props} />
));
TableHeader.displayName = 'TableHeader';

export const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody ref={ref} className={cn('sf-table-body', className)} {...props} />
));
TableBody.displayName = 'TableBody';

export interface TableRowProps extends React.HTMLAttributes<HTMLTableRowElement> {
  tone?: 'normal' | 'ok' | 'alarm' | 'idle';
}

export const TableRow = React.forwardRef<HTMLTableRowElement, TableRowProps>(
  ({ className, tone, ...props }, ref) => (
    <tr ref={ref} data-tone={tone} className={cn('sf-table-row', className)} {...props} />
  ),
);
TableRow.displayName = 'TableRow';

export interface TableHeadProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  align?: 'left' | 'right' | 'center';
}

export const TableHead = React.forwardRef<HTMLTableCellElement, TableHeadProps>(
  ({ className, align = 'left', ...props }, ref) => (
    <th
      ref={ref}
      data-align={align}
      className={cn(
        'sf-table-head',
        align === 'right' && 'text-right',
        align === 'center' && 'text-center',
        className,
      )}
      {...props}
    />
  ),
);
TableHead.displayName = 'TableHead';

export interface TableCellProps extends React.TdHTMLAttributes<HTMLTableCellElement> {
  align?: 'left' | 'right' | 'center';
  numeric?: boolean;
  emphasis?: boolean;
}

export const TableCell = React.forwardRef<HTMLTableCellElement, TableCellProps>(
  ({ className, align = 'left', numeric = false, emphasis = false, ...props }, ref) => (
    <td
      ref={ref}
      data-align={align}
      className={cn(
        'sf-table-cell',
        align === 'right' && 'text-right',
        align === 'center' && 'text-center',
        numeric && 'font-mono sf-num',
        emphasis && 'val-cell',
        className,
      )}
      {...props}
    />
  ),
);
TableCell.displayName = 'TableCell';
