'use client';

import { ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bdi, Button, DirectionalIcon, ErrorState, SkeletonBlock } from '@/components/primitives';
import {
  getAdminSettings,
  isAdminAbortError,
  listAdminPayments,
  resolveAdminErrorMessage,
  updateAdminSettings,
} from '@/lib/admin-api';
import { useAuth, type PublicBrandingSettings } from '@/lib/auth-context';
import { AdminShellBoundary } from './AdminShell';
import { AdminFeedbackBanner } from './AdminUI';

function AdminPaymentSettingsContent() {
  const { applyBranding } = useAuth();
  const [settings, setSettings] = useState<PublicBrandingSettings | null>(null);
  const [onlineProviderSummary, setOnlineProviderSummary] = useState<string>('vendor-neutral');
  const [currency, setCurrency] = useState('EGP');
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
        const [sRes, payRes] = await Promise.all([
          getAdminSettings(controller.signal),
          listAdminPayments({ limit: 5 }, controller.signal).catch(() => null),
        ]);
        if (!active) return;
        setSettings(sRes);
        setCurrency(sRes.currency);
        setHoldTtlSeconds(String(sRes.holdTtlSeconds));
        setCancellationCutoffMinutes(String(sRes.cancellationCutoffMinutes));
        const firstOnline = payRes?.items.find((p) => p.providerKey && p.providerKey !== 'cash');
        if (firstOnline) {
          setOnlineProviderSummary(firstOnline.providerKey);
        }
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل إعدادات بوابة الدفع'));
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

  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const ttl = Number.parseInt(holdTtlSeconds, 10);
    const cutoff = Number.parseInt(cancellationCutoffMinutes, 10);

    if (!/^[A-Za-z]{3}$/.test(currency.trim())) {
      setFeedback({ type: 'error', message: 'رمز العملة يجب أن يتكون من 3 أحرف مثل EGP' });
      return;
    }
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
        currency: currency.trim().toUpperCase(),
        holdTtlSeconds: ttl,
        cancellationCutoffMinutes: cutoff,
      });
      setSettings(updated);
      applyBranding(updated);
      setFeedback({ type: 'success', message: 'تم تحديث سياسات الدفع والمهل بنجاح' });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: resolveAdminErrorMessage(err, 'تعذر حفظ إعدادات الدفع'),
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <SkeletonBlock variant="card" label="جارٍ تحميل إعدادات بوابة الدفع" />;
  }

  if (error || !settings) {
    return (
      <ErrorState
        title="تعذر تحميل إعدادات الدفع"
        description={error ?? 'بيانات الإعدادات غير متاحة'}
        onRetry={reload}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      <section
        aria-labelledby="payment-gateway-security-heading"
        className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-5 shadow-card"
      >
        <div className="flex items-center gap-2.5">
          <DirectionalIcon icon={ShieldCheck} size={20} className="text-accent-primary" />
          <h2 id="payment-gateway-security-heading" className="text-lg font-semibold text-primary">
            حالة بوابة الدفع الإلكتروني والأمان
          </h2>
        </div>

        <p className="text-sm leading-[1.7] text-secondary">
          يعمل التكامل مع الدفع الإلكتروني عبر محوّل محايد المورد (<Bdi ltr mono>{onlineProviderSummary}</Bdi>)
          مع التحقق الصارم من التوقيع الرقمي{' '}
          <Bdi ltr mono>HMAC-SHA256</Bdi>، ومنع التكرار عبر{' '}
          <Bdi ltr mono>Idempotency-Key</Bdi>. في حال عدم تفعيل مفاتيح البوابة في متغيرات البيئة، يظل التحصيل النقدي متاحاً وتُعرض للعميل رسالة التحويل التلقائي للدفع نقداً.
        </p>

        <dl className="grid gap-3 rounded-card border border-hairline bg-raised p-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-[13px] text-muted">الدفع النقدي</dt>
            <dd className="font-semibold text-status-positive">مفعّل للسائق والإدارة</dd>
          </div>
          <div>
            <dt className="text-[13px] text-muted">ترويسات Webhook المدعومة</dt>
            <dd className="font-mono text-[13px] text-primary">
              <Bdi ltr>X-Payment-Signature</Bdi>
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-muted">تعديل مفاتيح البوابة</dt>
            <dd className="text-primary">تُدار حصراً من بيئة الخادم الآمنة</dd>
          </div>
        </dl>
      </section>

      <section
        aria-labelledby="payment-policy-heading"
        className="rounded-card border border-hairline bg-card p-5 shadow-card"
      >
        <h2 id="payment-policy-heading" className="text-lg font-semibold text-primary">
          سياسات العملة ومهل الحجز والإلغاء
        </h2>
        <form onSubmit={(e) => void handleSave(e)} className="mt-4 flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ps-currency" className="text-sm font-medium text-primary">
                العملة (ISO-4217)
              </label>
              <input
                id="ps-currency"
                type="text"
                dir="ltr"
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="sf-input px-3 font-mono text-base"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="ps-hold-ttl" className="text-sm font-medium text-primary">
                مهلة انتظار السداد (ثانية)
              </label>
              <input
                id="ps-hold-ttl"
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={holdTtlSeconds}
                onChange={(e) => setHoldTtlSeconds(e.target.value.replace(/\D/g, ''))}
                className="sf-input px-3 font-mono text-base tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="ps-cancel-cutoff" className="text-sm font-medium text-primary">
                حد الإلغاء قبل الانطلاق (دقيقة)
              </label>
              <input
                id="ps-cancel-cutoff"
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
              {saving ? 'جارٍ الحفظ' : 'حفظ سياسات الدفع'}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}

export function AdminPaymentSettingsClient() {
  return (
    <AdminShellBoundary>
      <AdminPaymentSettingsContent />
    </AdminShellBoundary>
  );
}
