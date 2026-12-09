import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound, validationError } from '../../lib/errors.js';
import { formatShowtime, isValidTimeZone, slugify } from '../../lib/format.js';
import { sendMail } from '../../lib/mailer.js';
import config from '../../config.js';
import {
  dateString, httpsUrl, idParam, optionalText, page, pageSize, phone, slug, text, uuid, validate,
} from '../../lib/validate.js';
import { requireRole } from '../../middleware/auth.js';
import { generateSeats, insertSeats, layoutSchema } from '../../services/layout.js';
import { defaultPrices, scheduleShowtimes } from '../../services/scheduler.js';
import { cancelConfirmedBooking, expireStaleHolds, loadBookingDetail, sendCancellationEmail } from '../bookings.js';
import { FORMATS, GENRES, escapeLike, loadShowtime } from '../catalog.js';
import { EVENT_SELECT } from '../community.js';
import { SEAT_COUNTS_LATERAL, SHOWTIME_FROM, SHOWTIME_SELECT, toCinema, toConcession, toEvent, toMovie, toShowtime } from '../serializers.js';

const router = Router();
const admin = requireRole('admin');
const staff = requireRole('staff');

/** Build a dynamic "SET a = $n, ..." clause from a whitelist of column mappings. */
function buildUpdate(body, columns, startIndex = 2) {
  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(columns)) {
    if (body[key] !== undefined) {
      values.push(body[key]);
      sets.push(`${column} = $${startIndex + values.length - 1}`);
    }
  }
  return { sets, values };
}

async function uniqueSlug(table, base, excludeId = null) {
  const root = slugify(base) || 'item';
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    const { rowCount } = await query(`SELECT 1 FROM ${table} WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2)`, [candidate, excludeId]);
    if (!rowCount) return candidate;
  }
  throw conflict('DUPLICATE', 'Could not generate a unique slug; please provide one.');
}

// ---------------------------------------------------------------------------
// Movies
// ---------------------------------------------------------------------------
const youtubeId = z
  .string()
  .trim()
  .transform((v) => {
    const m = /(?:youtu\.be\/|v=|embed\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(v);
    return m ? m[1] : v;
  })
  .pipe(z.string().regex(/^[A-Za-z0-9_-]{11}$/, 'Enter a YouTube URL or 11-character video id.'))
  .nullish()
  .or(z.literal('').transform(() => null));

const movieFields = {
  title: text(1, 200),
  slug: slug.optional(),
  tagline: optionalText(300),
  synopsis: text(1, 4000),
  posterUrl: httpsUrl,
  backdropUrl: httpsUrl,
  trailerYoutubeId: youtubeId,
  runtimeMinutes: z.number().int().min(1).max(600),
  releaseDate: dateString.nullish(),
  ageRating: z.enum(['G', 'PG', 'PG-13', 'R', 'NC-17', 'NR']).default('NR'),
  director: optionalText(200),
  cast: z.array(text(1, 100)).max(30).default([]),
  genres: z.array(z.enum(GENRES)).max(8).default([]),
  status: z.enum(['now_showing', 'coming_soon', 'archived']).default('coming_soon'),
  isFeatured: z.boolean().default(false),
  criticScore: z.number().int().min(0).max(100).nullish(),
};
const MOVIE_COLUMNS = {
  title: 'title', slug: 'slug', tagline: 'tagline', synopsis: 'synopsis', posterUrl: 'poster_url',
  backdropUrl: 'backdrop_url', trailerYoutubeId: 'trailer_youtube_id', runtimeMinutes: 'runtime_minutes',
  releaseDate: 'release_date', ageRating: 'age_rating', director: 'director', cast: 'cast_members',
  genres: 'genres', status: 'status', isFeatured: 'is_featured', criticScore: 'critic_score',
};

router.get(
  '/movies',
  staff,
  validate({ query: z.object({ q: z.string().trim().max(100).optional(), status: z.enum(['now_showing', 'coming_soon', 'archived']).optional(), page, pageSize: pageSize(25, 100) }) }),
  async (req, res) => {
    const { q, status, page: pg, pageSize: size } = req.valid.query;
    const params = [size, (pg - 1) * size];
    const where = ['true'];
    if (status) {
      params.push(status);
      where.push(`m.status = $${params.length}`);
    }
    if (q) {
      params.push(`%${escapeLike(q)}%`);
      where.push(`(m.title ILIKE $${params.length} OR m.director ILIKE $${params.length})`);
    }
    const { rows } = await query(
      `SELECT m.*, count(*) OVER () AS total,
              (SELECT count(*) FROM showtimes st WHERE st.movie_id = m.id AND st.status = 'scheduled' AND st.starts_at > now())::int AS upcoming_showtimes,
              (SELECT count(*)::int FROM reviews r WHERE r.movie_id = m.id) AS review_count,
              (SELECT round(avg(pulse_score))::int FROM reviews r WHERE r.movie_id = m.id AND r.status = 'published') AS audience_score
         FROM movies m WHERE ${where.join(' AND ')}
        ORDER BY m.updated_at DESC LIMIT $1 OFFSET $2`,
      params,
    );
    const total = rows[0]?.total ?? 0;
    res.json({
      data: rows.map((r) => ({ ...toMovie(r), upcomingShowtimes: r.upcoming_showtimes })),
      meta: { page: pg, pageSize: size, total, totalPages: Math.ceil(total / size) },
    });
  },
);

router.get('/movies/:id', staff, validate({ params: idParam }), async (req, res) => {
  const { rows } = await query('SELECT * FROM movies WHERE id = $1', [req.valid.params.id]);
  if (!rows.length) throw notFound('Movie not found.');
  res.json({ data: toMovie(rows[0]) });
});

router.post('/movies', admin, validate({ body: z.object(movieFields) }), async (req, res) => {
  const b = req.valid.body;
  b.slug = b.slug ? await uniqueSlug('movies', b.slug) : await uniqueSlug('movies', b.title);
  const cols = Object.keys(MOVIE_COLUMNS).filter((k) => b[k] !== undefined);
  const { rows } = await query(
    `INSERT INTO movies (${cols.map((k) => MOVIE_COLUMNS[k]).join(', ')})
     VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    cols.map((k) => b[k]),
  );
  await audit(req, 'admin.movie_created', { entityType: 'movie', entityId: rows[0].id, metadata: { title: b.title } });
  res.status(201).json({ data: toMovie(rows[0]) });
});

router.patch('/movies/:id', admin, validate({ params: idParam, body: z.object(movieFields).partial() }), async (req, res) => {
  const { id } = req.valid.params;
  const b = { ...req.valid.body };
  // Drop schema defaults that the client did not actually send.
  for (const key of Object.keys(b)) if (!(key in req.body)) delete b[key];
  if (b.slug) b.slug = await uniqueSlug('movies', b.slug, id);
  const { sets, values } = buildUpdate(b, MOVIE_COLUMNS);
  if (!sets.length) throw validationError([{ field: null, message: 'Nothing to update.' }]);
  const { rows } = await query(`UPDATE movies SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [id, ...values]);
  if (!rows.length) throw notFound('Movie not found.');
  await audit(req, 'admin.movie_updated', { entityType: 'movie', entityId: id, metadata: { fields: Object.keys(b) } });
  res.json({ data: toMovie(rows[0]) });
});

router.delete('/movies/:id', admin, validate({ params: idParam }), async (req, res) => {
  const { id } = req.valid.params;
  const used = await query('SELECT 1 FROM showtimes WHERE movie_id = $1 LIMIT 1', [id]);
  if (used.rowCount) throw conflict('IN_USE', 'This movie has showtimes. Archive it instead of deleting it.');
  const { rowCount } = await query('DELETE FROM movies WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Movie not found.');
  await audit(req, 'admin.movie_deleted', { entityType: 'movie', entityId: id });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Cinemas, auditoriums and seats
// ---------------------------------------------------------------------------
const cinemaFields = {
  name: text(1, 120),
  slug: slug.optional(),
  addressLine: text(1, 200),
  city: text(1, 100),
  timezone: z.string().max(64).refine(isValidTimeZone, 'Unknown time zone (use an IANA name such as America/New_York).'),
  phone: phone.optional(),
  isActive: z.boolean().default(true),
};
const CINEMA_COLUMNS = { name: 'name', slug: 'slug', addressLine: 'address_line', city: 'city', timezone: 'timezone', phone: 'phone', isActive: 'is_active' };

router.get('/cinemas', staff, async (_req, res) => {
  const { rows } = await query(
    `SELECT c.*, coalesce(json_agg(json_build_object(
                'id', a.id, 'name', a.name, 'format', a.format, 'isActive', a.is_active,
                'seatCount', (SELECT count(*) FROM seats s WHERE s.auditorium_id = a.id AND s.is_active))
              ORDER BY a.name) FILTER (WHERE a.id IS NOT NULL), '[]') AS auditoriums
       FROM cinemas c LEFT JOIN auditoriums a ON a.cinema_id = c.id
      GROUP BY c.id ORDER BY c.name`,
  );
  res.json({ data: rows.map((r) => ({ ...toCinema(r), auditoriums: r.auditoriums })) });
});

router.post('/cinemas', admin, validate({ body: z.object(cinemaFields) }), async (req, res) => {
  const b = req.valid.body;
  b.slug = await uniqueSlug('cinemas', b.slug || b.name);
  const cols = Object.keys(CINEMA_COLUMNS).filter((k) => b[k] !== undefined);
  const { rows } = await query(
    `INSERT INTO cinemas (${cols.map((k) => CINEMA_COLUMNS[k]).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    cols.map((k) => b[k]),
  );
  await audit(req, 'admin.cinema_created', { entityType: 'cinema', entityId: rows[0].id });
  res.status(201).json({ data: { ...toCinema(rows[0]), auditoriums: [] } });
});

router.patch('/cinemas/:id', admin, validate({ params: idParam, body: z.object(cinemaFields).partial() }), async (req, res) => {
  const { id } = req.valid.params;
  const b = { ...req.valid.body };
  for (const key of Object.keys(b)) if (!(key in req.body)) delete b[key];
  if (b.slug) b.slug = await uniqueSlug('cinemas', b.slug, id);
  const { sets, values } = buildUpdate(b, CINEMA_COLUMNS);
  if (!sets.length) throw validationError([{ field: null, message: 'Nothing to update.' }]);
  const { rows } = await query(`UPDATE cinemas SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [id, ...values]);
  if (!rows.length) throw notFound('Cinema not found.');
  await audit(req, 'admin.cinema_updated', { entityType: 'cinema', entityId: id, metadata: { fields: Object.keys(b) } });
  res.json({ data: toCinema(rows[0]) });
});

const auditoriumSchema = z.object({
  name: text(1, 80),
  format: z.enum(FORMATS),
  layout: layoutSchema,
});

router.post('/cinemas/:id/auditoriums', admin, validate({ params: idParam, body: auditoriumSchema }), async (req, res) => {
  const { id } = req.valid.params;
  const { name, format, layout } = req.valid.body;
  const auditoriumId = await withTransaction(async (db) => {
    const c = await db.query('SELECT 1 FROM cinemas WHERE id = $1', [id]);
    if (!c.rowCount) throw notFound('Cinema not found.');
    const { rows } = await db.query('INSERT INTO auditoriums (cinema_id, name, format) VALUES ($1, $2, $3) RETURNING id', [id, name, format]);
    await insertSeats(db, rows[0].id, generateSeats(layout));
    return rows[0].id;
  });
  await audit(req, 'admin.auditorium_created', { entityType: 'auditorium', entityId: auditoriumId, metadata: { name, format } });
  res.status(201).json({ data: { id: auditoriumId, name, format } });
});

router.patch(
  '/auditoriums/:id',
  admin,
  validate({ params: idParam, body: z.object({ name: text(1, 80).optional(), format: z.enum(FORMATS).optional(), isActive: z.boolean().optional() }) }),
  async (req, res) => {
    const { id } = req.valid.params;
    const { sets, values } = buildUpdate(req.valid.body, { name: 'name', format: 'format', isActive: 'is_active' });
    if (!sets.length) throw validationError([{ field: null, message: 'Nothing to update.' }]);
    const { rows } = await query(`UPDATE auditoriums SET ${sets.join(', ')} WHERE id = $1 RETURNING id, name, format, is_active`, [id, ...values]);
    if (!rows.length) throw notFound('Auditorium not found.');
    await audit(req, 'admin.auditorium_updated', { entityType: 'auditorium', entityId: id });
    res.json({ data: { id, name: rows[0].name, format: rows[0].format, isActive: rows[0].is_active } });
  },
);

router.put('/auditoriums/:id/layout', admin, validate({ params: idParam, body: z.object({ layout: layoutSchema }) }), async (req, res) => {
  const { id } = req.valid.params;
  await withTransaction(async (db) => {
    const a = await db.query('SELECT 1 FROM auditoriums WHERE id = $1 FOR UPDATE', [id]);
    if (!a.rowCount) throw notFound('Auditorium not found.');
    const used = await db.query('SELECT 1 FROM booking_seats bs JOIN seats s ON s.id = bs.seat_id WHERE s.auditorium_id = $1 LIMIT 1', [id]);
    if (used.rowCount) throw conflict('IN_USE', 'Seats in this auditorium have bookings; the layout can no longer be replaced. Disable individual seats instead.');
    await db.query('DELETE FROM seats WHERE auditorium_id = $1', [id]);
    await insertSeats(db, id, generateSeats(req.valid.body.layout));
  });
  await audit(req, 'admin.auditorium_layout_replaced', { entityType: 'auditorium', entityId: id });
  res.json({ data: { ok: true } });
});

router.get('/auditoriums/:id/seats', staff, validate({ params: idParam }), async (req, res) => {
  const { rows } = await query(
    'SELECT id, row_label, seat_number, seat_type, grid_row, grid_col, is_active FROM seats WHERE auditorium_id = $1 ORDER BY grid_row, grid_col',
    [req.valid.params.id],
  );
  res.json({
    data: rows.map((s) => ({
      id: s.id, label: `${s.row_label}${s.seat_number}`, row: s.row_label, number: s.seat_number,
      type: s.seat_type, gridRow: s.grid_row, gridCol: s.grid_col, isActive: s.is_active,
    })),
  });
});

router.patch(
  '/seats/:id',
  admin,
  validate({ params: idParam, body: z.object({ type: z.enum(['standard', 'premium', 'vip', 'accessible']).optional(), isActive: z.boolean().optional() }) }),
  async (req, res) => {
    const { sets, values } = buildUpdate(req.valid.body, { type: 'seat_type', isActive: 'is_active' });
    if (!sets.length) throw validationError([{ field: null, message: 'Nothing to update.' }]);
    const { rows } = await query(`UPDATE seats SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, [req.valid.params.id, ...values]);
    if (!rows.length) throw notFound('Seat not found.');
    await audit(req, 'admin.seat_updated', { entityType: 'seat', entityId: req.valid.params.id, metadata: req.valid.body });
    res.json({ data: { ok: true } });
  },
);

// ---------------------------------------------------------------------------
// Showtimes
// ---------------------------------------------------------------------------
router.get(
  '/showtimes',
  staff,
  validate({
    query: z.object({
      date: dateString.optional(),
      cinemaId: uuid.optional(),
      movieId: uuid.optional(),
      status: z.enum(['scheduled', 'cancelled']).optional(),
      page,
      pageSize: pageSize(50, 200),
    }),
  }),
  async (req, res) => {
    const { date, cinemaId, movieId, status, page: pg, pageSize: size } = req.valid.query;
    const params = [size, (pg - 1) * size];
    const where = ['true'];
    const add = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (date) where.push(`(st.starts_at AT TIME ZONE c.timezone)::date = ${add(date)}::date`);
    else where.push(`st.ends_at > now() - interval '1 day'`);
    if (cinemaId) where.push(`c.id = ${add(cinemaId)}`);
    if (movieId) where.push(`m.id = ${add(movieId)}`);
    if (status) where.push(`st.status = ${add(status)}`);
    const { rows } = await query(
      `SELECT ${SHOWTIME_SELECT}, sc.seats_total, sc.seats_total - sc.seats_claimed AS seats_available,
              (SELECT coalesce(sum(b.total_cents - b.refunded_cents), 0)::int FROM bookings b
                WHERE b.showtime_id = st.id AND b.status IN ('confirmed', 'cancelled')) AS revenue_cents,
              count(*) OVER () AS total
         ${SHOWTIME_FROM} ${SEAT_COUNTS_LATERAL}
        WHERE ${where.join(' AND ')}
        ORDER BY st.starts_at, c.name, a.name
        LIMIT $1 OFFSET $2`,
      params,
    );
    const total = rows[0]?.total ?? 0;
    res.json({
      data: rows.map((r) => ({ ...toShowtime(r), revenueCents: r.revenue_cents })),
      meta: { page: pg, pageSize: size, total, totalPages: Math.ceil(total / size) },
    });
  },
);

const pricesSchema = z.object({
  standard: z.number().int().min(0).max(100000),
  premium: z.number().int().min(0).max(100000),
  vip: z.number().int().min(0).max(100000),
});

const createShowtimeSchema = z.object({
  movieId: uuid,
  auditoriumId: uuid,
  startsAt: z.iso.datetime({ offset: true, error: 'Use an ISO 8601 date-time with offset.' }),
  language: text(1, 40).default('English'),
  subtitles: optionalText(40),
  prices: pricesSchema.optional(),
});

router.post('/showtimes', admin, validate({ body: createShowtimeSchema }), async (req, res) => {
  const b = req.valid.body;
  const starts = new Date(b.startsAt);
  if (starts.getTime() < Date.now()) throw validationError([{ field: 'startsAt', message: 'Showtimes must be in the future.' }]);
  const info = await query(
    `SELECT m.runtime_minutes, m.status AS movie_status, a.format, a.is_active, c.timezone
       FROM movies m, auditoriums a JOIN cinemas c ON c.id = a.cinema_id
      WHERE m.id = $1 AND a.id = $2`,
    [b.movieId, b.auditoriumId],
  );
  if (!info.rowCount) throw notFound('Movie or auditorium not found.');
  const i = info.rows[0];
  if (i.movie_status === 'archived') throw conflict('MOVIE_ARCHIVED', 'Archived movies cannot be scheduled.');
  if (!i.is_active) throw conflict('AUDITORIUM_INACTIVE', 'This auditorium is disabled.');
  const localParts = new Intl.DateTimeFormat('en-GB', { timeZone: i.timezone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(starts);
  const localMinutes = Number(localParts.find((p) => p.type === 'hour').value) * 60 + Number(localParts.find((p) => p.type === 'minute').value);
  const prices = b.prices || defaultPrices(i.format, localMinutes);
  try {
    const { rows } = await query(
      `INSERT INTO showtimes (movie_id, auditorium_id, starts_at, ends_at, language, subtitles,
                              price_standard_cents, price_premium_cents, price_vip_cents)
       VALUES ($1, $2, $3, $3::timestamptz + make_interval(mins => $4), $5, $6, $7, $8, $9) RETURNING id`,
      [b.movieId, b.auditoriumId, starts, i.runtime_minutes + 20, b.language, b.subtitles ?? null, prices.standard, prices.premium, prices.vip],
    );
    await audit(req, 'admin.showtime_created', { entityType: 'showtime', entityId: rows[0].id });
    res.status(201).json({ data: await loadShowtime(rows[0].id) });
  } catch (err) {
    if (err.code === '23P01') throw conflict('SCHEDULE_CONFLICT', 'That auditorium already has a showtime overlapping this time slot.');
    throw err;
  }
});

router.patch(
  '/showtimes/:id',
  admin,
  validate({ params: idParam, body: z.object({ language: text(1, 40).optional(), subtitles: optionalText(40), prices: pricesSchema.optional() }) }),
  async (req, res) => {
    const { id } = req.valid.params;
    const b = req.valid.body;
    const flat = {
      language: b.language,
      subtitles: 'subtitles' in req.body ? b.subtitles ?? null : undefined,
      ps: b.prices?.standard,
      pp: b.prices?.premium,
      pv: b.prices?.vip,
    };
    const { sets, values } = buildUpdate(flat, {
      language: 'language', subtitles: 'subtitles', ps: 'price_standard_cents', pp: 'price_premium_cents', pv: 'price_vip_cents',
    });
    if (!sets.length) throw validationError([{ field: null, message: 'Nothing to update.' }]);
    // Price changes only affect new bookings: existing bookings keep their snapshotted prices.
    const { rowCount } = await query(`UPDATE showtimes SET ${sets.join(', ')} WHERE id = $1`, [id, ...values]);
    if (!rowCount) throw notFound('Showtime not found.');
    await audit(req, 'admin.showtime_updated', { entityType: 'showtime', entityId: id });
    res.json({ data: await loadShowtime(id) });
  },
);

/** Cancel a showtime: every confirmed booking is fully refunded and the customer notified. */
router.post('/showtimes/:id/cancel', admin, validate({ params: idParam, body: z.object({ reason: text(3, 300) }) }), async (req, res) => {
  const { id } = req.valid.params;
  const { reason } = req.valid.body;
  const cancelled = await withTransaction(async (db) => {
    const st = await db.query('SELECT status FROM showtimes WHERE id = $1 FOR UPDATE', [id]);
    if (!st.rowCount) throw notFound('Showtime not found.');
    if (st.rows[0].status === 'cancelled') throw conflict('ALREADY_CANCELLED', 'This showtime is already cancelled.');
    await db.query(`UPDATE showtimes SET status = 'cancelled' WHERE id = $1`, [id]);
    await expireStaleHolds(db, id);
    await db.query(
      `WITH h AS (UPDATE bookings SET status = 'expired', hold_expires_at = NULL, cancellation_reason = 'showtime_cancelled'
                   WHERE showtime_id = $1 AND status = 'held' RETURNING id)
       UPDATE booking_seats SET is_active = false WHERE booking_id IN (SELECT id FROM h)`,
      [id],
    );
    const confirmed = await db.query(`SELECT id FROM bookings WHERE showtime_id = $1 AND status = 'confirmed'`, [id]);
    const results = [];
    for (const { id: bookingId } of confirmed.rows) {
      results.push({ bookingId, refundCents: await cancelConfirmedBooking(db, bookingId, { reason: `Showtime cancelled: ${reason}`, fullRefund: true }) });
    }
    return results;
  });
  for (const { bookingId, refundCents } of cancelled) {
    const detail = await loadBookingDetail(bookingId);
    sendCancellationEmail(detail, refundCents, `The showtime was cancelled by the cinema (${reason}). We're sorry for the inconvenience.`);
  }
  await audit(req, 'admin.showtime_cancelled', { entityType: 'showtime', entityId: id, metadata: { reason, bookingsRefunded: cancelled.length } });
  res.json({ data: { showtime: await loadShowtime(id), bookingsRefunded: cancelled.length } });
});

router.post('/showtimes/generate', admin, validate({ body: z.object({ days: z.number().int().min(1).max(30).default(7) }) }), async (req, res) => {
  const created = await withTransaction((db) => scheduleShowtimes(db, { days: req.valid.body.days }));
  await audit(req, 'admin.showtimes_generated', { metadata: { days: req.valid.body.days, created } });
  res.json({ data: { created } });
});

// ---------------------------------------------------------------------------
// Concessions
// ---------------------------------------------------------------------------
const concessionFields = {
  name: text(1, 100),
  description: text(0, 500).default(''),
  category: z.enum(['Popcorn', 'Beverages', 'Snacks', 'Combos', 'Desserts']),
  priceCents: z.number().int().min(0).max(100000),
  calories: z.number().int().min(0).max(10000).nullish(),
  dietary: z.array(text(1, 40)).max(8).default([]),
  badge: optionalText(40),
  imageUrl: httpsUrl,
  isAvailable: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(0),
};
const CONCESSION_COLUMNS = {
  name: 'name', description: 'description', category: 'category', priceCents: 'price_cents', calories: 'calories',
  dietary: 'dietary', badge: 'badge', imageUrl: 'image_url', isAvailable: 'is_available', sortOrder: 'sort_order',
};

router.get('/concessions', staff, async (_req, res) => {
  const { rows } = await query('SELECT * FROM concessions ORDER BY sort_order, name');
  res.json({ data: rows.map(toConcession) });
});

router.post('/concessions', admin, validate({ body: z.object(concessionFields) }), async (req, res) => {
  const b = req.valid.body;
  const cols = Object.keys(CONCESSION_COLUMNS).filter((k) => b[k] !== undefined);
  const { rows } = await query(
    `INSERT INTO concessions (${cols.map((k) => CONCESSION_COLUMNS[k]).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    cols.map((k) => b[k]),
  );
  await audit(req, 'admin.concession_created', { entityType: 'concession', entityId: rows[0].id });
  res.status(201).json({ data: toConcession(rows[0]) });
});

router.patch('/concessions/:id', admin, validate({ params: idParam, body: z.object(concessionFields).partial() }), async (req, res) => {
  const b = { ...req.valid.body };
  for (const key of Object.keys(b)) if (!(key in req.body)) delete b[key];
  const { sets, values } = buildUpdate(b, CONCESSION_COLUMNS);
  if (!sets.length) throw validationError([{ field: null, message: 'Nothing to update.' }]);
  const { rows } = await query(`UPDATE concessions SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [req.valid.params.id, ...values]);
  if (!rows.length) throw notFound('Item not found.');
  await audit(req, 'admin.concession_updated', { entityType: 'concession', entityId: req.valid.params.id });
  res.json({ data: toConcession(rows[0]) });
});

router.delete('/concessions/:id', admin, validate({ params: idParam }), async (req, res) => {
  const used = await query('SELECT 1 FROM booking_concessions WHERE concession_id = $1 LIMIT 1', [req.valid.params.id]);
  if (used.rowCount) throw conflict('IN_USE', 'This item appears on past orders. Mark it unavailable instead of deleting it.');
  const { rowCount } = await query('DELETE FROM concessions WHERE id = $1', [req.valid.params.id]);
  if (!rowCount) throw notFound('Item not found.');
  await audit(req, 'admin.concession_deleted', { entityType: 'concession', entityId: req.valid.params.id });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Community events
// ---------------------------------------------------------------------------
const eventFields = {
  title: text(3, 160),
  slug: slug.optional(),
  description: text(1, 4000),
  movieId: uuid.nullish(),
  cinemaId: uuid.nullish(),
  venue: text(1, 160),
  host: text(1, 120),
  startsAt: z.iso.datetime({ offset: true }),
  capacity: z.number().int().min(1).max(10000),
  badge: optionalText(40),
  bannerUrl: httpsUrl,
};
const EVENT_COLUMNS = {
  title: 'title', slug: 'slug', description: 'description', movieId: 'movie_id', cinemaId: 'cinema_id', venue: 'venue',
  host: 'host', startsAt: 'starts_at', capacity: 'capacity', badge: 'badge', bannerUrl: 'banner_url',
};

async function loadAdminEvent(id) {
  const { rows } = await query(
    `SELECT ${EVENT_SELECT}, NULL AS my_party_size FROM events e LEFT JOIN movies m ON m.id = e.movie_id LEFT JOIN cinemas c ON c.id = e.cinema_id WHERE e.id = $1`,
    [id],
  );
  return rows[0] ? toEvent(rows[0]) : null;
}

router.get('/events', staff, async (_req, res) => {
  const { rows } = await query(
    `SELECT ${EVENT_SELECT}, NULL AS my_party_size FROM events e LEFT JOIN movies m ON m.id = e.movie_id LEFT JOIN cinemas c ON c.id = e.cinema_id
      ORDER BY e.starts_at DESC LIMIT 200`,
  );
  res.json({ data: rows.map(toEvent) });
});

router.get('/events/:id/attendees', staff, validate({ params: idParam }), async (req, res) => {
  const { rows } = await query(
    `SELECT u.full_name, u.email, er.party_size, er.created_at FROM event_rsvps er JOIN users u ON u.id = er.user_id
      WHERE er.event_id = $1 ORDER BY er.created_at`,
    [req.valid.params.id],
  );
  res.json({ data: rows.map((r) => ({ name: r.full_name, email: r.email, partySize: r.party_size, rsvpAt: r.created_at })) });
});

router.post('/events', admin, validate({ body: z.object(eventFields) }), async (req, res) => {
  const b = req.valid.body;
  b.slug = await uniqueSlug('events', b.slug || b.title);
  const cols = Object.keys(EVENT_COLUMNS).filter((k) => b[k] !== undefined);
  const { rows } = await query(
    `INSERT INTO events (${cols.map((k) => EVENT_COLUMNS[k]).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    cols.map((k) => b[k]),
  );
  await audit(req, 'admin.event_created', { entityType: 'event', entityId: rows[0].id });
  res.status(201).json({ data: await loadAdminEvent(rows[0].id) });
});

router.patch('/events/:id', admin, validate({ params: idParam, body: z.object(eventFields).partial() }), async (req, res) => {
  const { id } = req.valid.params;
  const b = { ...req.valid.body };
  for (const key of Object.keys(b)) if (!(key in req.body)) delete b[key];
  if (b.slug) b.slug = await uniqueSlug('events', b.slug, id);
  const { sets, values } = buildUpdate(b, EVENT_COLUMNS);
  if (!sets.length) throw validationError([{ field: null, message: 'Nothing to update.' }]);
  try {
    const { rowCount } = await query(`UPDATE events SET ${sets.join(', ')} WHERE id = $1`, [id, ...values]);
    if (!rowCount) throw notFound('Event not found.');
  } catch (err) {
    if (err.code === '23514') throw conflict('CAPACITY_TOO_LOW', 'Capacity cannot be lower than the number of guests already registered.');
    throw err;
  }
  await audit(req, 'admin.event_updated', { entityType: 'event', entityId: id });
  res.json({ data: await loadAdminEvent(id) });
});

router.post('/events/:id/cancel', admin, validate({ params: idParam, body: z.object({ reason: text(3, 300) }) }), async (req, res) => {
  const { id } = req.valid.params;
  const { rows } = await query(`UPDATE events SET status = 'cancelled' WHERE id = $1 AND status = 'scheduled' RETURNING title, starts_at, (SELECT timezone FROM cinemas WHERE id = cinema_id) AS tz`, [id]);
  if (!rows.length) throw conflict('NOT_CANCELLABLE', 'Event not found or already cancelled.');
  const attendees = await query('SELECT u.email, u.full_name FROM event_rsvps er JOIN users u ON u.id = er.user_id WHERE er.event_id = $1', [id]);
  for (const a of attendees.rows) {
    sendMail({
      to: a.email,
      subject: `Cancelled: ${rows[0].title}`,
      paragraphs: [`Hi ${a.full_name},`, `Unfortunately "${rows[0].title}" (${formatShowtime(rows[0].starts_at, rows[0].tz || 'UTC')}) has been cancelled.`, `Reason: ${req.valid.body.reason}`],
      action: { label: 'See other events', url: `${config.appOrigin}/events` },
    });
  }
  await audit(req, 'admin.event_cancelled', { entityType: 'event', entityId: id, metadata: { notified: attendees.rowCount } });
  res.json({ data: await loadAdminEvent(id) });
});

export default router;
