'use client';

import { AlertCircle, Eye, EyeOff, Lock, Mail, Phone, User } from 'lucide-react';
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

function validateFullName(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'الاسم الكامل مطلوب';
  }
  if (trimmed.length < 2) {
    return 'الاسم الكامل يجب أن يكون حرفين على الأقل';
  }
  if (trimmed.length > 160) {
    return 'الاسم الكامل طويل جداً';
  }
  return null;
}

function validatePhone(raw: string): string | null {
  const compacted = raw.trim().replace(/[\s()-]+/g, '');
  if (!compacted) {
    return 'رقم الهاتف المصري مطلوب';
  }
  if (!EGYPT_PHONE_PATTERN.test(compacted)) {
    return 'يرجى إدخال رقم هاتف مصري صحيح يبدأ بـ 010 أو 011 أو 012 أو 015';
  }
  return null;
}

function validateOptionalEmail(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!EMAIL_PATTERN.test(trimmed)) {
    return 'يرجى إدخال بريد إلكتروني صحيح مثل name@example.com';
  }
  return null;
}

function validateNewPassword(raw: string): string | null {
  if (!raw) {
    return 'كلمة المرور مطلوبة';
  }
  if (raw.length < 8) {
    return 'كلمة المرور يجب أن تكون 8 أحرف على الأقل';
  }
  if (raw.length > 128) {
    return 'كلمة المرور يجب ألا تتجاوز 128 حرفاً';
  }
  return null;
}

const REGISTER_VALIDATORS = {
  fullName: validateFullName,
  phone: validatePhone,
  email: validateOptionalEmail,
  password: validateNewPassword,
};

const REGISTER_LABELS = {
  fullName: 'الاسم الكامل',
  phone: 'رقم الهاتف المصري',
  email: 'البريد الإلكتروني',
  password: 'كلمة المرور',
};

export default function RegisterPage() {
  const router = useRouter();
  const { branding, register, getDefaultRedirectPath } = useAuth();

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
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
  } = useFormInteractionValidation<'fullName' | 'phone' | 'email' | 'password'>(
    REGISTER_VALIDATORS,
    REGISTER_LABELS,
  );

  const handleSubmit = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      setSubmitError(null);

      const isValid = validateAllAndFocusFirst({ fullName, phone, email, password });
      if (!isValid) {
        return;
      }

      setSubmitting(true);
      try {
        const user = await register({
          fullName,
          phone,
          email: email.trim() || undefined,
          password,
          preferredLocale: 'ar',
        });
        router.replace(getDefaultRedirectPath(user.primaryRole));
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setSubmitError(err.message);
        } else {
          setSubmitError('تعذر إنشاء الحساب حالياً، يرجى المحاولة مرة أخرى');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [email, fullName, getDefaultRedirectPath, password, phone, register, router, validateAllAndFocusFirst],
  );

  const fullNameAria = getFieldAria('fullName', 'register-fullname-error');
  const phoneAria = getFieldAria('phone', 'register-phone-error', ['register-phone-hint']);
  const emailAria = getFieldAria('email', 'register-email-error', ['register-email-hint']);
  const passwordAria = getFieldAria('password', 'register-password-error', [
    'register-password-rules',
  ]);

  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader subtitle="تسجيل عميل جديد" />

      <main id="main-content" className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 py-8 sm:py-12">
        <div className="visually-hidden" aria-live="polite">
          {liveAnnouncement}
        </div>

        <section
          aria-labelledby="register-heading"
          className="rounded-card-lg border border-hairline bg-card p-6 shadow-card"
        >
          <div className="flex flex-col gap-1.5">
            <h1 id="register-heading" className="font-display text-2xl font-extrabold leading-[1.3] text-primary">
              إنشاء حساب عميل
            </h1>
            <p className="text-sm text-secondary">
              أنشئ حساباً لحجز المقاعد أو المركبات ومتابعة رحلاتك في {branding.companyName}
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
              <label htmlFor="register-fullname" className="text-sm font-medium text-primary">
                الاسم الكامل <span aria-hidden="true">*</span>
              </label>
              <div className="sf-input-shell flex items-center gap-2.5 px-3 focus-within:border-accent-primary">
                <span aria-hidden="true" className="shrink-0 text-muted">
                  <DirectionalIcon icon={User} size={18} />
                </span>
                <input
                  ref={registerInputRef('fullName')}
                  id="register-fullname"
                  name="fullName"
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  minLength={2}
                  maxLength={160}
                  required
                  value={fullName}
                  aria-invalid={fullNameAria.ariaInvalid}
                  aria-describedby={fullNameAria.ariaDescribedBy}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFullName(val);
                    handleFieldChange('fullName', val);
                  }}
                  onBlur={handleFieldBlur('fullName')}
                  onInvalid={handleFieldInvalid('fullName')}
                  className="sf-input-control text-base"
                />
              </div>
              {fullNameAria.isInvalid ? (
                <div
                  id="register-fullname-error"
                  className="flex items-center gap-1.5 text-[13px] font-medium"
                  style={{ color: 'var(--status-danger)' }}
                >
                  <DirectionalIcon icon={AlertCircle} size={16} className="shrink-0" />
                  <span>{fullNameAria.errorText}</span>
                </div>
              ) : null}
            </div>

            <div className="sf-field flex flex-col gap-1.5">
              <label htmlFor="register-phone" className="text-sm font-medium text-primary">
                رقم الهاتف المصري <span aria-hidden="true">*</span>
              </label>
              <span id="register-phone-hint" className="text-[13px] text-muted">
                11 رقماً يبدأ بـ <Bdi ltr mono>010</Bdi> أو <Bdi ltr mono>011</Bdi> أو{' '}
                <Bdi ltr mono>012</Bdi> أو <Bdi ltr mono>015</Bdi>
              </span>
              <div className="sf-input-shell flex items-center gap-2.5 px-3 focus-within:border-accent-primary">
                <span aria-hidden="true" className="shrink-0 text-muted">
                  <DirectionalIcon icon={Phone} size={18} />
                </span>
                <input
                  ref={registerInputRef('phone')}
                  id="register-phone"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  autoComplete="tel"
                  spellCheck={false}
                  enterKeyHint="next"
                  required
                  pattern="^(?:\+20|0020|0)1[0125]\d{8}$"
                  value={phone}
                  aria-invalid={phoneAria.ariaInvalid}
                  aria-describedby={phoneAria.ariaDescribedBy}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPhone(val);
                    handleFieldChange('phone', val);
                  }}
                  onBlur={handleFieldBlur('phone')}
                  onInvalid={handleFieldInvalid('phone')}
                  className="sf-input-control font-mono text-base tabular-nums"
                />
              </div>
              {phoneAria.isInvalid ? (
                <div
                  id="register-phone-error"
                  className="flex items-center gap-1.5 text-[13px] font-medium"
                  style={{ color: 'var(--status-danger)' }}
                >
                  <DirectionalIcon icon={AlertCircle} size={16} className="shrink-0" />
                  <span>{phoneAria.errorText}</span>
                </div>
              ) : null}
            </div>

            <div className="sf-field flex flex-col gap-1.5">
              <label htmlFor="register-email" className="text-sm font-medium text-primary">
                البريد الإلكتروني (اختياري)
              </label>
              <span id="register-email-hint" className="text-[13px] text-muted">
                لاستلام تفاصيل الحجوزات مثل <Bdi ltr>name@example.com</Bdi>
              </span>
              <div className="sf-input-shell flex items-center gap-2.5 px-3 focus-within:border-accent-primary">
                <span aria-hidden="true" className="shrink-0 text-muted">
                  <DirectionalIcon icon={Mail} size={18} />
                </span>
                <input
                  ref={registerInputRef('email')}
                  id="register-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  dir="ltr"
                  autoComplete="email"
                  spellCheck={false}
                  autoCapitalize="none"
                  enterKeyHint="next"
                  value={email}
                  aria-invalid={emailAria.ariaInvalid}
                  aria-describedby={emailAria.ariaDescribedBy}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEmail(val);
                    handleFieldChange('email', val);
                  }}
                  onBlur={handleFieldBlur('email')}
                  onInvalid={handleFieldInvalid('email')}
                  className="sf-input-control text-base"
                />
              </div>
              {emailAria.isInvalid ? (
                <div
                  id="register-email-error"
                  className="flex items-center gap-1.5 text-[13px] font-medium"
                  style={{ color: 'var(--status-danger)' }}
                >
                  <DirectionalIcon icon={AlertCircle} size={16} className="shrink-0" />
                  <span>{emailAria.errorText}</span>
                </div>
              ) : null}
            </div>

            <div className="sf-field flex flex-col gap-1.5">
              <label htmlFor="register-password" className="text-sm font-medium text-primary">
                كلمة المرور <span aria-hidden="true">*</span>
              </label>
              <ul
                id="register-password-rules"
                className="sf-rules-list list-disc ps-5 text-[13px] text-muted"
              >
                <li>8 أحرف على الأقل وبحد أقصى 128 حرفاً</li>
                <li>يفضّل الجمع بين الحروف والأرقام لحماية حسابك</li>
              </ul>
              <div className="sf-input-shell flex items-center gap-2 ps-3 pe-1 focus-within:border-accent-primary">
                <span aria-hidden="true" className="shrink-0 text-muted">
                  <DirectionalIcon icon={Lock} size={18} />
                </span>
                <input
                  ref={registerInputRef('password')}
                  id="register-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  enterKeyHint="done"
                  minLength={8}
                  maxLength={128}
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
                  id="register-password-error"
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
              {submitting ? 'جارٍ إنشاء الحساب' : 'إنشاء حساب'}
            </Button>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4 text-sm">
            <span className="text-secondary">لديك حساب بالفعل؟</span>
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center font-medium text-accent-primary hover:underline"
            >
              تسجيل الدخول
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
