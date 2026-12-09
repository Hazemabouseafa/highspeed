import type { Metadata } from 'next';
import { DesignSystemShowcase } from '@/components/DesignSystemShowcase';

export const metadata: Metadata = {
  title: 'نظام التصميم والمكونات | هاي سبيد للنقل',
  description: 'معرض وفحص مكونات الواجهة العربية المتجاوبة لمنصة هاي سبيد للنقل',
};

export default function DesignSystemPage() {
  return <DesignSystemShowcase />;
}
