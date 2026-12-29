import * as React from 'react';
import { cn } from '../../lib/utils';

export interface ResizeHandleProps {
  side: 'left' | 'height';
  targetRef: React.RefObject<HTMLElement | null>;
  className?: string;
}

export function ResizeHandle({ side, targetRef, className }: ResizeHandleProps) {
  return (
    <div
      role="separator"
      aria-orientation={side === 'height' ? 'horizontal' : 'vertical'}
      className={cn(
        'divider sf-resizer',
        side === 'height' ? 'sf-resizer-y' : 'sf-resizer-x',
        className,
      )}
      onPointerDown={(e) => {
        e.currentTarget.dataset.dragging = 'true';
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={(e) => {
        delete e.currentTarget.dataset.dragging;
      }}
      onLostPointerCapture={(e) => {
        delete e.currentTarget.dataset.dragging;
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const container = e.currentTarget.parentElement;
        const target = targetRef.current ?? container;
        if (!container || !target) return;
        const rect = container.getBoundingClientRect();
        const value = side === 'left' ? e.clientX - rect.left : e.clientY - rect.top;
        target.style.setProperty('--' + side, value + 'px');
      }}
    />
  );
}
