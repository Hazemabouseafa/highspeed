const DECIMAL_MONEY_PATTERN = /^([+-])?(\d+)(?:\.(\d+))?$/;

function resolveLocaleTag(locale: string): string {
  if (locale === 'ar') return 'ar-EG';
  if (locale === 'en') return 'en-EG';
  return locale;
}

export function toValidDate(input: Date | string | number): Date | null {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    const date = new Date(input);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof input === 'string') {
    if (input.trim() === '') return null;
    const date = new Date(input);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (input instanceof Date) {
    const date = new Date(input.getTime());
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function formatArabicUnit(
  value: number,
  singular: string,
  dual: string,
  few: string,
  many: string,
): string {
  if (value === 1) return `منذ ${singular}`;
  if (value === 2) return `منذ ${dual}`;
  if (value >= 3 && value <= 10) return `منذ ${value} ${few}`;
  return `منذ ${value} ${many}`;
}

/**
 * Parses a decimal EGP value into exact integer piasters without float arithmetic.
 */
export function parseDecimalToPiasters(amount: string | number): number {
  let raw: string;
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount)) {
      throw new RangeError('Monetary amount must be a finite number');
    }
    raw = String(amount);
  } else if (typeof amount === 'string') {
    raw = amount.trim();
  } else {
    throw new TypeError('Monetary amount must be a string or number');
  }

  const match = DECIMAL_MONEY_PATTERN.exec(raw);
  if (!match) {
    throw new RangeError(`Invalid monetary decimal value: "${raw}"`);
  }

  const sign = match[1] === '-' ? -1 : 1;
  const wholePart = match[2] ?? '0';
  const fracPart = match[3] ?? '';

  if (fracPart.length > 2) {
    throw new RangeError(`Monetary amount exceeds 2 decimal places: "${raw}"`);
  }

  const piasters = Number(wholePart) * 100 + Number(fracPart.padEnd(2, '0'));
  const signed = piasters === 0 ? 0 : sign * piasters;

  if (!Number.isSafeInteger(signed)) {
    throw new RangeError(`Monetary amount overflows safe integer piasters: "${raw}"`);
  }
  return signed;
}

/**
 * Formats integer piasters back into an exact two-decimal string (e.g. 3030 -> "30.30").
 */
export function formatPiastersToDecimal(piasters: number): string {
  if (!Number.isSafeInteger(piasters)) {
    throw new RangeError(`Piasters must be a safe integer, received: ${String(piasters)}`);
  }

  const sign = piasters < 0 ? '-' : '';
  const abs = Math.abs(piasters);
  const whole = Math.trunc(abs / 100);
  const frac = abs % 100;
  return `${sign}${whole}.${String(frac).padStart(2, '0')}`;
}

/**
 * Formats an EGP monetary amount strictly with Western digits (0-9).
 */
export function formatEgpCurrency(amount: string | number, locale = 'ar-EG'): string {
  const piasters = parseDecimalToPiasters(amount);
  const resolvedLocale = resolveLocaleTag(locale);

  return new Intl.NumberFormat(resolvedLocale, {
    style: 'currency',
    currency: 'EGP',
    numberingSystem: 'latn',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(piasters / 100);
}

/**
 * Formats a UTC timestamp in Africa/Cairo timezone strictly using Western digits (0-9).
 */
export function formatCairoDateTime(
  dateInput: Date | string | number,
  locale = 'ar-EG',
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = toValidDate(dateInput);
  if (!date) {
    throw new RangeError('Invalid date input for formatCairoDateTime');
  }

  const resolvedLocale = resolveLocaleTag(locale);

  return new Intl.DateTimeFormat(resolvedLocale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...options,
    timeZone: options?.timeZone ?? 'Africa/Cairo',
    numberingSystem: 'latn',
  }).format(date);
}

/**
 * Formats relative GPS fix age in concise Arabic with Western digits (0-9).
 */
export function formatArabicRelativeAge(
  recordedAt: Date | string | number | null | undefined,
  now: Date | string | number = new Date(),
): string {
  if (recordedAt === null || recordedAt === undefined) {
    return 'لا توجد إشارة';
  }

  const recordedDate = toValidDate(recordedAt);
  const nowDate = toValidDate(now);
  if (!recordedDate || !nowDate) {
    return 'لا توجد إشارة';
  }

  const diffSeconds = Math.max(0, Math.floor((nowDate.getTime() - recordedDate.getTime()) / 1000));

  if (diffSeconds < 5) {
    return 'الآن';
  }
  if (diffSeconds < 60) {
    return formatArabicUnit(diffSeconds, 'ثانية واحدة', 'ثانيتين', 'ثوانٍ', 'ثانية');
  }

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return formatArabicUnit(diffMinutes, 'دقيقة واحدة', 'دقيقتين', 'دقائق', 'دقيقة');
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return formatArabicUnit(diffHours, 'ساعة واحدة', 'ساعتين', 'ساعات', 'ساعة');
  }

  const diffDays = Math.floor(diffHours / 24);
  return formatArabicUnit(diffDays, 'يوم واحد', 'يومين', 'أيام', 'يوم');
}
