import type { Metadata } from 'next';
import { AdminOverviewClient } from '@/components/admin/AdminOverviewClient';

export const metadata: Metadata = {
  title: 'نظرة عامة | لوحة الإدارة',
};

export default function AdminOverviewPage() {
  return <AdminOverviewClient />;
}
