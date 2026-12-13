'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

export interface TypewriterState {
  displayed: string;
  done: boolean;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function subscribeReducedMotion(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia(REDUCED_MOTION_QUERY);
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onStoreChange);
    return () => mq.removeEventListener('change', onStoreChange);
  }
  mq.addListener(onStoreChange);
  return () => mq.removeListener(onStoreChange);
}

export function getReducedMotionSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function getReducedMotionServerSnapshot(): boolean {
  return false;
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );
}

/**
 * Progressively reveals characters after `startDelay` ms at `speed` ms/char.
 * Immediately returns complete text when `prefers-reduced-motion: reduce` is active.
 */
export function useTypewriter(
  text: string,
  speed = 34,
  startDelay = 500,
): TypewriterState {
  const reducedMotion = usePrefersReducedMotion();
  const [revealedCount, setRevealedCount] = useState<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined' || reducedMotion || text.length === 0) {
      return;
    }

    let intervalId: number | null = null;
    const delayId = window.setTimeout(() => {
      let current = 1;
      setRevealedCount(current);
      intervalId = window.setInterval(() => {
        current += 1;
        if (current >= text.length) {
          setRevealedCount(text.length);
          if (intervalId !== null) {
            window.clearInterval(intervalId);
            intervalId = null;
          }
          return;
        }
        setRevealedCount(current);
      }, speed);
    }, startDelay);

    return () => {
      window.clearTimeout(delayId);
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
    };
  }, [text, speed, startDelay, reducedMotion]);

  if (reducedMotion || text.length === 0) {
    return { displayed: text, done: true };
  }

  const clampedCount = Math.min(text.length, Math.max(0, revealedCount));
  return {
    displayed: text.slice(0, clampedCount),
    done: clampedCount >= text.length,
  };
}
