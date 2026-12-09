import type { Metadata } from 'next';
import { AdminMapClient } from '@/components/admin/AdminMapClient';

export const metadata: Metadata = {
  title: 'خريطة الأسطول المباشرة | لوحة الإدارة',
};

export default function AdminMapPage() {
  return <AdminMapClient />;
}
