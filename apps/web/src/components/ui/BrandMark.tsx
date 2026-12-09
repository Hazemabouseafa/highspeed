export interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandMarkProps['size']>, string> = {
  sm: 'h-8 w-8',
  md: 'h-9 w-9',
  lg: 'h-11 w-11',
};

/**
 * Flat geometric shield crest for High Speed Transportation:
 * deep navy frame, cobalt transit wedge, and twin orange speed lines without gradients or glows.
 */
export function BrandMark({ size = 'md', className }: BrandMarkProps) {
  return (
    <svg
      data-brand-mark="high-speed"
      aria-hidden="true"
      viewBox="0 0 40 40"
      fill="none"
      className={`${SIZE_CLASSES[size]} shrink-0 ${className ?? ''}`.trim()}
    >
      <path
        d="M20 3L34 8.5V19.2C34 27.9 27.9 34.4 20 37C12.1 34.4 6 27.9 6 19.2V8.5L20 3Z"
        fill="#0B1E3B"
      />
      <path d="M10.5 14.5H27.5L23.5 21H10.5V14.5Z" fill="#1653A8" />
      <path d="M11 24H29L27.2 27H11V24Z" fill="#EA580C" />
      <path d="M13.5 29.2H24.5L23.2 31.4H13.5V29.2Z" fill="#F1F6FC" />
    </svg>
  );
}
