'use client';

import { RefreshCw, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type FormEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Bdi, Button, DirectionalIcon } from '@/components/primitives';
import { cn } from '@/lib/cn';

export interface AdminStatCardProps {
  label: string;
  value: ReactNode;
  comparison?: ReactNode;
  accent?: boolean;
  className?: string;
}

/**
 * Clean unslop KPI card: label, tabular-nums primary figure, and factual comparison line.
 */
export function AdminStatCard({
  label,
  value,
  comparison,
  accent = false,
  className,
}: AdminStatCardProps) {
  return (
    <article
      className={cn(
        'flex min-w-0 flex-col justify-between gap-2 rounded-card border border-hairline bg-card p-5 shadow-card',
        className,
      )}
    >
      <div className="text-sm font-medium text-secondary">{label}</div>
      <div
        className={cn(
          'text-[28px] font-semibold leading-[1.15] tabular-nums',
          accent ? 'text-accent-primary' : 'text-primary',
        )}
      >
        {value}
      </div>
      {comparison ? <div className="text-[13px] text-muted">{comparison}</div> : null}
    </article>
  );
}

export function AdminKpiGrid({
  children,
  className,
}: Readonly<{ children: ReactNode; className?: string }>) {
  return (
    <section
      aria-label="ملخص المؤشرات التشغيلية"
      className={cn('grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4', className)}
    >
      {children}
    </section>
  );
}

export interface AdminBadgeProps {
  label: string;
  bgToken: string;
  fgToken: string;
  className?: string;
}

export function AdminBadge({ label, bgToken, fgToken, className }: AdminBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-tag px-2.5 py-1 text-[13px] font-medium leading-[1.5]',
        className,
      )}
      style={{
        backgroundColor: `var(${bgToken})`,
        color: `var(${fgToken})`,
      }}
    >
      <span
        aria-hidden="true"
        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: `var(${fgToken})` }}
      />
      <span>{label}</span>
    </span>
  );
}

export interface AdminFeedbackBannerProps {
  feedback: { type: 'success' | 'error'; message: string } | null;
  onDismiss?: () => void;
}

export function AdminFeedbackBanner({ feedback, onDismiss }: AdminFeedbackBannerProps) {
  if (!feedback) return null;
  const isError = feedback.type === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline px-4 py-3 text-sm font-medium"
      style={{
        backgroundColor: isError ? 'var(--status-danger-bg)' : 'var(--status-positive-bg)',
        color: isError ? 'var(--status-danger)' : 'var(--status-positive)',
      }}
    >
      <span>{feedback.message}</span>
      {onDismiss ? (
        <button
          type="button"
          aria-label="إغلاق الرسالة"
          onClick={onDismiss}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control hover:bg-card/40"
        >
          <DirectionalIcon icon={X} size={16} />
        </button>
      ) : null}
    </div>
  );
}

export interface AdminFilterBarProps {
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  onReset?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * Semantic <search> wrapper keeping Admin filters aligned on a 4px grid without horizontal overflow.
 */
export function AdminFilterBar({
  onSubmit,
  onReset,
  onRefresh,
  refreshing = false,
  actions,
  children,
}: AdminFilterBarProps) {
  return (
    <search className="block min-w-0">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.(e);
        }}
        className="flex min-w-0 flex-col gap-3 rounded-card border border-hairline bg-card p-4 shadow-control"
      >
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
          {children}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {onSubmit ? (
              <Button type="submit" variant="primary" size="sm">
                تطبيق التصفية
              </Button>
            ) : null}
            {onReset ? (
              <Button type="button" variant="outline" size="sm" onClick={onReset}>
                إعادة ضبط
              </Button>
            ) : null}
            {onRefresh ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={refreshing}
                onClick={onRefresh}
              >
                <DirectionalIcon icon={RefreshCw} size={16} />
                <span>{refreshing ? 'جارٍ التحديث' : 'تحديث'}</span>
              </Button>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      </form>
    </search>
  );
}

export interface AdminPaginationProps {
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (nextPage: number) => void;
}

export function AdminPagination({
  page,
  totalPages,
  total,
  onPageChange,
}: AdminPaginationProps) {
  if (totalPages <= 1 && total === 0) return null;

  return (
    <nav
      aria-label="ترقيم صفحات الجدول"
      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline bg-card px-4 py-3 text-sm text-secondary"
    >
      <div className="tabular-nums">
        الصفحة <Bdi mono>{page}</Bdi> من <Bdi mono>{Math.max(1, totalPages)}</Bdi> — إجمالي{' '}
        <Bdi mono>{total}</Bdi>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          السابق
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
        >
          التالي
        </Button>
      </div>
    </nav>
  );
}

export interface AdminFormDialogProps {
  open: boolean;
  title: string;
  description?: string;
  submitLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  dismissible?: boolean;
  hideFooter?: boolean;
  maxWidthClassName?: string;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Native top-layer modal form dialog obeying Modern Web Guidance `dialog` & `forms` rules:
 * - Zero redundant `role="dialog"` or `aria-modal`
 * - Level-1 `<h1>` dialog title referenced by `aria-labelledby`
 * - Drag-outside guard, `closedby` progressive enhancement, `returnValue` reset
 */
export function AdminFormDialog({
  open,
  title,
  description,
  submitLabel = 'حفظ',
  cancelLabel = 'إلغاء',
  loading = false,
  dismissible = true,
  hideFooter = false,
  maxWidthClassName = 'w-[min(36rem,calc(100vw-2rem))]',
  onSubmit,
  onClose,
  children,
}: AdminFormDialogProps) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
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
    dialog.setAttribute('closedby', dismissible && !loading ? 'any' : 'none');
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
      const firstInput = dialog.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])',
      );
      (firstInput ?? closeBtnRef.current)?.focus();
    } else if (dialog.open || dialog.hasAttribute('open')) {
      programmaticCloseRef.current = true;
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [open]);

  const handleCloseEvent = useCallback(() => {
    const dialog = dialogRef.current;
    const wasProgrammatic = programmaticCloseRef.current;
    programmaticCloseRef.current = false;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (!wasProgrammatic) {
      onClose();
    }
  }, [onClose]);

  const requestClose = () => {
    if (loading) return;
    const dialog = dialogRef.current;
    if (dialog && (dialog.open || dialog.hasAttribute('open')) && typeof dialog.close === 'function') {
      dialog.close('cancel');
      return;
    }
    onClose();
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
      requestClose();
    }
    pressedOutsideRef.current = false;
  };

  const handleDialogClick = (e: MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || !dismissible || loading) return;
    if (!('closedBy' in HTMLDialogElement.prototype) && e.target === dialog && isPointerOutside(e, dialog)) {
      requestClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={handleCloseEvent}
      onCancel={(e) => {
        if (loading || !dismissible) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        requestClose();
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onClick={handleDialogClick}
      className={cn(
        'm-auto rounded-panel border border-hairline bg-card p-6 text-primary shadow-floating',
        maxWidthClassName,
      )}
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3 border-b border-hairline pb-3">
          <div className="min-w-0">
            <h1 id={titleId} className="text-lg font-semibold leading-[1.35] text-primary">
              {title}
            </h1>
            {description ? (
              <p id={descId} className="mt-1 text-sm leading-[1.6] text-secondary">
                {description}
              </p>
            ) : null}
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            disabled={loading}
            aria-label="إغلاق النافذة"
            onClick={requestClose}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-control text-muted hover:bg-raised hover:text-primary"
          >
            <DirectionalIcon icon={X} size={18} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (onSubmit) {
              void onSubmit(e);
            }
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex max-h-[65svh] flex-col gap-4 overflow-y-auto px-0.5 py-1">
            {children}
          </div>

          {!hideFooter ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline pt-4">
              <Button type="button" variant="outline" disabled={loading} onClick={requestClose}>
                {cancelLabel}
              </Button>
              {onSubmit ? (
                <Button type="submit" variant="primary" disabled={loading}>
                  {loading ? 'جارٍ التنفيذ' : submitLabel}
                </Button>
              ) : null}
            </div>
          ) : null}
        </form>
      </div>
    </dialog>
  );
}
