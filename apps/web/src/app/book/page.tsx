'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { PortalHeader } from '@/components/ui';

/**
 * Direct booking now happens seamlessly on `/`.
 * Any legacy bookmark to `/book` redirects automatically to `/` with zero extra step.
 */
export default function BookRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    const query = typeof window !== 'undefined' ? window.location.search : '';
    router.replace(query ? `/${query}#fixed-routes-runway` : '/#quick-book');
  }, [router]);

  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader subtitle="الحجز المباشر" />
      <main id="main-content" className="mx-auto max-w-xl px-4 py-12 text-center sm:px-6">
        <h1 className="font-display text-2xl font-extrabold text-primary">
          تم دمج الحجز في الصفحة الرئيسية
        </h1>
        <p className="mt-2 text-sm text-secondary">
          يمكنك اختيار الرحلة وحجز مقعدك أو العربية بالكامل مباشرة من الصفحة الرئيسية في خطوة واحدة.
        </p>
        <Link
          href="/#quick-book"
          className="mt-6 inline-flex min-h-[48px] items-center rounded-control bg-[#EA580C] px-6 text-base font-bold text-white hover:bg-[#C2410C]"
        >
          الانتقال للحجز المباشر
        </Link>
      </main>
    </div>
  );
}
