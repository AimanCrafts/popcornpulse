import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { parseTicketCode, verifyTicketSignature } from '../../lib/crypto.js';
import { AppError, conflict, forbidden, notFound, validationError } from '../../lib/errors.js';
import { idParam, optionalText, page, pageSize, text, uuid, validate } from '../../lib/validate.js';
import { requireRole } from '../../middleware/auth.js';
import { cancelConfirmedBooking, loadBookingDetail, sendCancellationEmail, serializeBooking } from '../bookings.js';
import { escapeLike } from '../catalog.js';
import { REVIEW_SELECT } from '../community.js';
import { toReview } from '../serializers.js';

const router = Router();
const admin = requireRole('admin');
const staff = requireRole('staff');

// ---------------------------------------------------------------------------
// Dashboard analytics
// ---------------------------------------------------------------------------
router.get('/dashboard', staff, validate({ query: z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }) }), async (req, res) => {
  const { days } = req.valid.query;
  const tzRow = await query(`SELECT timezone FROM cinemas WHERE is_active GROUP BY timezone ORDER BY count(*) DESC LIMIT 1`);
  const tz = tzRow.rows[0]?.timezone || 'UTC';
  const p = [days, tz];

  const [kpis, daily, topMovies, genres, formats, statuses, upcoming] = await Promise.all([
    query(
      `WITH win AS (SELECT now() - make_interval(days => $1) AS since)
       SELECT
         (SELECT coalesce(sum(CASE WHEN kind = 'charge' THEN amount_cents ELSE -amount_cents END), 0)::int
            FROM payments, win WHERE status = 'succeeded' AND created_at >= win.since) AS net_revenue_cents,
         (SELECT count(*)::int FROM bookings, win WHERE status = 'confirmed' AND confirmed_at >= win.since) AS bookings,
         (SELECT count(*)::int FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id, win
           WHERE b.status = 'confirmed' AND b.confirmed_at >= win.since) AS tickets,
         (SELECT round(avg(total_cents))::int FROM bookings, win WHERE status = 'confirmed' AND confirmed_at >= win.since) AS avg_order_cents,
         (SELECT count(*)::int FROM bookings, win WHERE status = 'cancelled' AND cancelled_at >= win.since) AS cancellations,
         (SELECT count(*)::int FROM users, win WHERE created_at >= win.since) AS new_users,
         (SELECT count(*)::int FROM users) AS total_users,
         (SELECT count(*)::int FROM reviews, win WHERE created_at >= win.since) AS new_reviews,
         (SELECT round(avg(pulse_score))::int FROM reviews WHERE status = 'published') AS avg_pulse,
         (SELECT count(*)::int FROM showtimes WHERE status = 'scheduled' AND starts_at BETWEEN now() AND now() + interval '7 days') AS upcoming_showtimes,
         (SELECT round(100.0 * sum(claimed) / nullif(sum(total), 0), 1) FROM (
            SELECT (SELECT count(*) FROM seats s WHERE s.auditorium_id = st.auditorium_id AND s.is_active) AS total,
                   (SELECT count(*) FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id
                     WHERE bs.showtime_id = st.id AND bs.is_active AND b.status = 'confirmed') AS claimed
              FROM showtimes st, win WHERE st.status = 'scheduled' AND st.starts_at >= win.since AND st.starts_at < now()
          ) o) AS past_occupancy_pct,
         (SELECT round(100.0 * sum(claimed) / nullif(sum(total), 0), 1) FROM (
            SELECT (SELECT count(*) FROM seats s WHERE s.auditorium_id = st.auditorium_id AND s.is_active) AS total,
                   (SELECT count(*) FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id
                     WHERE bs.showtime_id = st.id AND bs.is_active AND b.status = 'confirmed') AS claimed
              FROM showtimes st WHERE st.status = 'scheduled' AND st.starts_at BETWEEN now() AND now() + interval '7 days'
          ) o) AS upcoming_occupancy_pct`,
      [days],
    ),
    query(
      `WITH series AS (
         SELECT generate_series((now() AT TIME ZONE $2)::date - ($1 - 1), (now() AT TIME ZONE $2)::date, interval '1 day')::date AS day
       ), rev AS (
         SELECT (p.created_at AT TIME ZONE $2)::date AS day,
                sum(CASE WHEN p.kind = 'charge' THEN p.amount_cents ELSE -p.amount_cents END) AS cents
           FROM payments p WHERE p.status = 'succeeded' AND p.created_at >= now() - make_interval(days => $1 + 1)
          GROUP BY 1
       ), tix AS (
         SELECT (b.confirmed_at AT TIME ZONE $2)::date AS day, count(*) AS tickets
           FROM bookings b JOIN booking_seats bs ON bs.booking_id = b.id
          WHERE b.status = 'confirmed' AND b.confirmed_at >= now() - make_interval(days => $1 + 1)
          GROUP BY 1
       )
       SELECT to_char(s.day, 'YYYY-MM-DD') AS date, coalesce(rev.cents, 0)::int AS revenue_cents, coalesce(tix.tickets, 0)::int AS tickets
         FROM series s LEFT JOIN rev ON rev.day = s.day LEFT JOIN tix ON tix.day = s.day
        ORDER BY s.day`,
      p,
    ),
    query(
      `SELECT m.id, m.title, m.slug, count(bs.seat_id)::int AS tickets, coalesce(sum(bs.price_cents), 0)::int AS ticket_revenue_cents
         FROM bookings b JOIN booking_seats bs ON bs.booking_id = b.id
         JOIN showtimes st ON st.id = b.showtime_id JOIN movies m ON m.id = st.movie_id
        WHERE b.status = 'confirmed' AND b.confirmed_at >= now() - make_interval(days => $1)
        GROUP BY m.id ORDER BY tickets DESC LIMIT 8`,
      [days],
    ),
    query(
      `SELECT g AS genre, count(*)::int AS tickets
         FROM bookings b JOIN booking_seats bs ON bs.booking_id = b.id
         JOIN showtimes st ON st.id = b.showtime_id JOIN movies m ON m.id = st.movie_id, unnest(m.genres) g
        WHERE b.status = 'confirmed' AND b.confirmed_at >= now() - make_interval(days => $1)
        GROUP BY g ORDER BY tickets DESC LIMIT 10`,
      [days],
    ),
    query(
      `SELECT a.format, count(*)::int AS tickets
         FROM bookings b JOIN booking_seats bs ON bs.booking_id = b.id
         JOIN showtimes st ON st.id = b.showtime_id JOIN auditoriums a ON a.id = st.auditorium_id
        WHERE b.status = 'confirmed' AND b.confirmed_at >= now() - make_interval(days => $1)
        GROUP BY a.format ORDER BY tickets DESC`,
      [days],
    ),
    query(
      `SELECT status, count(*)::int AS count FROM bookings WHERE created_at >= now() - make_interval(days => $1) GROUP BY status`,
      [days],
    ),
    query(
      `SELECT st.id, st.starts_at, m.title, c.name AS cinema, a.name AS auditorium, a.format, c.timezone,
              (SELECT count(*) FROM seats s WHERE s.auditorium_id = st.auditorium_id AND s.is_active)::int AS seats_total,
              (SELECT count(*) FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id
                WHERE bs.showtime_id = st.id AND bs.is_active AND b.status = 'confirmed')::int AS seats_sold
         FROM showtimes st JOIN movies m ON m.id = st.movie_id JOIN auditoriums a ON a.id = st.auditorium_id JOIN cinemas c ON c.id = a.cinema_id
        WHERE st.status = 'scheduled' AND st.starts_at > now()
        ORDER BY st.starts_at LIMIT 8`,
    ),
  ]);

  const k = kpis.rows[0];
  res.json({
    data: {
      days,
      timezone: tz,
      kpis: {
        netRevenueCents: k.net_revenue_cents,
        bookings: k.bookings,
        tickets: k.tickets,
        avgOrderCents: k.avg_order_cents,
        cancellations: k.cancellations,
        newUsers: k.new_users,
        totalUsers: k.total_users,
        newReviews: k.new_reviews,
        avgPulseScore: k.avg_pulse,
        upcomingShowtimes: k.upcoming_showtimes,
        pastOccupancyPct: k.past_occupancy_pct,
        upcomingOccupancyPct: k.upcoming_occupancy_pct,
      },
      daily: daily.rows.map((r) => ({ date: r.date, revenueCents: r.revenue_cents, tickets: r.tickets })),
      topMovies: topMovies.rows.map((r) => ({ id: r.id, title: r.title, slug: r.slug, tickets: r.tickets, ticketRevenueCents: r.ticket_revenue_cents })),
      genres: genres.rows,
      formats: formats.rows,
      bookingStatuses: Object.fromEntries(statuses.rows.map((r) => [r.status, r.count])),
      upcoming: upcoming.rows.map((r) => ({
        id: r.id, startsAt: r.starts_at, title: r.title, cinema: r.cinema, auditorium: r.auditorium, format: r.format,
        timezone: r.timezone, seatsTotal: r.seats_total, seatsSold: r.seats_sold,
      })),
    },
  });
});

// ---------------------------------------------------------------------------
// Bookings & check-in
// ---------------------------------------------------------------------------
router.get(
  '/bookings',
  staff,
  validate({
    query: z.object({
      q: z.string().trim().max(254).optional(),
      status: z.enum(['held', 'confirmed', 'cancelled', 'expired']).optional(),
      showtimeId: uuid.optional(),
      page,
      pageSize: pageSize(25, 100),
    }),
  }),
  async (req, res) => {
    const { q, status, showtimeId, page: pg, pageSize: size } = req.valid.query;
    const params = [size, (pg - 1) * size];
    const where = ['true'];
    const add = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (status) where.push(`b.status = ${add(status)}`);
    else where.push(`b.status <> 'expired'`);
    if (showtimeId) where.push(`b.showtime_id = ${add(showtimeId)}`);
    if (q) {
      const like = add(`%${escapeLike(q.toLowerCase())}%`);
      where.push(`(lower(b.reference) LIKE ${like} OR lower(b.contact_email) LIKE ${like} OR lower(b.contact_name) LIKE ${like})`);
    }
    const { rows } = await query(
      `SELECT b.id, b.reference, b.status, b.contact_name, b.contact_email, b.total_cents, b.refunded_cents, b.currency,
              b.created_at, b.confirmed_at, b.checked_in_at, st.starts_at, m.title AS movie_title, c.name AS cinema_name,
              c.timezone, a.name AS auditorium_name,
              (SELECT count(*)::int FROM booking_seats bs WHERE bs.booking_id = b.id) AS seat_count,
              count(*) OVER () AS total
         FROM bookings b JOIN showtimes st ON st.id = b.showtime_id JOIN movies m ON m.id = st.movie_id
         JOIN auditoriums a ON a.id = st.auditorium_id JOIN cinemas c ON c.id = a.cinema_id
        WHERE ${where.join(' AND ')}
        ORDER BY b.created_at DESC LIMIT $1 OFFSET $2`,
      params,
    );
    const total = rows[0]?.total ?? 0;
    res.json({
      data: rows.map((r) => ({
        id: r.id, reference: r.reference, status: r.status, contactName: r.contact_name, contactEmail: r.contact_email,
        totalCents: r.total_cents, refundedCents: r.refunded_cents, currency: r.currency, createdAt: r.created_at,
        confirmedAt: r.confirmed_at, checkedInAt: r.checked_in_at, seatCount: r.seat_count,
        showtime: { startsAt: r.starts_at, movieTitle: r.movie_title, cinemaName: r.cinema_name, auditoriumName: r.auditorium_name, timezone: r.timezone },
      })),
      meta: { page: pg, pageSize: size, total, totalPages: Math.ceil(total / size) },
    });
  },
);

router.get('/bookings/:id', staff, validate({ params: idParam }), async (req, res) => {
  const detail = await loadBookingDetail(req.valid.params.id);
  if (!detail) throw notFound('Booking not found.');
  res.json({ data: serializeBooking(detail, { viewerRole: req.user.role }) });
});

router.post('/bookings/:id/cancel', admin, validate({ params: idParam, body: z.object({ reason: text(3, 300) }) }), async (req, res) => {
  const { id } = req.valid.params;
  const refundCents = await withTransaction((db) => cancelConfirmedBooking(db, id, { reason: req.valid.body.reason, fullRefund: true }));
  await audit(req, 'admin.booking_cancelled', { entityType: 'booking', entityId: id, metadata: { refundCents, reason: req.valid.body.reason } });
  const detail = await loadBookingDetail(id);
  sendCancellationEmail(detail, refundCents, req.valid.body.reason);
  res.json({ data: serializeBooking(detail, { viewerRole: req.user.role }) });
});

const CHECKIN_WINDOW_BEFORE_MIN = 120;

async function checkInBooking(req, bookingId) {
  const result = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `SELECT b.id, b.status, b.checked_in_at, st.starts_at, st.ends_at
         FROM bookings b JOIN showtimes st ON st.id = b.showtime_id WHERE b.id = $1 FOR UPDATE OF b`,
      [bookingId],
    );
    const b = rows[0];
    if (!b) throw notFound('Booking not found.');
    if (b.status !== 'confirmed') throw conflict('TICKET_INVALID', `This booking is ${b.status} and cannot be admitted.`);
    if (b.checked_in_at) {
      throw new AppError(409, 'ALREADY_CHECKED_IN', `Already admitted at ${new Date(b.checked_in_at).toISOString()}.`, { checkedInAt: b.checked_in_at });
    }
    const now = Date.now();
    if (now < new Date(b.starts_at).getTime() - CHECKIN_WINDOW_BEFORE_MIN * 60_000) {
      throw conflict('TOO_EARLY', 'Doors for this showtime are not open yet (check-in opens 2 hours before).');
    }
    if (now > new Date(b.ends_at).getTime()) throw conflict('SHOWTIME_ENDED', 'This showtime has already ended.');
    await db.query('UPDATE bookings SET checked_in_at = now(), checked_in_by = $2 WHERE id = $1', [b.id, req.user.id]);
    return b.id;
  });
  await audit(req, 'staff.checked_in', { entityType: 'booking', entityId: result });
  return serializeBooking(await loadBookingDetail(result), { viewerRole: req.user.role });
}

/** Scan or type the code from a customer's QR ticket. The HMAC signature proves the ticket is genuine. */
router.post('/checkin', staff, validate({ body: z.object({ code: z.string().trim().min(5).max(80) }) }), async (req, res) => {
  const raw = req.valid.body.code;
  let bookingId;
  const parsed = parseTicketCode(raw);
  if (parsed) {
    const { rows } = await query('SELECT id FROM bookings WHERE reference = $1', [parsed.reference]);
    if (!rows.length || !verifyTicketSignature(rows[0].id, parsed.reference, parsed.signature)) {
      await audit(req, 'staff.checkin_forged', { metadata: { reference: parsed.reference } });
      throw conflict('TICKET_INVALID', 'This ticket code is not genuine.');
    }
    bookingId = rows[0].id;
  } else if (/^PP-[A-HJ-NP-Z2-9]{8}$/i.test(raw)) {
    // Manual entry of the booking reference (e.g. the customer cannot show the QR code).
    const { rows } = await query('SELECT id FROM bookings WHERE reference = $1', [raw.toUpperCase()]);
    if (!rows.length) throw notFound('No booking with that reference.');
    bookingId = rows[0].id;
  } else {
    throw validationError([{ field: 'code', message: 'Enter a ticket code (PP1.…) or a booking reference (PP-XXXXXXXX).' }]);
  }
  res.json({ data: await checkInBooking(req, bookingId) });
});

// ---------------------------------------------------------------------------
// Review moderation
// ---------------------------------------------------------------------------
router.get(
  '/reviews',
  staff,
  validate({ query: z.object({ status: z.enum(['published', 'hidden']).optional(), q: z.string().trim().max(100).optional(), page, pageSize: pageSize(25, 100) }) }),
  async (req, res) => {
    const { status, q, page: pg, pageSize: size } = req.valid.query;
    const params = [size, (pg - 1) * size];
    const where = ['true'];
    if (status) {
      params.push(status);
      where.push(`r.status = $${params.length}`);
    }
    if (q) {
      params.push(`%${escapeLike(q)}%`);
      where.push(`(r.headline ILIKE $${params.length} OR r.body ILIKE $${params.length} OR m.title ILIKE $${params.length} OR u.full_name ILIKE $${params.length})`);
    }
    const { rows } = await query(
      `SELECT ${REVIEW_SELECT}, u.email AS author_email, false AS voted_helpful, count(*) OVER () AS total
         FROM reviews r JOIN movies m ON m.id = r.movie_id JOIN users u ON u.id = r.user_id
        WHERE ${where.join(' AND ')}
        ORDER BY r.created_at DESC LIMIT $1 OFFSET $2`,
      params,
    );
    const total = rows[0]?.total ?? 0;
    res.json({
      data: rows.map((r) => ({ ...toReview(r), authorEmail: r.author_email })),
      meta: { page: pg, pageSize: size, total, totalPages: Math.ceil(total / size) },
    });
  },
);

router.patch('/reviews/:id', admin, validate({ params: idParam, body: z.object({ status: z.enum(['published', 'hidden']) }) }), async (req, res) => {
  const { rowCount } = await query('UPDATE reviews SET status = $2 WHERE id = $1', [req.valid.params.id, req.valid.body.status]);
  if (!rowCount) throw notFound('Review not found.');
  await audit(req, 'admin.review_moderated', { entityType: 'review', entityId: req.valid.params.id, metadata: { status: req.valid.body.status } });
  res.json({ data: { id: req.valid.params.id, status: req.valid.body.status } });
});

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
const toAdminUser = (u) => ({
  id: u.id,
  email: u.email,
  fullName: u.full_name,
  phone: u.phone,
  role: u.role,
  isActive: u.is_active,
  emailVerified: Boolean(u.email_verified_at),
  locked: Boolean(u.locked),
  lastLoginAt: u.last_login_at,
  createdAt: u.created_at,
  bookingCount: u.booking_count ?? 0,
});

router.get(
  '/users',
  admin,
  validate({ query: z.object({ q: z.string().trim().max(254).optional(), role: z.enum(['customer', 'staff', 'admin']).optional(), page, pageSize: pageSize(25, 100) }) }),
  async (req, res) => {
    const { q, role, page: pg, pageSize: size } = req.valid.query;
    const params = [size, (pg - 1) * size];
    const where = ['true'];
    if (role) {
      params.push(role);
      where.push(`u.role = $${params.length}`);
    }
    if (q) {
      params.push(`%${escapeLike(q.toLowerCase())}%`);
      where.push(`(u.email LIKE $${params.length} OR lower(u.full_name) LIKE $${params.length})`);
    }
    const { rows } = await query(
      `SELECT u.*, (u.locked_until IS NOT NULL AND u.locked_until > now()) AS locked,
              (SELECT count(*)::int FROM bookings b WHERE b.user_id = u.id AND b.status = 'confirmed') AS booking_count,
              count(*) OVER () AS total
         FROM users u WHERE ${where.join(' AND ')}
        ORDER BY u.created_at DESC LIMIT $1 OFFSET $2`,
      params,
    );
    const total = rows[0]?.total ?? 0;
    res.json({ data: rows.map(toAdminUser), meta: { page: pg, pageSize: size, total, totalPages: Math.ceil(total / size) } });
  },
);

router.patch(
  '/users/:id',
  admin,
  validate({ params: idParam, body: z.object({ role: z.enum(['customer', 'staff', 'admin']).optional(), isActive: z.boolean().optional(), unlock: z.literal(true).optional() }) }),
  async (req, res) => {
    const { id } = req.valid.params;
    const { role, isActive, unlock } = req.valid.body;
    if (id === req.user.id && (role !== undefined || isActive === false)) {
      throw forbidden('You cannot change your own role or deactivate your own account.');
    }
    const updated = await withTransaction(async (db) => {
      const { rows } = await db.query(
        `UPDATE users SET role = coalesce($2, role), is_active = coalesce($3, is_active),
                locked_until = CASE WHEN $4::boolean THEN NULL ELSE locked_until END,
                failed_login_attempts = CASE WHEN $4::boolean THEN 0 ELSE failed_login_attempts END
          WHERE id = $1
          RETURNING *, (locked_until IS NOT NULL AND locked_until > now()) AS locked`,
        [id, role ?? null, isActive ?? null, Boolean(unlock)],
      );
      if (!rows.length) throw notFound('User not found.');
      // Deactivation or a role change takes effect immediately: existing sessions are revoked.
      if (isActive === false || role !== undefined) {
        await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      }
      return rows[0];
    });
    await audit(req, 'admin.user_updated', { entityType: 'user', entityId: id, metadata: { role, isActive, unlock } });
    res.json({ data: toAdminUser(updated) });
  },
);

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------
router.get(
  '/audit-logs',
  admin,
  validate({ query: z.object({ action: optionalText(80), actorId: uuid.optional(), page, pageSize: pageSize(50, 200) }) }),
  async (req, res) => {
    const { action, actorId, page: pg, pageSize: size } = req.valid.query;
    const params = [size, (pg - 1) * size];
    const where = ['true'];
    if (action) {
      params.push(`${escapeLike(action)}%`);
      where.push(`l.action LIKE $${params.length}`);
    }
    if (actorId) {
      params.push(actorId);
      where.push(`l.actor_user_id = $${params.length}`);
    }
    const { rows } = await query(
      `SELECT l.id, l.action, l.entity_type, l.entity_id, l.ip::text AS ip, l.user_agent, l.metadata, l.created_at,
              u.email AS actor_email, count(*) OVER () AS total
         FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_user_id
        WHERE ${where.join(' AND ')}
        ORDER BY l.id DESC LIMIT $1 OFFSET $2`,
      params,
    );
    const total = rows[0]?.total ?? 0;
    res.json({
      data: rows.map((r) => ({
        id: r.id, action: r.action, entityType: r.entity_type, entityId: r.entity_id, ip: r.ip,
        userAgent: r.user_agent, metadata: r.metadata, createdAt: r.created_at, actorEmail: r.actor_email,
      })),
      meta: { page: pg, pageSize: size, total, totalPages: Math.ceil(total / size) },
    });
  },
);

export default router;
