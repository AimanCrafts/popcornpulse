const moneyFormatters = new Map();
export function money(cents, currency = 'USD') {
  if (cents === null || cents === undefined) return '—';
  if (!moneyFormatters.has(currency)) {
    moneyFormatters.set(currency, new Intl.NumberFormat(undefined, { style: 'currency', currency }));
  }
  return moneyFormatters.get(currency).format(cents / 100);
}

const fmt = (options) => (iso, timeZone) => new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(new Date(iso));

export const formatTime = fmt({ hour: 'numeric', minute: '2-digit' });
export const formatDay = fmt({ weekday: 'short', month: 'short', day: 'numeric' });
export const formatDateTime = fmt({ weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const formatLong = fmt({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
export const formatDateOnly = fmt({ month: 'short', day: 'numeric', year: 'numeric' });

export function formatPlainDate(yyyyMmDd, options = { month: 'long', day: 'numeric', year: 'numeric' }) {
  if (!yyyyMmDd) return '—';
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(new Date(`${yyyyMmDd}T00:00:00Z`));
}

/** Label for a YYYY-MM-DD tab: Today / Tomorrow / Fri 12. */
export function dateTabLabel(yyyyMmDd, timeZone) {
  const today = localDate(timeZone);
  const tomorrow = addDays(today, 1);
  if (yyyyMmDd === today) return { top: 'Today', bottom: formatPlainDate(yyyyMmDd, { month: 'short', day: 'numeric' }) };
  if (yyyyMmDd === tomorrow) return { top: 'Tomorrow', bottom: formatPlainDate(yyyyMmDd, { month: 'short', day: 'numeric' }) };
  return {
    top: formatPlainDate(yyyyMmDd, { weekday: 'short' }),
    bottom: formatPlainDate(yyyyMmDd, { month: 'short', day: 'numeric' }),
  };
}

export function localDate(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function addDays(yyyyMmDd, n) {
  const d = new Date(`${yyyyMmDd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function runtime(minutes) {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${m.toString().padStart(2, '0')}m` : `${m}m`;
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
export function timeAgo(iso) {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const units = [
    ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60],
  ];
  for (const [unit, secs] of units) {
    if (Math.abs(diff) >= secs) return rtf.format(Math.round(diff / secs), unit);
  }
  return 'just now';
}

export function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';
}

export const SEAT_TYPE_LABELS = { standard: 'Standard', premium: 'Premium', vip: 'VIP Recliner', accessible: 'Wheelchair space' };
export const STATUS_LABELS = { now_showing: 'Now showing', coming_soon: 'Coming soon', archived: 'Archived' };

/** Convert a wall-clock "YYYY-MM-DDTHH:mm" in `timeZone` into an ISO instant. */
export function zonedToIso(local, timeZone) {
  const [d, t] = local.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, da, h, mi);
  const offsetAt = (ms) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(new Date(ms))
        .map((p) => [p.type, p.value]),
    );
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - ms;
  };
  let ms = guess - offsetAt(guess);
  ms = guess - offsetAt(ms);
  return new Date(ms).toISOString();
}

/** Inverse of zonedToIso: an ISO instant as "YYYY-MM-DDTHH:mm" wall-clock time in `timeZone` (for datetime-local inputs). */
export function isoToZonedLocal(iso, timeZone) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
