const CAIRO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const CAIRO_PARTS_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function parseCairoCalendarDate(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  const match = CAIRO_DATE_PATTERN.exec(dateStr);
  if (!match) {
    throw new RangeError(`Invalid Cairo date format: "${dateStr}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date: "${dateStr}"`);
  }
  return { year, month, day };
}

export function addCairoDays(dateStr: string, offsetDays: number): string {
  const { year, month, day } = parseCairoCalendarDate(dateStr);
  const shifted = new Date(Date.UTC(year, month - 1, day + offsetDays));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns Cairo weekday index (0 = Sunday .. 6 = Saturday) for `YYYY-MM-DD`.
 */
export function getCairoWeekday(dateStr: string): number {
  const { year, month, day } = parseCairoCalendarDate(dateStr);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function formatDateInCairo(utcDate: Date): string {
  const parts = CAIRO_PARTS_FORMATTER.formatToParts(utcDate);
  const lookup: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = part.value;
    }
  }
  return `${lookup.year ?? '1970'}-${lookup.month ?? '01'}-${lookup.day ?? '01'}`;
}

function getCairoOffsetMs(utcMs: number): number {
  const parts = CAIRO_PARTS_FORMATTER.formatToParts(new Date(utcMs));
  const lookup: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = Number(part.value);
    }
  }
  const cairoAsUtcMs = Date.UTC(
    lookup.year ?? 0,
    (lookup.month ?? 1) - 1,
    lookup.day ?? 1,
    lookup.hour ?? 0,
    lookup.minute ?? 0,
    lookup.second ?? 0,
    0,
  );
  return cairoAsUtcMs - utcMs;
}

/**
 * Converts a Cairo local calendar date (`YYYY-MM-DD`) and time (`HH:mm`) into a UTC `Date`
 * using `Intl` `Africa/Cairo` tzdata so Egypt DST transitions (EET UTC+2 / EEST UTC+3) are exact.
 */
export function cairoLocalToUtc(dateStr: string, timeStr: string): Date {
  const { year, month, day } = parseCairoCalendarDate(dateStr);
  const timeMatch = HH_MM_PATTERN.exec(timeStr);
  if (!timeMatch) {
    throw new RangeError(`Invalid HH:mm departure time: "${timeStr}"`);
  }
  const [hourStr = '0', minStr = '0'] = timeStr.split(':');
  const hour = Number(hourStr);
  const minute = Number(minStr);

  const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const pass1UtcMs = targetUtcMs - getCairoOffsetMs(targetUtcMs);
  const pass2UtcMs = targetUtcMs - getCairoOffsetMs(pass1UtcMs);
  return new Date(pass2UtcMs);
}
