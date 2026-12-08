'use client';

import { ChevronUp } from 'lucide-react';
import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/cn';
import { DirectionalIcon } from './DirectionalIcon';

export type BottomSheetSnap = 'collapsed' | 'half' | 'expanded';

export interface BottomSheetProps {
  snap?: BottomSheetSnap;
  defaultSnap?: BottomSheetSnap;
  onSnapChange?: (snap: BottomSheetSnap) => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

const SNAP_ORDER: readonly BottomSheetSnap[] = ['collapsed', 'half', 'expanded'];

const SNAP_LABELS: Record<BottomSheetSnap, string> = {
  collapsed: 'معاينة مصغرة',
  half: 'عرض متوسط',
  expanded: 'قائمة كاملة',
};

const SNAP_HEIGHT_CLASSES: Record<BottomSheetSnap, string> = {
  collapsed: 'h-[28svh] min-h-[168px]',
  half: 'h-[55svh] min-h-[300px]',
  expanded: 'h-[90svh] min-h-[420px]',
};

/**
 * Customer mobile draggable 3-snap bottom sheet with WCAG 2.5.7 tap and keyboard snap controls.
 */
export function BottomSheet({
  snap,
  defaultSnap = 'half',
  onSnapChange,
  title,
  subtitle,
  children,
  footer,
  className,
}: BottomSheetProps) {
  const [internalSnap, setInternalSnap] = useState<BottomSheetSnap>(defaultSnap);
  const [isDragging, setIsDragging] = useState(false);

  const dragStartYRef = useRef<number | null>(null);
  const dragMovedRef = useRef(false);
  const suppressNextClickRef = useRef(false);

  const currentSnap = snap ?? internalSnap;

  const commitSnap = useCallback(
    (nextSnap: BottomSheetSnap) => {
      if (snap === undefined) {
        setInternalSnap(nextSnap);
      }
      onSnapChange?.(nextSnap);
    },
    [onSnapChange, snap],
  );

  const cycleSnap = () => {
    const idx = SNAP_ORDER.indexOf(currentSnap);
    const nextSnap = SNAP_ORDER[(idx + 1) % SNAP_ORDER.length] ?? 'half';
    commitSnap(nextSnap);
  };

  const stepSnap = (delta: 1 | -1) => {
    const idx = SNAP_ORDER.indexOf(currentSnap);
    const nextIdx = Math.max(0, Math.min(SNAP_ORDER.length - 1, idx + delta));
    const nextSnap = SNAP_ORDER[nextIdx];
    if (nextSnap && nextSnap !== currentSnap) {
      commitSnap(nextSnap);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    dragStartYRef.current = e.clientY;
    dragMovedRef.current = false;
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic pointer environments
      }
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (dragStartYRef.current === null) return;
    if (Math.abs(e.clientY - dragStartYRef.current) > 4) {
      dragMovedRef.current = true;
      setIsDragging(true);
    }
  };

  const finishDrag = (clientY: number) => {
    if (dragStartYRef.current !== null && dragMovedRef.current) {
      const deltaY = clientY - dragStartYRef.current;
      if (deltaY <= -32) {
        stepSnap(1);
      } else if (deltaY >= 32) {
        stepSnap(-1);
      }
      suppressNextClickRef.current = true;
    }
    dragStartYRef.current = null;
    dragMovedRef.current = false;
    setIsDragging(false);
  };

  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    finishDrag(e.clientY);
  };

  const handlePointerCancel = () => {
    dragStartYRef.current = null;
    dragMovedRef.current = false;
    setIsDragging(false);
  };

  const handleClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    cycleSnap();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      stepSnap(1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      stepSnap(-1);
    }
  };

  return (
    <section
      data-testid="bottom-sheet"
      data-snap={currentSnap}
      aria-label={title}
      className={cn(
        'flex flex-col overflow-hidden rounded-t-sheet border border-hairline bg-card shadow-floating',
        'max-h-[90svh] transition-[height] duration-sheet ease-standard',
        SNAP_HEIGHT_CLASSES[currentSnap],
        className,
      )}
      style={{ paddingBlockEnd: 'max(16px, env(safe-area-inset-bottom, 0px))' }}
    >
      <div className="visually-hidden" aria-live="polite">
        {`${title}: ${SNAP_LABELS[currentSnap]}`}
      </div>

      <div className="shrink-0 border-b border-hairline px-4 pt-2 pb-3">
        <button
          type="button"
          data-testid="bottom-sheet-handle"
          data-dragging={isDragging ? 'true' : 'false'}
          aria-label="تغيير ارتفاع قائمة النتائج — استخدم الأسهم أو اضغط للتبديل"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          className="drag-handle flex min-h-[44px] w-full flex-col items-center justify-center gap-1.5 rounded-control hover:bg-raised"
        >
          <span aria-hidden="true" className="h-1 w-10 rounded-full bg-hairline" />
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted">
            <DirectionalIcon
              icon={ChevronUp}
              size={16}
              className={cn(
                'transition-transform duration-fast ease-standard',
                currentSnap === 'expanded' && 'rotate-180',
              )}
            />
            <span>{SNAP_LABELS[currentSnap]}</span>
          </span>
        </button>

        <div className="mt-1 flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold leading-[1.35] text-primary">{title}</h2>
          {subtitle ? <span className="text-[13px] text-secondary">{subtitle}</span> : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>

      {footer ? <div className="shrink-0 border-t border-hairline px-4 pt-3">{footer}</div> : null}
    </section>
  );
}
