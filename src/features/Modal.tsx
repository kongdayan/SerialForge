import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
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
        close();
      }}
      className={'lab ' + (compact ? 'compact' : '')}
    >
      <h2>
        {title}
        <span className="spacer" />
        <button aria-label="关闭" onClick={close}>
          <X />
        </button>
      </h2>
      {children}
    </dialog>
  );
}
