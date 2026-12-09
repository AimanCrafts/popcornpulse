/**
 * Automatic programming of showtimes: fills each active auditorium with
 * back-to-back screenings of now-showing movies (trailers + cleaning time
 * included). Idempotent: an auditorium/day that already has showtimes is left
 * untouched, so admins can hand-edit any day.
 */

export const BASE_PRICE_CENTS = {
  Standard: 1250,
  '4K Laser': 1400,
  'Dolby Atmos': 1500,
  'Dolby Cinema': 1700,
  IMAX: 1800,
  'IMAX 70mm': 1950,
  '4DX': 2100,
  ScreenX: 1750,
  '70mm Film': 1900,
};

export function defaultPrices(format, localStartMinutes) {
  const base = BASE_PRICE_CENTS[format] ?? 1300;
  const matinee = localStartMinutes < 16 * 60 ? 200 : 0;
  return { standard: base - matinee, premium: base - matinee + 300, vip: base - matinee + 750 };
}

const TRAILERS_MIN = 20;
const CLEANING_MIN = 20;
const FIRST_SHOW_MIN = 11 * 60;
const LAST_START_MIN = 22 * 60 + 45;

export function localDate(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function addDays(isoDate, n) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const hhmm = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
const roundUp15 = (m) => Math.ceil(m / 15) * 15;

export async function scheduleShowtimes(db, { startOffsetDays = 0, days = 7 } = {}) {
  const movies = (
    await db.query(`SELECT id, runtime_minutes FROM movies WHERE status = 'now_showing' ORDER BY is_featured DESC, release_date DESC NULLS LAST, title`)
  ).rows;
  if (!movies.length) return 0;
  const auditoriums = (
    await db.query(
      `SELECT a.id, a.format, c.timezone FROM auditoriums a JOIN cinemas c ON c.id = a.cinema_id
        WHERE a.is_active AND c.is_active AND EXISTS (SELECT 1 FROM seats s WHERE s.auditorium_id = a.id)
        ORDER BY c.name, a.name`,
    )
  ).rows;

  let created = 0;
  for (const [audIdx, aud] of auditoriums.entries()) {
    const today = localDate(aud.timezone);
    for (let d = 0; d < days; d++) {
      const date = addDays(today, startOffsetDays + d);
      const existing = await db.query(
        `SELECT 1 FROM showtimes WHERE auditorium_id = $1 AND (starts_at AT TIME ZONE $2)::date = $3::date LIMIT 1`,
        [aud.id, aud.timezone, date],
      );
      if (existing.rowCount) continue;

      const slots = [];
      let cursor = FIRST_SHOW_MIN + (audIdx % 4) * 15;
      let slot = 0;
      while (cursor <= LAST_START_MIN) {
        const idx = (((audIdx * 3 + d + startOffsetDays + slot) % movies.length) + movies.length) % movies.length;
        const movie = movies[idx];
        const duration = movie.runtime_minutes + TRAILERS_MIN;
        slots.push({ movieId: movie.id, time: hhmm(cursor), duration, prices: defaultPrices(aud.format, cursor) });
        cursor = roundUp15(cursor + duration + CLEANING_MIN);
        slot++;
      }
      await db.query(
        `INSERT INTO showtimes (movie_id, auditorium_id, starts_at, ends_at, price_standard_cents, price_premium_cents, price_vip_cents)
         SELECT x.movie_id, $1, ($2::date + x.t::time) AT TIME ZONE $3,
                (($2::date + x.t::time) AT TIME ZONE $3) + make_interval(mins => x.dur), x.ps, x.pp, x.pv
           FROM unnest($4::uuid[], $5::text[], $6::int[], $7::int[], $8::int[], $9::int[]) AS x(movie_id, t, dur, ps, pp, pv)`,
        [
          aud.id,
          date,
          aud.timezone,
          slots.map((s) => s.movieId),
          slots.map((s) => s.time),
          slots.map((s) => s.duration),
          slots.map((s) => s.prices.standard),
          slots.map((s) => s.prices.premium),
          slots.map((s) => s.prices.vip),
        ],
      );
      created += slots.length;
    }
  }
  return created;
}
