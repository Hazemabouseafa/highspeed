import Image from 'next/image';
import { cn } from '@/lib/cn';

export interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  surface?: 'concrete' | 'graphite';
  alt?: string;
  priority?: boolean;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<BrandMarkProps['size']>, { px: number; cls: string }> = {
  sm: { px: 32, cls: 'h-8 w-8' },
  md: { px: 44, cls: 'h-11 w-11' },
  lg: { px: 56, cls: 'h-14 w-14' },
};

/**
 * High Speed Transportation official circular crest served from /high-speed-logo.png.
 * Framed on a crisp Honed Concrete disc so the mark stays legible across Concrete light and Graphite dark shells.
 */
export function BrandMark({
  size = 'md',
  surface = 'concrete',
  alt = '',
  priority = false,
  className,
}: BrandMarkProps) {
  const { px, cls } = SIZE_MAP[size];
  const isDecorative = alt.trim().length === 0;

  return (
    <Image
      src="/high-speed-logo.png"
      alt={alt}
      aria-hidden={isDecorative ? true : undefined}
      width={px}
      height={px}
      priority={priority}
      data-brand-mark="high-speed"
      data-brand-surface={surface}
      className={cn(
        cls,
        'shrink-0 rounded-full bg-[#FFFFFF] p-0.5 object-contain shadow-control',
        surface === 'graphite' ? 'border border-sidebar-border' : 'border border-hairline',
        className,
      )}
    />
  );
}
