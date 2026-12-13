import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AppUiProviders } from '@/components/ui/AppUiProviders';
import { AuthProvider } from '@/lib/auth-context';
import {
  ibmPlexMono,
  ibmPlexSans,
  ibmPlexSansArabic,
  notoKufiArabic,
} from '@/lib/fonts';
import '@/styles/tokens.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'هاي سبيد للنقل — حجز المقاعد والمركبات وخطوط السير',
  description:
    'منصة هاي سبيد للنقل (High Speed Transportation) لحجز المقاعد والمركبات وخطوط الركاب ومتابعة المواعيد في مصر',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      data-fonts="next"
      className={`${ibmPlexSansArabic.variable} ${ibmPlexSans.variable} ${ibmPlexMono.variable} ${notoKufiArabic.variable}`}
    >
      <body className="min-h-screen bg-canvas text-primary font-sans antialiased">
        <a
          href="#main-content"
          className="visually-hidden fixed start-4 top-4 z-50 inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-4 py-2 text-sm font-medium text-accent-primary-fg shadow-floating"
        >
          تخطي إلى المحتوى الرئيسي
        </a>
        <AuthProvider>
          <AppUiProviders>{children}</AppUiProviders>
        </AuthProvider>
      </body>
    </html>
  );
}
