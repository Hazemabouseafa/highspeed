import { describe, expect, it } from 'vitest';
import {
  formatArabicRelativeAge,
  formatCairoDateTime,
  formatEgpCurrency,
  formatPiastersToDecimal,
  parseDecimalToPiasters,
} from '../src/utils';

const ARABIC_INDIC_DIGITS = /[\u0660-\u0669]/;

describe('Financial piaster arithmetic, EGP currency & Cairo datetime formatters', () => {
  describe('piaster integer arithmetic', () => {
    it('avoids floating-point drift for exact monetary addition', () => {
      const sumPiasters = parseDecimalToPiasters('10.10') + parseDecimalToPiasters('20.20');
      expect(sumPiasters).toBe(3030);
      expect(formatPiastersToDecimal(sumPiasters)).toBe('30.30');
    });

    it('handles single decimals, whole numbers, zero, negatives, and rejects invalid precision', () => {
      expect(parseDecimalToPiasters('0')).toBe(0);
      expect(parseDecimalToPiasters('0.05')).toBe(5);
      expect(parseDecimalToPiasters('19.9')).toBe(1990);
      expect(parseDecimalToPiasters(19.99)).toBe(1999);
      expect(parseDecimalToPiasters('-5.25')).toBe(-525);

      expect(formatPiastersToDecimal(5)).toBe('0.05');
      expect(formatPiastersToDecimal(-525)).toBe('-5.25');

      expect(() => parseDecimalToPiasters('10.999')).toThrow();
      expect(() => parseDecimalToPiasters('abc')).toThrow();
      expect(() => parseDecimalToPiasters(Number.NaN)).toThrow();
      expect(() => formatPiastersToDecimal(12.5)).toThrow();
    });
  });

  describe('formatEgpCurrency', () => {
    it('renders EGP currency strictly using Western ASCII digits 0-9 (never Arabic-Indic ٠-٩)', () => {
      const arFormatted = formatEgpCurrency('145.50', 'ar-EG');
      expect(ARABIC_INDIC_DIGITS.test(arFormatted)).toBe(false);
      expect(arFormatted).toContain('145.50');
      expect(arFormatted).toContain('ج.م');

      const largeFormatted = formatEgpCurrency(1250, 'ar');
      expect(ARABIC_INDIC_DIGITS.test(largeFormatted)).toBe(false);
      expect(largeFormatted).toContain('1,250.00');

      const enFormatted = formatEgpCurrency('145.00', 'en');
      expect(ARABIC_INDIC_DIGITS.test(enFormatted)).toBe(false);
      expect(enFormatted).toContain('145.00');
      expect(enFormatted).toContain('EGP');
    });
  });

  describe('formatCairoDateTime', () => {
    it('converts UTC timestamps to Africa/Cairo offset (winter UTC+2 & summer DST UTC+3) with Western digits', () => {
      const winterCairo = formatCairoDateTime('2026-12-08T12:30:00.000Z', 'ar-EG');
      expect(ARABIC_INDIC_DIGITS.test(winterCairo)).toBe(false);
      expect(winterCairo).toContain('14:30');
      expect(winterCairo).toContain('08');
      expect(winterCairo).toContain('12');
      expect(winterCairo).toContain('2026');

      const summerCairo = formatCairoDateTime(new Date('2026-07-08T12:30:00.000Z'), 'en-EG');
      expect(ARABIC_INDIC_DIGITS.test(summerCairo)).toBe(false);
      expect(summerCairo).toContain('15:30');
    });

    it('throws RangeError on invalid date input', () => {
      expect(() => formatCairoDateTime('not-a-date')).toThrow(RangeError);
    });
  });

  describe('formatArabicRelativeAge', () => {
    const now = new Date('2026-12-08T12:00:00.000Z');

    it('renders GPS age in Arabic using Western digits 0-9', () => {
      expect(formatArabicRelativeAge(null, now)).toBe('لا توجد إشارة');
      expect(formatArabicRelativeAge(new Date(now.getTime() - 2_000), now)).toBe('الآن');

      const sec14 = formatArabicRelativeAge(new Date(now.getTime() - 14_000), now);
      expect(sec14).toBe('منذ 14 ثانية');
      expect(ARABIC_INDIC_DIGITS.test(sec14)).toBe(false);

      const min4 = formatArabicRelativeAge(new Date(now.getTime() - 4 * 60_000), now);
      expect(min4).toBe('منذ 4 دقائق');
      expect(ARABIC_INDIC_DIGITS.test(min4)).toBe(false);

      const hours3 = formatArabicRelativeAge(new Date(now.getTime() - 3 * 3_600_000), now);
      expect(hours3).toBe('منذ 3 ساعات');
      expect(ARABIC_INDIC_DIGITS.test(hours3)).toBe(false);

      const days2 = formatArabicRelativeAge(new Date(now.getTime() - 2 * 86_400_000), now);
      expect(days2).toBe('منذ يومين');
      expect(ARABIC_INDIC_DIGITS.test(days2)).toBe(false);
    });
  });
});
