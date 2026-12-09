'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Button } from '@/components/primitives';
import { cn } from '@/lib/cn';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  error?: string | null;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger' | 'signal';
  loading?: boolean;
  dismissible?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  className?: string;
}

/**
 * Native top-layer modal confirmation dialog adhering to Modern Web Guidance `dialog` rules:
 * - No redundant `role="dialog"` or `aria-modal` attributes
 * - `autofocus` / initial focus placed on the safe Cancel action for destructive flows
 * - Cleans up `dialog.returnValue = ''` on close and enforces backdrop scroll containment
 */
export function ConfirmDialog({
  open,
  title,
  description,
  error,
  children,
  confirmLabel = 'تأكيد',
  cancelLabel = 'إلغاء',
  variant = 'primary',
  loading = false,
  dismissible = true,
  onConfirm,
  onCancel,
  className,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const programmaticCloseRef = useRef(false);
  const pressedOutsideRef = useRef(false);

  const isPointerOutside = (e: { clientX: number; clientY: number }, dialog: HTMLDialogElement) => {
    const rect = dialog.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const effectiveClosedBy = dismissible && !loading ? 'any' : 'none';
    dialog.setAttribute('closedby', effectiveClosedBy);
  }, [dismissible, loading]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open && !dialog.hasAttribute('open')) {
        dialog.returnValue = '';
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
      if (variant === 'danger') {
        cancelBtnRef.current?.focus();
      } else {
        confirmBtnRef.current?.focus();
      }
    } else if (dialog.open || dialog.hasAttribute('open')) {
      programmaticCloseRef.current = true;
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [open, variant]);

  const handleClose = useCallback(() => {
    const dialog = dialogRef.current;
    const wasProgrammatic = programmaticCloseRef.current;
    programmaticCloseRef.current = false;

    const returnValue = dialog?.returnValue ?? '';
    if (dialog) {
      dialog.returnValue = '';
    }

    if (!wasProgrammatic && returnValue !== 'confirm') {
      onCancel();
    }
  }, [onCancel]);

  const requestCancelClose = () => {
    if (loading) return;
    const dialog = dialogRef.current;
    if (dialog && (dialog.open || dialog.hasAttribute('open')) && typeof dialog.close === 'function') {
      dialog.close('cancel');
      return;
    }
    onCancel();
  };

  const handlePointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || !dismissible || loading) {
      pressedOutsideRef.current = false;
      return;
    }
    pressedOutsideRef.current = isPointerOutside(e, dialog);
  };

  const handlePointerUp = (e: PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (
      dialog &&
      dismissible &&
      !loading &&
      pressedOutsideRef.current &&
      isPointerOutside(e, dialog)
    ) {
      requestCancelClose();
    }
    pressedOutsideRef.current = false;
  };

  const handleDialogClick = (e: MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || !dismissible || loading) return;
    if (!('closedBy' in HTMLDialogElement.prototype) && e.target === dialog && isPointerOutside(e, dialog)) {
      requestCancelClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={handleClose}
      onCancel={(e) => {
        if (loading || !dismissible) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        requestCancelClose();
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onClick={handleDialogClick}
      className={cn(
        'm-auto w-[min(28rem,calc(100vw-2rem))] rounded-panel border border-hairline bg-card p-6 text-primary shadow-floating',
        className,
      )}
    >
      <div className="flex flex-col gap-3">
        <h1 id={titleId} className="text-lg font-semibold leading-[1.35] text-primary">
          {title}
        </h1>

        {description ? (
          <p id={descId} className="text-sm leading-[1.65] text-secondary">
            {description}
          </p>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded-control border border-hairline px-3 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            {error}
          </div>
        ) : null}

        {children ? <div className="mt-1">{children}</div> : null}

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-hairline pt-4">
          <Button
            ref={cancelBtnRef}
            type="button"
            variant="outline"
            autoFocus={variant === 'danger'}
            disabled={loading}
            onClick={requestCancelClose}
          >
            {cancelLabel}
          </Button>
          <Button
            ref={confirmBtnRef}
            type="button"
            variant={variant}
            autoFocus={variant !== 'danger'}
            disabled={loading}
            onClick={() => {
              void onConfirm();
            }}
          >
            {loading ? 'جارٍ التنفيذ' : confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
