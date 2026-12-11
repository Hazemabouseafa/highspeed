import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = {
  title: 'High Speed Transportation | إدارة الأسطول والحجوزات',
  description: 'منصة إدارة الحجوزات والرحلات والأسطول لشركة High Speed Transportation.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ar" dir="rtl"><body>{children}</body></html>;
}
