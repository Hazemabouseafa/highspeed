import type { Metadata } from 'next';
import { AdminAuditLogsClient } from '@/components/admin/AdminAuditLogsClient';

export const metadata: Metadata = {
  title: 'سجل التدقيق | لوحة الإدارة',
};

export default function AdminAuditLogsPage() {
  return <AdminAuditLogsClient />;
}
