import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { AppError, conflict, notFound } from '../lib/errors.js';
import { sendMail } from '../lib/mailer.js';
import { idParam, newPassword, phone, text, uuid, validate } from '../lib/validate.js';
import { clearSessionCookie, requireAuth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/security.js';
import { publicUser } from './auth.js';
import { loadBookingDetail, serializeBooking } from './bookings.js';
import { REVIEW_SELECT } from './community.js';
import { toEvent, toMovie, toReview } from './serializers.js';

const router = Router();
router.use(requireAuth);

async function currentUser(id) {
  const { rows } = await query('SELECT id, email, full_name, phone, role, email_verified_at, created_at FROM users WHERE id = $1', [id]);
  return publicUser(rows[0]);
}

router.get('/profile', async (req, res) => {
  res.json({ data: await currentUser(req.user.id) });
});

router.patch(
  '/profile',
  writeLimiter,
  validate({ body: z.object({ fullName: text(1, 80).optional(), phone: phone.optional() }) }),
  async (req, res) => {
    const { fullName, phone: ph } = req.valid.body;
    await query(
      `UPDATE users SET full_name = coalesce($2, full_name),
                        phone = CASE WHEN $3::boolean THEN $4 ELSE phone END
        WHERE id = $1`,
      [req.user.id, fullName ?? null, ph !== undefined, ph ?? null],
    );
    await audit(req, 'account.profile_updated', { entityType: 'user', entityId: req.user.id });
    res.json({ data: await currentUser(req.user.id) });
  },
);

async function assertPassword(userId, password) {
  const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (!(await verifyPassword(password, rows[0]?.password_hash ?? null))) {
    throw new AppError(400, 'WRONG_PASSWORD', 'Your current password is incorrect.');
  }
}

router.post(
  '/password',
  writeLimiter,
  validate({ body: z.object({ currentPassword: z.string().min(1).max(128), newPassword }) }),
  async (req, res) => {
    const { currentPassword, newPassword: next } = req.valid.body;
    await assertPassword(req.user.id, currentPassword);
    if (currentPassword === next) throw new AppError(400, 'SAME_PASSWORD', 'Choose a password you have not used here before.');
    const hash = await hashPassword(next);
    await withTransaction(async (db) => {
      await db.query('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1', [req.user.id, hash]);
      // Sign out every other device; keep the current session.
      await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [req.user.id, req.sessionId]);
    });
    await audit(req, 'account.password_changed', { entityType: 'user', entityId: req.user.id });
    sendMail({
      to: req.user.email,
      subject: 'Your PopcornPulse password was changed',
      paragraphs: [`Hi ${req.user.fullName},`, 'Your password was changed and your other devices were signed out. If this was not you, reset your password immediately.'],
    });
    res.json({ data: { ok: true } });
  },
);

router.get('/sessions', async (req, res) => {
  const { rows } = await query(
    `SELECT id, ip::text AS ip, user_agent, created_at, last_seen_at, expires_at
       FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
      ORDER BY last_seen_at DESC`,
    [req.user.id],
  );
  res.json({
    data: rows.map((s) => ({
      id: s.id,
      ip: s.ip,
      userAgent: s.user_agent,
      createdAt: s.created_at,
      lastSeenAt: s.last_seen_at,
      expiresAt: s.expires_at,
      current: s.id === req.sessionId,
    })),
  });
});

router.delete('/sessions/:id', writeLimiter, validate({ params: idParam }), async (req, res) => {
  const { rowCount } = await query(
    'UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL',
    [req.valid.params.id, req.user.id],
  );
  if (!rowCount) throw notFound('Session not found.');
  if (req.valid.params.id === req.sessionId) clearSessionCookie(res);
  await audit(req, 'account.session_revoked', { entityType: 'session', entityId: req.valid.params.id });
  res.status(204).end();
});

router.post('/sessions/revoke-others', writeLimiter, async (req, res) => {
  const { rowCount } = await query(
    'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL',
    [req.user.id, req.sessionId],
  );
  await audit(req, 'account.sessions_revoked', { entityType: 'user', entityId: req.user.id, metadata: { count: rowCount } });
  res.json({ data: { revoked: rowCount } });
});

router.get(
  '/bookings',
  validate({ query: z.object({ scope: z.enum(['upcoming', 'past', 'all']).default('upcoming') }) }),
  async (req, res) => {
    const { scope } = req.valid.query;
    const filter = {
      upcoming: "AND b.status IN ('confirmed', 'held') AND st.ends_at > now()",
      past: "AND (st.ends_at <= now() OR b.status = 'cancelled')",
      all: '',
    }[scope];
    const { rows } = await query(
      `SELECT b.id FROM bookings b JOIN showtimes st ON st.id = b.showtime_id
        WHERE b.user_id = $1 AND b.status <> 'expired'
          AND NOT (b.status = 'held' AND b.hold_expires_at <= now()) ${filter}
        ORDER BY st.starts_at ${scope === 'upcoming' ? 'ASC' : 'DESC'}
        LIMIT 100`,
      [req.user.id],
    );
    const details = await Promise.all(rows.map((r) => loadBookingDetail(r.id)));
    res.json({ data: details.map((d) => serializeBooking(d)) });
  },
);

router.get('/watchlist', async (req, res) => {
  const { rows } = await query(
    `SELECT m.*, w.created_at AS added_at, rs.review_count, rs.audience_score, up.next_showtime_at, up.formats
       FROM watchlist_items w JOIN movies m ON m.id = w.movie_id
       LEFT JOIN LATERAL (SELECT count(*)::int AS review_count, round(avg(pulse_score))::int AS audience_score
                            FROM reviews rv WHERE rv.movie_id = m.id AND rv.status = 'published') rs ON true
       LEFT JOIN LATERAL (SELECT min(st.starts_at) AS next_showtime_at, array_agg(DISTINCT a.format) AS formats
                            FROM showtimes st JOIN auditoriums a ON a.id = st.auditorium_id
                           WHERE st.movie_id = m.id AND st.status = 'scheduled' AND st.starts_at > now()) up ON true
      WHERE w.user_id = $1 AND m.status <> 'archived'
      ORDER BY w.created_at DESC`,
    [req.user.id],
  );
  res.json({ data: rows.map((r) => ({ ...toMovie({ ...r, inWatchlist: true }), addedAt: r.added_at })) });
});

router.put('/watchlist/:movieId', writeLimiter, validate({ params: z.object({ movieId: uuid }) }), async (req, res) => {
  const { rowCount } = await query(
    `INSERT INTO watchlist_items (user_id, movie_id)
     SELECT $1, id FROM movies WHERE id = $2 AND status <> 'archived'
     ON CONFLICT DO NOTHING`,
    [req.user.id, req.valid.params.movieId],
  );
  if (!rowCount) {
    const exists = await query('SELECT 1 FROM movies WHERE id = $1', [req.valid.params.movieId]);
    if (!exists.rowCount) throw notFound('Movie not found.');
  }
  res.json({ data: { movieId: req.valid.params.movieId, inWatchlist: true } });
});

router.delete('/watchlist/:movieId', writeLimiter, validate({ params: z.object({ movieId: uuid }) }), async (req, res) => {
  await query('DELETE FROM watchlist_items WHERE user_id = $1 AND movie_id = $2', [req.user.id, req.valid.params.movieId]);
  res.json({ data: { movieId: req.valid.params.movieId, inWatchlist: false } });
});

router.get('/reviews', async (req, res) => {
  const { rows } = await query(
    `SELECT ${REVIEW_SELECT}, false AS voted_helpful
       FROM reviews r JOIN movies m ON m.id = r.movie_id JOIN users u ON u.id = r.user_id
      WHERE r.user_id = $1 ORDER BY r.created_at DESC`,
    [req.user.id],
  );
  res.json({ data: rows.map((r) => toReview(r, req.user.id)) });
});

router.get('/rsvps', async (req, res) => {
  const { rows } = await query(
    `SELECT e.*, m.slug AS movie_slug, m.title AS movie_title, c.name AS cinema_name, c.timezone AS cinema_timezone,
            er.party_size AS my_party_size
       FROM event_rsvps er JOIN events e ON e.id = er.event_id
       LEFT JOIN movies m ON m.id = e.movie_id LEFT JOIN cinemas c ON c.id = e.cinema_id
      WHERE er.user_id = $1 ORDER BY e.starts_at DESC`,
    [req.user.id],
  );
  res.json({ data: rows.map(toEvent) });
});

/** Data portability: everything we hold about the user, as JSON. */
router.get('/export', async (req, res) => {
  const uid = req.user.id;
  const [user, bookings, reviews, watchlist, rsvps, sessions] = await Promise.all([
    query('SELECT id, email, full_name, phone, role, email_verified_at, created_at, last_login_at FROM users WHERE id = $1', [uid]),
    query(
      `SELECT b.reference, b.status, b.total_cents, b.refunded_cents, b.currency, b.contact_name, b.contact_email, b.contact_phone,
              b.created_at, b.confirmed_at, b.cancelled_at, m.title AS movie, st.starts_at
         FROM bookings b JOIN showtimes st ON st.id = b.showtime_id JOIN movies m ON m.id = st.movie_id
        WHERE b.user_id = $1 AND b.status IN ('confirmed', 'cancelled') ORDER BY b.created_at`,
      [uid],
    ),
    query('SELECT m.title AS movie, r.headline, r.body, r.pulse_score, r.created_at FROM reviews r JOIN movies m ON m.id = r.movie_id WHERE r.user_id = $1', [uid]),
    query('SELECT m.title AS movie, w.created_at FROM watchlist_items w JOIN movies m ON m.id = w.movie_id WHERE w.user_id = $1', [uid]),
    query('SELECT e.title AS event, er.party_size, er.created_at FROM event_rsvps er JOIN events e ON e.id = er.event_id WHERE er.user_id = $1', [uid]),
    query('SELECT ip::text AS ip, user_agent, created_at, last_seen_at FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [uid]),
  ]);
  await audit(req, 'account.data_exported', { entityType: 'user', entityId: uid });
  res.setHeader('Content-Disposition', 'attachment; filename="popcornpulse-my-data.json"');
  res.json({
    exportedAt: new Date().toISOString(),
    profile: user.rows[0],
    bookings: bookings.rows,
    reviews: reviews.rows,
    watchlist: watchlist.rows,
    eventRsvps: rsvps.rows,
    recentSessions: sessions.rows,
  });
});

/**
 * Account deletion. Personal data is erased; completed booking records are kept
 * (detached from the account) because they are financial records.
 */
router.delete('/', writeLimiter, validate({ body: z.object({ password: z.string().min(1).max(128) }) }), async (req, res) => {
  await assertPassword(req.user.id, req.valid.body.password);
  await withTransaction(async (db) => {
    const upcoming = await db.query(
      `SELECT 1 FROM bookings b JOIN showtimes st ON st.id = b.showtime_id
        WHERE b.user_id = $1 AND b.status = 'confirmed' AND st.ends_at > now() LIMIT 1`,
      [req.user.id],
    );
    if (upcoming.rowCount) {
      throw conflict('HAS_UPCOMING_BOOKINGS', 'You have upcoming bookings. Cancel them (or wait until they have passed) before deleting your account.');
    }
    if (req.user.role === 'admin') {
      const admins = await db.query(`SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND is_active`);
      if (admins.rows[0].n <= 1) throw conflict('LAST_ADMIN', 'You are the last administrator; promote someone else first.');
    }
    // Release any open holds, then rebalance event head-counts before the RSVPs cascade away.
    await db.query(
      `WITH h AS (UPDATE bookings SET status = 'expired', hold_expires_at = NULL, cancellation_reason = 'account_deleted'
                   WHERE user_id = $1 AND status = 'held' RETURNING id)
       UPDATE booking_seats SET is_active = false WHERE booking_id IN (SELECT id FROM h)`,
      [req.user.id],
    );
    await db.query(
      `UPDATE events e SET rsvp_count = e.rsvp_count - er.party_size
         FROM event_rsvps er WHERE er.event_id = e.id AND er.user_id = $1`,
      [req.user.id],
    );
    // Past bookings stay for financial records but lose all personal data.
    await db.query(
      `UPDATE bookings
          SET contact_name = CASE WHEN contact_name IS NULL THEN NULL ELSE 'Deleted user' END,
              contact_email = CASE WHEN contact_email IS NULL THEN NULL ELSE 'deleted-' || left(id::text, 8) || '@deleted.invalid' END,
              contact_phone = NULL
        WHERE user_id = $1`,
      [req.user.id],
    );
    await db.query('DELETE FROM users WHERE id = $1', [req.user.id]);
  });
  await audit(req, 'account.deleted', { entityType: 'user', entityId: req.user.id, actorId: null });
  clearSessionCookie(res);
  res.status(204).end();
});

export default router;
