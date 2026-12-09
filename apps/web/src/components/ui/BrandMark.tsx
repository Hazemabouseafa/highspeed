import Image from 'next/image';

export interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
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
 * Defaults to decorative (alt="") when paired beside the visible company wordmark.
 */
export function BrandMark({
  size = 'md',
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
      className={`${cls} shrink-0 rounded-full border border-hairline bg-white object-contain ${className ?? ''}`.trim()}
    />
  );
}
