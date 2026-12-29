import type { ReactNode } from 'react';
import { Dialog } from '../components/ui/dialog';

export function Modal({
  title,
  close,
  children,
  compact = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <Dialog title={title} onClose={close} size={compact ? 'compact' : 'default'}>
      {children}
    </Dialog>
  );
}
