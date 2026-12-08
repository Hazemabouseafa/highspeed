import { ArrowRight, Bus, Compass, Navigation, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { Bdi, DirectionalIcon } from '@/components/primitives';

const PORTAL_SURFACES = [
  {
    id: 'customer',
    title: 'بوابة العميل',
    surfaceLabel: 'خريطة تفاعلية ولوح سفلي',
    summary:
      'البحث اليدوي أو الجغرافي عن الرحلات الثابتة والمرنة، اختيار حجز مقعد أو مركبة كاملة، ومتابعة موقع المركبة الفعلي.',
    icon: Compass,
    actionHref: '/design-system#customer-primitives',
    actionLabel: 'مكونات العميل',
  },
  {
    id: 'driver',
    title: 'بوابة السائق',
    surfaceLabel: 'تباين نهاري عالٍ داخل المقصورة',
    summary:
      'شاشة الرحلة الحالية بأزرار لمس واسعة، قائمة طلبات الرحلات المرنة، تأكيد استلام النقدية، وتنقل سفلي من 4 تبويبات.',
    icon: Navigation,
    actionHref: '/design-system#driver-primitives',
    actionLabel: 'مكونات السائق',
  },
  {
    id: 'admin',
    title: 'لوحة العمليات الإدارية',
    surfaceLabel: 'شريط جانبي داكن وجداول متكيفة',
    summary:
      'تشغيل الأسطول عبر 19 قسماً إدارياً، مراقبة حالة إشارات GPS، وإدارة التسعير والصلاحيات وسجلات المراجعة.',
    icon: ShieldCheck,
    actionHref: '/design-system#admin-primitives',
    actionLabel: 'مكونات الإدارة',
  },
] as const;

export default function HomePage() {
  return (
    <div className="min-h-screen bg-canvas text-primary">
      <header className="border-b border-hairline bg-card">
        <div className="mx-auto flex min-h-[56px] max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-control bg-accent-primary text-accent-primary-fg">
              <DirectionalIcon icon={Bus} size={18} />
            </span>
            <span className="text-base font-semibold text-primary">منصة الأسطول الذكي</span>
          </div>

          <Link
            href="/design-system"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-control border border-hairline bg-raised px-4 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-card"
          >
            <span>نظام التصميم والمكونات</span>
            <DirectionalIcon icon={ArrowRight} directional size={16} />
          </Link>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <section className="rounded-card-lg border border-hairline bg-card p-6 shadow-card sm:p-8">
          <h1 className="text-2xl font-semibold leading-[1.3] text-primary sm:text-[32px]">
            منصة إدارة وحجز أسطول النقل الذكي
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-[1.7] text-secondary">
            نظام موحد لإدارة رحلات الخطوط الثابتة والرحلات المرنة في مصر، يدعم حجز المقاعد أو المركبة
            الكاملة مع عرض واضح لدقة إشارة <Bdi ltr>GPS</Bdi> وتكامل المدفوعات النقدية والإلكترونية
            بتوقيت القاهرة (<Bdi ltr>Africa/Cairo</Bdi>) والعملة (<Bdi ltr>EGP</Bdi>).
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href="/design-system"
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-control bg-accent-primary px-5 text-base font-medium text-accent-primary-fg shadow-control transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
            >
              <span>معاينة نظام التصميم والمكونات</span>
              <DirectionalIcon icon={ArrowRight} directional size={18} />
            </Link>
          </div>
        </section>

        <section aria-labelledby="portals-heading" className="mt-8">
          <h2 id="portals-heading" className="text-xl font-semibold leading-[1.35] text-primary">
            نطاقات التشغيل والواجهات
          </h2>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {PORTAL_SURFACES.map((portal) => (
              <article
                key={portal.id}
                className="flex flex-col justify-between rounded-card border border-hairline bg-card p-5 shadow-card"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-control bg-raised text-accent-primary">
                      <DirectionalIcon icon={portal.icon} size={20} />
                    </span>
                    <span className="rounded-tag bg-raised px-2.5 py-1 text-[13px] font-medium text-secondary">
                      {portal.surfaceLabel}
                    </span>
                  </div>
                  <h3 className="mt-4 text-lg font-semibold leading-[1.35] text-primary">
                    {portal.title}
                  </h3>
                  <p className="mt-2 text-sm leading-[1.65] text-secondary">{portal.summary}</p>
                </div>

                <div className="mt-5 pt-3 border-t border-hairline">
                  <Link
                    href={portal.actionHref}
                    className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-accent-primary hover:underline"
                  >
                    <span>{portal.actionLabel}</span>
                    <DirectionalIcon icon={ArrowRight} directional size={16} />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
