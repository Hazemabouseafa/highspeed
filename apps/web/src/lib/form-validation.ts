'use client';

import { useCallback, useEffect, useRef, useState, type FocusEvent, type FormEvent } from 'react';

export interface FieldValidationResult {
  valid: boolean;
  errorMessage: string | null;
}

export type FieldValidatorMap<K extends string> = Record<K, (value: string) => string | null>;

/**
 * Implements Modern Web Guidance `validate-input-after-interaction`:
 * - Fields start with `aria-invalid="false"` and no error ID in `aria-describedby`
 * - Errors display and link into `aria-describedby` ONLY after user blur or form submit attempt
 * - Valid corrections clear error state immediately on input
 * - Uses one polite page-level announcement region rather than per-field live regions
 */
export function useFormInteractionValidation<K extends string>(
  validators: FieldValidatorMap<K>,
  fieldLabels: Record<K, string>,
) {
  const [interactedFields, setInteractedFields] = useState<Partial<Record<K, boolean>>>({});
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<K, string>>>({});
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const announceTimerRef = useRef<number | null>(null);
  const inputRefs = useRef<Partial<Record<K, HTMLInputElement | null>>>({});

  useEffect(() => {
    return () => {
      if (announceTimerRef.current !== null) {
        window.clearTimeout(announceTimerRef.current);
      }
    };
  }, []);

  const scheduleAnnouncement = useCallback((text: string) => {
    if (announceTimerRef.current !== null) {
      window.clearTimeout(announceTimerRef.current);
    }
    setLiveAnnouncement('');
    announceTimerRef.current = window.setTimeout(() => {
      setLiveAnnouncement(text);
    }, 250);
  }, []);

  const registerInputRef = useCallback(
    (field: K) => (el: HTMLInputElement | null) => {
      inputRefs.current[field] = el;
    },
    [],
  );

  const commitFieldValidation = useCallback(
    (field: K, value: string, shouldAnnounce = true): string | null => {
      const error = validators[field](value);
      setInteractedFields((prev) => ({ ...prev, [field]: true }));
      setFieldErrors((prev) => {
        const next = { ...prev };
        if (error) {
          next[field] = error;
        } else {
          delete next[field];
        }
        return next;
      });

      const el = inputRefs.current[field];
      if (el) {
        el.classList.toggle('user-invalid-fallback', Boolean(error));
        el.classList.toggle('user-valid-fallback', !error && value.trim().length > 0);
      }

      if (shouldAnnounce) {
        if (error) {
          scheduleAnnouncement(`${fieldLabels[field]}: ${error}`);
        } else {
          setLiveAnnouncement('');
        }
      }
      return error;
    },
    [fieldLabels, scheduleAnnouncement, validators],
  );

  const handleFieldBlur = useCallback(
    (field: K) => (event: FocusEvent<HTMLInputElement>) => {
      if (interactedFields[field] || event.currentTarget.value.length > 0) {
        commitFieldValidation(field, event.currentTarget.value, true);
      }
    },
    [commitFieldValidation, interactedFields],
  );

  const handleFieldChange = useCallback(
    (field: K, nextValue: string) => {
      setInteractedFields((prev) => ({ ...prev, [field]: true }));
      if (fieldErrors[field] !== undefined) {
        commitFieldValidation(field, nextValue, false);
      }
    },
    [commitFieldValidation, fieldErrors],
  );

  const handleFieldInvalid = useCallback(
    (field: K) => (event: FormEvent<HTMLInputElement>) => {
      event.preventDefault();
      commitFieldValidation(field, event.currentTarget.value, false);
    },
    [commitFieldValidation],
  );

  const validateAllAndFocusFirst = useCallback(
    (values: Record<K, string>): boolean => {
      const keys = Object.keys(validators) as K[];
      let firstInvalidField: K | null = null;

      for (const field of keys) {
        const err = commitFieldValidation(field, values[field] ?? '', false);
        if (err && firstInvalidField === null) {
          firstInvalidField = field;
        }
      }

      if (firstInvalidField !== null) {
        inputRefs.current[firstInvalidField]?.focus();
        return false;
      }
      return true;
    },
    [commitFieldValidation, validators],
  );

  const getFieldAria = useCallback(
    (field: K, errorId: string, hintIds: string[] = []) => {
      const errorText = fieldErrors[field];
      const isInvalid = Boolean(errorText);
      const describedByIds = [...hintIds];
      if (isInvalid) {
        describedByIds.push(errorId);
      }
      return {
        isInvalid,
        errorText: errorText ?? null,
        ariaInvalid: isInvalid ? ('true' as const) : ('false' as const),
        ariaDescribedBy: describedByIds.length > 0 ? describedByIds.join(' ') : undefined,
      };
    },
    [fieldErrors],
  );

  return {
    registerInputRef,
    handleFieldBlur,
    handleFieldChange,
    handleFieldInvalid,
    validateAllAndFocusFirst,
    getFieldAria,
    liveAnnouncement,
  };
}
