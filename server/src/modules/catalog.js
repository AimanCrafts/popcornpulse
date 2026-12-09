import { Router } from 'express';
import { z } from 'zod';
import config from '../config.js';
import { query } from '../db/pool.js';
import { notFound } from '../lib/errors.js';
import { dateString, idParam, page, pageSize, slug, validate } from '../lib/validate.js';
import {
  ACTIVE_CLAIMS_SQL,
  SEAT_COUNTS_LATERAL,
  SHOWTIME_FROM,
  SHOWTIME_SELECT,
  toCinema,
  toConcession,
  toMovie,
  toShowtime,
} from './serializers.js';

const router = Router();

export const GENRES = [
  'Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family',
  'Fantasy', 'History', 'Horror', 'Music', 'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western',
];
export const FORMATS = ['Standard', '4K Laser', 'Dolby Atmos', 'Dolby Cinema', 'IMAX', 'IMAX 70mm', '4DX', 'ScreenX', '70mm Film'];

/** Turn free text into a safe prefix-matching tsquery: only letters/digits survive. */
export function toPrefixTsquery(q) {
  const words = (q.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || []).slice(0, 8);
  return words.length ? words.map((w) => `${w.toLowerCase()}:*`).join(' & ') : null;
}

export function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const MOVIE_STATS_SQL = `
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS review_count, round(avg(pulse_score))::int AS audience_score
      FROM reviews rv WHERE rv.movie_id = m.id AND rv.status = 'published'
  ) rs ON true
  LEFT JOIN LATERAL (
    SELECT array_agg(DISTINCT a.format ORDER BY a.format) AS formats, min(st.starts_at) AS next_showtime_at
      FROM showtimes st JOIN auditoriums a ON a.id = st.auditorium_id
     WHERE st.movie_id = m.id AND st.status = 'scheduled' AND st.starts_at > now()
  ) up ON true`;

const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['now_showing', 'coming_soon', 'all']).default('all'),
  genre: z.enum(GENRES).optional(),
  format: z.enum(FORMATS).optional(),
  sort: z.enum(['popular', 'rating', 'newest', 'title', 'release']).default('popular'),
  page,
  pageSize: pageSize(24, 60),
});

const SORTS = {
  popular: 'trend.score DESC, rs.audience_score DESC NULLS LAST, m.title',
  rating: 'coalesce(rs.audience_score, m.critic_score) DESC NULLS LAST, m.title',
  newest: 'm.release_date DESC NULLS LAST, m.title',
  title: 'm.title',
  release: 'm.release_date ASC NULLS LAST, m.title',
};

router.get('/movies', validate({ query: listSchema }), async (req, res) => {
  const { q, status, genre, format, sort, page: pg, pageSize: size } = req.valid.query;
  const where = ["m.status <> 'archived'"];
  const params = [];
  const add = (v) => {
    params.push(v);
    return `$${params.length}`;
  };

  if (status !== 'all') where.push(`m.status = ${add(status)}`);
  if (genre) where.push(`${add(genre)} = ANY (m.genres)`);
  if (format) {
    where.push(`EXISTS (SELECT 1 FROM showtimes st JOIN auditoriums a ON a.id = st.auditorium_id
                         WHERE st.movie_id = m.id AND st.status = 'scheduled' AND st.starts_at > now() AND a.format = ${add(format)})`);
  }
  if (q) {
    const tsq = toPrefixTsquery(q);
    const like = add(`%${escapeLike(q)}%`);
    where.push(tsq ? `(m.search_vector @@ to_tsquery('simple', ${add(tsq)}) OR m.title ILIKE ${like})` : `m.title ILIKE ${like}`);
  }

  const watchCol = req.user ? `EXISTS (SELECT 1 FROM watchlist_items w WHERE w.movie_id = m.id AND w.user_id = ${add(req.user.id)})` : 'NULL';
  const limit = add(size);
  const offset = add((pg - 1) * size);

  const { rows } = await query(
    `SELECT m.*, rs.review_count, rs.audience_score, up.formats, up.next_showtime_at,
            ${watchCol} AS in_watchlist, count(*) OVER () AS total
       FROM movies m
       ${MOVIE_STATS_SQL}
       LEFT JOIN LATERAL (
         SELECT (SELECT count(*) FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id
                   JOIN showtimes st ON st.id = bs.showtime_id
                  WHERE st.movie_id = m.id AND b.status = 'confirmed' AND b.confirmed_at > now() - interval '14 days')
              + 3 * (SELECT count(*) FROM watchlist_items w WHERE w.movie_id = m.id AND w.created_at > now() - interval '14 days')
              AS score
       ) trend ON true
      WHERE ${where.join(' AND ')}
      ORDER BY ${SORTS[sort]}
      LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  const total = rows[0]?.total ?? 0;
  res.json({
    data: rows.map((r) => toMovie({ ...r, inWatchlist: req.user ? r.in_watchlist : undefined })),
    meta: { page: pg, pageSize: size, total, totalPages: Math.ceil(total / size) },
  });
});

router.get('/movies/facets', async (_req, res) => {
  const { rows } = await query(
    `SELECT g AS genre, count(*)::int AS count
       FROM movies m, unnest(m.genres) g
      WHERE m.status <> 'archived'
      GROUP BY g ORDER BY count DESC, g`,
  );
  res.json({ data: { genres: rows, formats: FORMATS } });
});

router.get('/movies/:slug', validate({ params: z.object({ slug }) }), async (req, res) => {
  const params = [req.valid.params.slug];
  const watchCol = req.user ? 'EXISTS (SELECT 1 FROM watchlist_items w WHERE w.movie_id = m.id AND w.user_id = $2)' : 'NULL';
  if (req.user) params.push(req.user.id);
  const { rows } = await query(
    `SELECT m.*, rs.review_count, rs.audience_score, up.formats, up.next_showtime_at, ${watchCol} AS in_watchlist,
            br.story, br.visuals, br.sound, br.entertainment
       FROM movies m
       ${MOVIE_STATS_SQL}
       LEFT JOIN LATERAL (
         SELECT round(avg(rating_story), 1) AS story, round(avg(rating_visuals), 1) AS visuals,
                round(avg(rating_sound), 1) AS sound, round(avg(rating_entertainment), 1) AS entertainment
           FROM reviews rv WHERE rv.movie_id = m.id AND rv.status = 'published'
       ) br ON true
      WHERE m.slug = $1 AND m.status <> 'archived'`,
    params,
  );
  if (!rows.length) throw notFound('Movie not found.');
  const r = rows[0];
  res.json({
    data: {
      ...toMovie({ ...r, inWatchlist: req.user ? r.in_watchlist : undefined }),
      ratingBreakdown: r.review_count
        ? { story: r.story, visuals: r.visuals, sound: r.sound, entertainment: r.entertainment }
        : null,
    },
  });
});

const showtimeListSchema = z.object({
  date: dateString.optional(),
  cinema: slug.optional(),
  movie: slug.optional(),
  format: z.enum(FORMATS).optional(),
  days: z.coerce.number().int().min(1).max(14).default(7),
});

router.get('/showtimes', validate({ query: showtimeListSchema }), async (req, res) => {
  const { date, cinema, movie, format, days } = req.valid.query;
  const params = [config.booking.salesCloseMinutesAfterStart * 60];
  const add = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  const where = [
    "st.status = 'scheduled'",
    'st.starts_at + make_interval(secs => $1) > now()',
    'c.is_active',
    "m.status <> 'archived'",
  ];
  if (date) where.push(`(st.starts_at AT TIME ZONE c.timezone)::date = ${add(date)}::date`);
  else where.push(`st.starts_at < now() + make_interval(days => ${add(days)})`);
  if (cinema) where.push(`c.slug = ${add(cinema)}`);
  if (movie) where.push(`m.slug = ${add(movie)}`);
  if (format) where.push(`a.format = ${add(format)}`);

  const { rows } = await query(
    `SELECT ${SHOWTIME_SELECT}, sc.seats_total, sc.seats_total - sc.seats_claimed AS seats_available
       ${SHOWTIME_FROM}
       ${SEAT_COUNTS_LATERAL}
      WHERE ${where.join(' AND ')}
      ORDER BY st.starts_at, c.name, a.name
      LIMIT 500`,
    params,
  );
  res.json({ data: rows.map(toShowtime) });
});

/** Local calendar dates (per cinema timezone) that have bookable showtimes. */
router.get('/showtimes/dates', validate({ query: z.object({ cinema: slug.optional(), movie: slug.optional() }) }), async (req, res) => {
  const params = [config.booking.salesCloseMinutesAfterStart * 60];
  const where = ["st.status = 'scheduled'", 'st.starts_at + make_interval(secs => $1) > now()', "st.starts_at < now() + interval '14 days'", 'c.is_active'];
  if (req.valid.query.cinema) {
    params.push(req.valid.query.cinema);
    where.push(`c.slug = $${params.length}`);
  }
  if (req.valid.query.movie) {
    params.push(req.valid.query.movie);
    where.push(`m.slug = $${params.length}`);
  }
  const { rows } = await query(
    `SELECT DISTINCT to_char((st.starts_at AT TIME ZONE c.timezone)::date, 'YYYY-MM-DD') AS date
       ${SHOWTIME_FROM}
      WHERE ${where.join(' AND ')}
      ORDER BY date`,
    params,
  );
  res.json({ data: rows.map((r) => r.date) });
});

export async function loadShowtime(id, db = { query }) {
  const { rows } = await db.query(
    `SELECT ${SHOWTIME_SELECT}, sc.seats_total, sc.seats_total - sc.seats_claimed AS seats_available
       ${SHOWTIME_FROM}
       ${SEAT_COUNTS_LATERAL}
      WHERE st.id = $1`,
    [id],
  );
  return rows[0] ? toShowtime(rows[0]) : null;
}

export function isShowtimeBookable(showtime) {
  const closesAt = new Date(showtime.startsAt).getTime() + config.booking.salesCloseMinutesAfterStart * 60_000;
  return showtime.status === 'scheduled' && closesAt > Date.now();
}

router.get('/showtimes/:id', validate({ params: idParam }), async (req, res) => {
  const showtime = await loadShowtime(req.valid.params.id);
  if (!showtime) throw notFound('Showtime not found.');
  res.json({ data: { ...showtime, bookable: isShowtimeBookable(showtime), maxSeatsPerBooking: config.booking.maxSeats, feeCentsPerTicket: config.booking.feeCentsPerTicket, currency: config.booking.currency } });
});

/**
 * Seat map with live availability. Other customers' identities are never
 * exposed: a seat is simply "taken", or "yours" when the viewer holds it.
 */
router.get('/showtimes/:id/seats', validate({ params: idParam }), async (req, res) => {
  const { id } = req.valid.params;
  const { rows } = await query(
    `SELECT s.id, s.row_label, s.seat_number, s.seat_type, s.grid_row, s.grid_col,
            cl.user_id AS claim_user, cl.status AS claim_status
       FROM showtimes st
       JOIN seats s ON s.auditorium_id = st.auditorium_id AND s.is_active
       LEFT JOIN (${ACTIVE_CLAIMS_SQL}) cl ON cl.showtime_id = st.id AND cl.seat_id = s.id
      WHERE st.id = $1
      ORDER BY s.grid_row, s.grid_col`,
    [id],
  );
  if (!rows.length) {
    const exists = await query('SELECT 1 FROM showtimes WHERE id = $1', [id]);
    if (!exists.rowCount) throw notFound('Showtime not found.');
  }
  const viewer = req.user?.id;
  const seats = rows.map((r) => ({
    id: r.id,
    label: `${r.row_label}${r.seat_number}`,
    row: r.row_label,
    number: r.seat_number,
    type: r.seat_type,
    gridRow: r.grid_row,
    gridCol: r.grid_col,
    status: !r.claim_status ? 'available' : viewer && r.claim_user === viewer && r.claim_status === 'held' ? 'held_by_you' : 'taken',
  }));
  res.json({
    data: {
      seats,
      gridRows: Math.max(0, ...seats.map((s) => s.gridRow)),
      gridCols: Math.max(0, ...seats.map((s) => s.gridCol)),
    },
  });
});

router.get('/cinemas', async (_req, res) => {
  const { rows } = await query(
    `SELECT c.*, coalesce(array_agg(DISTINCT a.format) FILTER (WHERE a.id IS NOT NULL), '{}') AS formats,
            count(DISTINCT a.id)::int AS screens
       FROM cinemas c LEFT JOIN auditoriums a ON a.cinema_id = c.id AND a.is_active
      WHERE c.is_active
      GROUP BY c.id ORDER BY c.name`,
  );
  res.json({ data: rows.map((r) => ({ ...toCinema(r), formats: r.formats, screens: r.screens })) });
});

router.get('/concessions', async (_req, res) => {
  const { rows } = await query('SELECT * FROM concessions WHERE is_available ORDER BY sort_order, name');
  res.json({ data: rows.map(toConcession) });
});

router.get('/meta', (_req, res) => {
  res.json({
    data: {
      genres: GENRES,
      formats: FORMATS,
      currency: config.booking.currency,
      holdMinutes: config.booking.holdMinutes,
      maxSeatsPerBooking: config.booking.maxSeats,
      feeCentsPerTicket: config.booking.feeCentsPerTicket,
      cancellationCutoffHours: config.booking.cancellationCutoffHours,
      paymentMode: config.booking.paymentProvider,
    },
  });
});

export default router;
