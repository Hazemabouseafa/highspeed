'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const DRAFT_KEY_PREFIX = 'sf_draft:';
const DEFAULT_DRAFT_TTL_MS = 30 * 60 * 1000;

const FORBIDDEN_DRAFT_KEY_PATTERN =
  /(?:token|jwt|password|secret|authorization|cookie|csrf|otp|pin)/i;

interface StoredDraftEnvelope<T> {
  savedAt: number;
  data: T;
}

export interface UsePersistentDraftOptions<T> {
  ttlMs?: number;
  sanitize?: (value: T) => T;
}

export interface UsePersistentDraftResult<T> {
  draft: T;
  setDraft: (next: T | ((prev: T) => T)) => void;
  updateDraft: (patch: Partial<T>) => void;
  clearDraft: () => void;
  hasDraft: boolean;
  restoredFromDraft: boolean;
}

function stripForbiddenKeys(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map(stripForbiddenKeys);
  }
  if (typeof input === 'object' && input !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (FORBIDDEN_DRAFT_KEY_PATTERN.test(key)) {
        continue;
      }
      out[key] = stripForbiddenKeys(value);
    }
    return out;
  }
  return input;
}

function readDraftFromSessionStorage<T>(
  storageKey: string,
  ttlMs: number,
  fallback: T,
  sanitize?: (value: T) => T,
): T | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraftEnvelope<unknown>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt) ||
      Date.now() - parsed.savedAt > ttlMs
    ) {
      window.sessionStorage.removeItem(storageKey);
      return null;
    }
    const clean = stripForbiddenKeys(parsed.data) as T;
    const merged =
      typeof fallback === 'object' &&
      fallback !== null &&
      !Array.isArray(fallback) &&
      typeof clean === 'object' &&
      clean !== null &&
      !Array.isArray(clean)
        ? { ...fallback, ...clean }
        : clean;
    return sanitize ? sanitize(merged) : merged;
  } catch {
    return null;
  }
}

function writeDraftToSessionStorage<T>(
  storageKey: string,
  data: T,
  sanitize?: (value: T) => T,
): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const cleaned = stripForbiddenKeys(sanitize ? sanitize(data) : data) as T;
    const envelope: StoredDraftEnvelope<T> = {
      savedAt: Date.now(),
      data: cleaned,
    };
    window.sessionStorage.setItem(storageKey, JSON.stringify(envelope));
  } catch {
    // Ignore storage quota/privacy-mode errors gracefully
  }
}

/**
 * Persists non-sensitive booking search/form drafts in sessionStorage with a 30-minute TTL.
 * Never persists auth tokens or passwords.
 */
export function usePersistentDraft<T extends Record<string, unknown>>(
  key: string,
  initialValue: T,
  options: UsePersistentDraftOptions<T> = {},
): UsePersistentDraftResult<T> {
  const ttlMs = options.ttlMs ?? DEFAULT_DRAFT_TTL_MS;
  const storageKey = `${DRAFT_KEY_PREFIX}${key}`;
  const initialRef = useRef<T>(initialValue);
  const sanitizeRef = useRef(options.sanitize);

  useEffect(() => {
    sanitizeRef.current = options.sanitize;
  }, [options.sanitize]);

  const [draft, setDraftState] = useState<T>(initialValue);
  const draftRef = useRef<T>(initialValue);
  const [hasDraft, setHasDraft] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    const restored = readDraftFromSessionStorage<T>(
      storageKey,
      ttlMs,
      initialRef.current,
      sanitizeRef.current,
    );
    if (restored !== null) {
      draftRef.current = restored;
      setDraftState(restored);
      setHasDraft(true);
      setRestoredFromDraft(true);
    }
  }, [storageKey, ttlMs]);

  const setDraft = useCallback(
    (next: T | ((prev: T) => T)) => {
      const resolved = typeof next === 'function' ? next(draftRef.current) : next;
      const sanitized = stripForbiddenKeys(
        sanitizeRef.current ? sanitizeRef.current(resolved) : resolved,
      ) as T;
      draftRef.current = sanitized;
      setDraftState(sanitized);
      writeDraftToSessionStorage(storageKey, sanitized);
      setHasDraft(true);
    },
    [storageKey],
  );

  const updateDraft = useCallback(
    (patch: Partial<T>) => {
      setDraft((prev) => ({
        ...prev,
        ...(stripForbiddenKeys(patch) as Partial<T>),
      }));
    },
    [setDraft],
  );

  const clearDraft = useCallback(() => {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors
      }
    }
    draftRef.current = initialRef.current;
    setDraftState(initialRef.current);
    setHasDraft(false);
    setRestoredFromDraft(false);
  }, [storageKey]);

  return {
    draft,
    setDraft,
    updateDraft,
    clearDraft,
    hasDraft,
    restoredFromDraft,
  };
}
