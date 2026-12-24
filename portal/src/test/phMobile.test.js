import { expect, test } from 'vitest';
import { formatPhMobile, phonePattern, showPhMobile } from '../lib/models.js';

test('PH mobile numbers: 11 digits, spaced (Ken, 2026-12-23)', () => {
  expect(formatPhMobile('091712345678')).toBe('0917 123 4567');
  expect(formatPhMobile('+63 917 123 4567')).toBe('0917 123 4567');
  expect(formatPhMobile('09171')).toBe('0917 1');
  expect(phonePattern.test('0917 123 4567')).toBe(true);
  expect(phonePattern.test('0917 123 456')).toBe(false);
  expect(showPhMobile('09171234567')).toBe('0917 123 4567');
  expect(showPhMobile(null)).toBe('');
});
