'use client';

import { AlertCircle, Eye, EyeOff, Lock, UserCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState, type FormEvent } from 'react';
import { Bdi, Button, DirectionalIcon } from '@/components/primitives';
import { PortalHeader } from '@/components/ui';
import { ApiRequestError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useFormInteractionValidation } from '@/lib/form-validation';

const EGYPT_PHONE_PATTERN = /^(?:\+20|0020|0)1[0125]\d{8}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateLoginIdentifier(raw: string): string | null {
  const value = raw.trim();
  if (!value) {
    return 'يرجى إدخال رقم الهاتف أو البريد الإلكتروني';
  }
  const compacted = value.replace(/[\s()-]+/g, '');
  if (compacted.includes('@')) {
    return EMAIL_PATTERN.test(compacted)
      ? null
      : 'يرجى إدخال بريد إلكتروني صحيح مثل name@example.com';
  }
  return EGYPT_PHONE_PATTERN.test(compacted)
    ? null
    : 'يرجى إدخال رقم هاتف مصري صحيح مثل 01012345678 أو بريد إلكتروني صالح';
}

function validateLoginPassword(raw: string): string | null {
  if (!raw || raw.length === 0) {
    return 'يرجى إدخال كلمة المرور';
  }
  return null;
}

function resolveSafeRedirect(rawRedirect: string | null, fallback: string): string {
  if (!rawRedirect) return fallback;
  const trimmed = rawRedirect.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, 'https://app.local');
    if (parsed.origin !== 'https://app.local') {
      return fallback;
    }
  } catch {
    return fallback;
  }
  return trimmed;
}

const LOGIN_VALIDATORS = {
  identifier: validateLoginIdentifier,
  password: validateLoginPassword,
};

const LOGIN_LABELS = {
  identifier: 'رقم الهاتف أو البريد الإلكتروني',
  password: 'كلمة المرور',
};

function LoginFormContent() {
  const router = useRouter();
  const { branding, login, getDefaultRedirectPath } = useAuth();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    registerInputRef,
    handleFieldBlur,
    handleFieldChange,
    handleFieldInvalid,
    validateAllAndFocusFirst,
    getFieldAria,
    liveAnnouncement,
  } = useFormInteractionValidation<'identifier' | 'password'>(LOGIN_VALIDATORS, LOGIN_LABELS);

  const handleSubmit = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      setSubmitError(null);

      const isValid = validateAllAndFocusFirst({ identifier, password });
      if (!isValid) {
        return;
      }

      setSubmitting(true);
      try {
        const user = await login({ identifier, password });
        const rawRedirect =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('redirect')
            : null;
        const destination = resolveSafeRedirect(
          rawRedirect,
          getDefaultRedirectPath(user.primaryRole),
        );
        router.replace(destination);
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setSubmitError(err.message);
        } else {
          setSubmitError('تعذر تسجيل الدخول حالياً، يرجى المحاولة مرة أخرى');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [getDefaultRedirectPath, identifier, login, password, router, validateAllAndFocusFirst],
  );

  const identifierAria = getFieldAria('identifier', 'login-identifier-error', [
    'login-identifier-hint',
  ]);
  const passwordAria = getFieldAria('password', 'login-password-error');

  return (
    <main id="main-content" className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 py-8 sm:py-12">
      <div className="visually-hidden" aria-live="polite">
        {liveAnnouncement}
      </div>

      <section
        aria-labelledby="login-heading"
        className="rounded-card-lg border border-hairline bg-card p-6 shadow-card"
      >
        <div className="flex flex-col gap-1.5">
          <h1 id="login-heading" className="font-display text-2xl font-extrabold leading-[1.3] text-primary">
            تسجيل الدخول
          </h1>
          <p className="text-sm text-secondary">
            الدخول إلى حسابك في {branding.companyName}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            الحقول المشار إليها بعلامة <span aria-hidden="true">*</span> مطلوبة
          </p>
        </div>

        {submitError ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-control border border-hairline px-3.5 py-3 text-sm font-medium"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              color: 'var(--status-danger)',
            }}
          >
            <DirectionalIcon icon={AlertCircle} size={18} className="mt-0.5 shrink-0" />
            <span>{submitError}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate className="mt-5 flex flex-col gap-4">
          <div className="sf-field flex flex-col gap-1.5">
            <label htmlFor="login-identifier" className="text-sm font-medium text-primary">
              رقم الهاتف أو البريد الإلكتروني <span aria-hidden="true">*</span>
            </label>
            <span id="login-identifier-hint" className="text-[13px] text-muted">
              مثال: <Bdi ltr mono>01012345678</Bdi> أو <Bdi ltr>name@example.com</Bdi>
            </span>
            <div className="sf-input-shell flex items-center gap-2.5 px-3 focus-within:border-accent-primary">
              <span aria-hidden="true" className="shrink-0 text-muted">
                <DirectionalIcon icon={UserCheck} size={18} />
              </span>
              <input
                ref={registerInputRef('identifier')}
                id="login-identifier"
                name="identifier"
                type="text"
                inputMode="email"
                dir="ltr"
                autoComplete="username"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="none"
                enterKeyHint="next"
                required
                value={identifier}
                aria-invalid={identifierAria.ariaInvalid}
                aria-describedby={identifierAria.ariaDescribedBy}
                onChange={(e) => {
                  const val = e.target.value;
                  setIdentifier(val);
                  handleFieldChange('identifier', val);
                }}
                onBlur={handleFieldBlur('identifier')}
                onInvalid={handleFieldInvalid('identifier')}
                className="sf-input-control text-base tabular-nums"
              />
            </div>
            {identifierAria.isInvalid ? (
              <div
                id="login-identifier-error"
                className="flex items-center gap-1.5 text-[13px] font-medium"
                style={{ color: 'var(--status-danger)' }}
              >
                <DirectionalIcon icon={AlertCircle} size={16} className="shrink-0" />
                <span>{identifierAria.errorText}</span>
              </div>
            ) : null}
          </div>

          <div className="sf-field flex flex-col gap-1.5">
            <label htmlFor="login-password" className="text-sm font-medium text-primary">
              كلمة المرور <span aria-hidden="true">*</span>
            </label>
            <div className="sf-input-shell flex items-center gap-2 ps-3 pe-1 focus-within:border-accent-primary">
              <span aria-hidden="true" className="shrink-0 text-muted">
                <DirectionalIcon icon={Lock} size={18} />
              </span>
              <input
                ref={registerInputRef('password')}
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                value={password}
                aria-invalid={passwordAria.ariaInvalid}
                aria-describedby={passwordAria.ariaDescribedBy}
                onChange={(e) => {
                  const val = e.target.value;
                  setPassword(val);
                  handleFieldChange('password', val);
                }}
                onBlur={handleFieldBlur('password')}
                onInvalid={handleFieldInvalid('password')}
                className="sf-input-control text-base"
              />
              <button
                type="button"
                aria-pressed={showPassword}
                aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-control text-muted hover:bg-raised hover:text-primary"
              >
                <DirectionalIcon icon={showPassword ? EyeOff : Eye} size={18} />
              </button>
            </div>
            {passwordAria.isInvalid ? (
              <div
                id="login-password-error"
                className="flex items-center gap-1.5 text-[13px] font-medium"
                style={{ color: 'var(--status-danger)' }}
              >
                <DirectionalIcon icon={AlertCircle} size={16} className="shrink-0" />
                <span>{passwordAria.errorText}</span>
              </div>
            ) : null}
          </div>

          <Button
            type="submit"
            size="lg"
            fullWidth
            disabled={submitting}
            className="mt-2 bg-[#EA580C] font-bold text-white hover:bg-[#C2410C]"
          >
            {submitting ? 'جارٍ تسجيل الدخول' : 'تسجيل الدخول'}
          </Button>
        </form>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4 text-sm">
          <span className="text-secondary">ليس لديك حساب عميل حتى الآن؟</span>
          <Link
            href="/register"
            className="inline-flex min-h-[44px] items-center font-medium text-accent-primary hover:underline"
          >
            إنشاء حساب جديد
          </Link>
        </div>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader subtitle="بوابة الدخول" />
      <LoginFormContent />
    </div>
  );
}
