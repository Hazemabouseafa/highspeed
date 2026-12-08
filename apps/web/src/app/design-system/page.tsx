import type { Metadata } from 'next';
import { DesignSystemShowcase } from '@/components/DesignSystemShowcase';

export const metadata: Metadata = {
  title: 'نظام التصميم والمكونات | منصة الأسطول الذكي',
  description: 'معرض وفحص مكونات الواجهة العربية المتجاوبة لمنصة إدارة وحجز الأسطول الذكي',
};

export default function DesignSystemPage() {
  return <DesignSystemShowcase />;
}
