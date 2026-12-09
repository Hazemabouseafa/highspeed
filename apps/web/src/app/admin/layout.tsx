import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';

export const metadata: Metadata = {
  title: 'لوحة الإدارة | منصة النقل الذكي',
  description: 'مركز تشغيل الأسطول والحجوزات والتتبع الحي للمديرين',
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <AdminShell>{children}</AdminShell>;
}
