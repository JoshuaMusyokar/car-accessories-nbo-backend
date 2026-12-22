/** Country code assumed for local numbers typed without one (Kenya). */
export const DEFAULT_COUNTRY_CODE = '254';

/**
 * Normalises a phone number to international digits without "+", e.g. 254712345678.
 * Kenyan local numbers are accepted as typed on a phone: 0712 345 678, 0112 345 678,
 * 712345678 or +254 712 345 678. Other countries need their code (+256 …, 00255 …).
 * Spaces, dashes, dots and brackets are ignored. Returns null if invalid.
 */
export function normalizePhone(input: string): string | null {
  let s = input.replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  else if (s.startsWith('00')) s = s.slice(2);
  else if (s.startsWith('0')) s = DEFAULT_COUNTRY_CODE + s.slice(1);
  else if (/^[17]\d{8}$/.test(s)) s = DEFAULT_COUNTRY_CODE + s;
  if (!/^\d+$/.test(s)) return null;

  // "+254 0712 …": drop the trunk zero after an East African country code.
  s = s.replace(/^(25[4-7])0/, '$1');
  // Kenyan mobile numbers start with 7 or 1 after the country code (Safaricom, Airtel, Telkom).
  if (s.startsWith('254')) return /^254[17]\d{8}$/.test(s) ? s : null;
  // Tanzania, Uganda and Rwanda: code plus 9 digits.
  if (/^25[5-7]/.test(s)) return /^25[5-7][1-9]\d{8}$/.test(s) ? s : null;
  // Any other country: E.164 allows up to 15 digits.
  return /^[1-9]\d{7,14}$/.test(s) ? s : null;
}
