import * as React from 'react';
import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from './button';

export interface DialogProps {
  title: string;
  onClose: () => void;
  size?: 'compact' | 'default' | 'wide';
  className?: string;
  children: React.ReactNode;
}

export function Dialog({ title, onClose, size = 'default', className, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (el.showModal) el.showModal();
    else el.open = true;
    return () => el.close?.();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      data-size={size}
      className={cn(
        'sf-dialog lab',
        size === 'compact' && 'compact',
        size === 'wide' && 'sf-dialog-wide',
        className,
      )}
    >
      <header className="sf-dialog-header">
        <h2 className="sf-dialog-title">
          <span>{title}</span>
          <span className="spacer" />
          <Button variant="ghost" size="icon-xs" aria-label="关闭" onClick={onClose}>
            <X aria-hidden="true" />
          </Button>
        </h2>
      </header>
      {children}
    </dialog>
  );
}

export function DialogBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('sf-dialog-body', className)} {...props} />;
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('sf-dialog-footer flex items-center gap-2', className)} {...props} />;
}
