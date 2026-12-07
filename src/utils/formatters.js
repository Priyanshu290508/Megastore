/**
 * MEGASTORE — Pure Formatting & Escaping Utilities
 */

export function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function formatShortDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${monthNames[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatOrdinalDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  const day = d.getDate();
  let suffix = 'th';
  if (day % 10 === 1 && day !== 11) suffix = 'st';
  else if (day % 10 === 2 && day !== 12) suffix = 'nd';
  else if (day % 10 === 3 && day !== 13) suffix = 'rd';

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  return `${day}${suffix} ${monthNames[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatCurrency(amount, currency = 'USD') {
  const num = typeof amount === 'number'
    ? amount
    : parseFloat(String(amount || 0).replace(/[^0-9.-]+/g, '')) || 0;

  if (currency === 'INR') {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  }

  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

const MISSING_TOKENS = new Set(['undefined', 'null', 'n/a', 'na', 'nan', '—']);

export function isMissingValue(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'number') return !Number.isFinite(value);
  const str = String(value).trim();
  return !str || MISSING_TOKENS.has(str.toLowerCase());
}

export function displayText(value, fallback = '-') {
  return isMissingValue(value) ? fallback : String(value).trim();
}

export function parseNullableNumber(value) {
  if (isMissingValue(value)) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = Number(String(value).replace(/[₹$€£,\s]/g, ''));
  return Number.isFinite(cleaned) ? cleaned : null;
}

export function formatNullableCurrency(value, currency = 'USD', { allowZero = false } = {}) {
  const num = parseNullableNumber(value);
  if (num === null) return '-';
  if (!allowZero && num === 0) return '-';
  return formatCurrency(num, currency);
}

export function formatNullableNumber(value, { allowZero = true, decimals = 0 } = {}) {
  const num = parseNullableNumber(value);
  if (num === null) return '-';
  if (!allowZero && num === 0) return '-';
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
}

export function formatConsistentDate(value) {
  if (isMissingValue(value)) return '-';
  const raw = String(value).trim();
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const parsed = isoMatch
    ? new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
    : new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '-';
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${day} ${monthNames[parsed.getMonth()]} ${parsed.getFullYear()}`;
}

export function formatChangePercent(current, previous, decimals = 1) {
  const cur = parseNullableNumber(current);
  const prev = parseNullableNumber(previous);
  if (cur === null || prev === null || prev <= 0) return '-';
  const pct = ((cur - prev) / prev) * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(decimals)}%`;
}

export function formatNullablePercent(current, previous = null, decimals = 1) {
  const cur = parseNullableNumber(current);
  if (cur === null) return '-';
  if (previous !== null && previous !== undefined) {
    const prev = parseNullableNumber(previous);
    if (prev === null || prev <= 0) return '-';
    const pct = ((cur - prev) / prev) * 100;
    const sign = pct > 0 ? '+' : '';
    return `${sign}${pct.toFixed(decimals)}%`;
  }
  const sign = cur > 0 ? '+' : '';
  return `${sign}${cur.toFixed(decimals)}%`;
}
