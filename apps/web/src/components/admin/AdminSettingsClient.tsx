'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, ErrorState, SkeletonBlock } from '@/components/primitives';
import {
  getAdminSettings,
  isAdminAbortError,
  resolveAdminErrorMessage,
  updateAdminSettings,
} from '@/lib/admin-api';
import { useAuth } from '@/lib/auth-context';
import { AdminShellBoundary } from './AdminShell';
import { AdminFeedbackBanner } from './AdminUI';

function AdminSettingsContent() {
  const { applyBranding, refreshBranding } = useAuth();

  const [companyName, setCompanyName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [supportWhatsapp, setSupportWhatsapp] = useState('');
  const [currency, setCurrency] = useState('EGP');
  const [timezone, setTimezone] = useState('Africa/Cairo');
  const [holdTtlSeconds, setHoldTtlSeconds] = useState('600');
  const [cancellationCutoffMinutes, setCancellationCutoffMinutes] = useState('60');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const s = await getAdminSettings(controller.signal);
        if (!active) return;
        setCompanyName(s.companyName);
        setLogoUrl(s.logoUrl ?? '');
        setContactPhone(s.contactPhone ?? '');
        setContactEmail(s.contactEmail ?? '');
        setSupportWhatsapp(s.supportWhatsapp ?? '');
        setCurrency(s.currency);
        setTimezone(s.timezone);
        setHoldTtlSeconds(String(s.holdTtlSeconds));
        setCancellationCutoffMinutes(String(s.cancellationCutoffMinutes));
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل إعدادات النظام'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanName = companyName.trim();
    if (cleanName.length < 2) {
      setFeedback({ type: 'error', message: 'اسم الشركة يجب أن يكون حرفين على الأقل' });
      return;
    }

    const ttl = Number.parseInt(holdTtlSeconds, 10);
    const cutoff = Number.parseInt(cancellationCutoffMinutes, 10);
    if (!Number.isFinite(ttl) || ttl < 60 || ttl > 3600) {
      setFeedback({ type: 'error', message: 'مهلة الحجز المؤقت يجب أن تكون بين 60 و 3600 ثانية' });
      return;
    }
    if (!Number.isFinite(cutoff) || cutoff < 0 || cutoff > 1440) {
      setFeedback({
        type: 'error',
        message: 'مهلة الإلغاء المجاني يجب أن تكون بين 0 و 1440 دقيقة',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const updated = await updateAdminSettings({
        companyName: cleanName,
        logoUrl: logoUrl.trim() || null,
        contactPhone: contactPhone.trim() || null,
        contactEmail: contactEmail.trim() || null,
        supportWhatsapp: supportWhatsapp.trim() || null,
        currency: currency.trim().toUpperCase(),
        timezone: timezone.trim(),
        holdTtlSeconds: ttl,
        cancellationCutoffMinutes: cutoff,
      });
      applyBranding(updated);
      await refreshBranding();
      setFeedback({ type: 'success', message: 'تم حفظ إعدادات النظام وتحديث الهوية بنجاح' });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: resolveAdminErrorMessage(err, 'تعذر حفظ إعدادات النظام'),
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <SkeletonBlock variant="card" label="جارٍ تحميل إعدادات النظام" />;
  }

  if (error) {
    return <ErrorState title="تعذر تحميل إعدادات النظام" description={error} onRetry={reload} />;
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      <section
        aria-labelledby="system-settings-heading"
        className="rounded-card border border-hairline bg-card p-5 shadow-card"
      >
        <h2 id="system-settings-heading" className="text-lg font-semibold text-primary">
          هوية الشركة وسياسات التشغيل العامة
        </h2>
        <p className="mt-1 text-sm text-secondary">
          تنعكس هذه الإعدادات مباشرة على ترويسات البوابة العامة وبوابة العميل والسائق
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-company-name" className="text-sm font-medium text-primary">
                اسم الشركة
              </label>
              <input
                id="set-company-name"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="sf-input px-3 text-base"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-logo-url" className="text-sm font-medium text-primary">
                رابط الشعار (URL أو مسار /uploads)
              </label>
              <input
                id="set-logo-url"
                type="text"
                dir="ltr"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                className="sf-input px-3 text-base"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-contact-phone" className="text-sm font-medium text-primary">
                هاتف التواصل المصري
              </label>
              <input
                id="set-contact-phone"
                type="tel"
                dir="ltr"
                inputMode="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="sf-input px-3 font-mono text-base tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-contact-email" className="text-sm font-medium text-primary">
                البريد الإلكتروني للتواصل
              </label>
              <input
                id="set-contact-email"
                type="email"
                dir="ltr"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="sf-input px-3 text-base"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-whatsapp" className="text-sm font-medium text-primary">
                رقم واتساب الدعم
              </label>
              <input
                id="set-whatsapp"
                type="tel"
                dir="ltr"
                inputMode="tel"
                value={supportWhatsapp}
                onChange={(e) => setSupportWhatsapp(e.target.value)}
                className="sf-input px-3 font-mono text-base tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-currency" className="text-sm font-medium text-primary">
                العملة الافتراضية
              </label>
              <input
                id="set-currency"
                type="text"
                dir="ltr"
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="sf-input px-3 font-mono text-base"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-timezone" className="text-sm font-medium text-primary">
                المنطقة الزمنية
              </label>
              <input
                id="set-timezone"
                type="text"
                dir="ltr"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="sf-input px-3 font-mono text-base"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-hold-ttl" className="text-sm font-medium text-primary">
                مهلة الحجز المؤقت (ثانية)
              </label>
              <input
                id="set-hold-ttl"
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={holdTtlSeconds}
                onChange={(e) => setHoldTtlSeconds(e.target.value.replace(/\D/g, ''))}
                className="sf-input px-3 font-mono text-base tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="set-cancel-cutoff" className="text-sm font-medium text-primary">
                مهلة الإلغاء قبل الانطلاق (دقيقة)
              </label>
              <input
                id="set-cancel-cutoff"
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={cancellationCutoffMinutes}
                onChange={(e) => setCancellationCutoffMinutes(e.target.value.replace(/\D/g, ''))}
                className="sf-input px-3 font-mono text-base tabular-nums"
              />
            </div>
          </div>

          <div className="flex justify-end border-t border-hairline pt-4">
            <Button type="submit" variant="primary" size="md" disabled={saving}>
              {saving ? 'جارٍ الحفظ' : 'حفظ الإعدادات'}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}

export function AdminSettingsClient() {
  return (
    <AdminShellBoundary>
      <AdminSettingsContent />
    </AdminShellBoundary>
  );
}
