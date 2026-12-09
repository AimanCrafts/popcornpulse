import { Router } from 'express';
import { z } from 'zod';
import config from '../config.js';
import { query, withTransaction } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { formatShowtime } from '../lib/format.js';
import { sendMail } from '../lib/mailer.js';
import { idParam, page, pageSize, slug, text, uuid, validate } from '../lib/validate.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/security.js';
import { toEvent, toReview } from './serializers.js';

const router = Router();

export const REVIEW_TAGS = [
  'Must Watch in IMAX', 'Masterpiece', 'Mind-Bending', 'Stunning Visuals', 'Soundtrack Gold', 'Oscar Contender',
  'Instant Classic', 'Emotional', 'Pure Cinema', 'Chilling', 'Flawless Acting', 'Historic', 'Edge of Your Seat',
  'Feel-Good', 'Slow Burn', 'Laugh Out Loud', 'Family Friendly', 'Overhyped',
];

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------
export const REVIEW_SELECT = `
  r.*, m.slug AS movie_slug, m.title AS movie_title, u.full_name AS author_name`;

const reviewListSchema = z.object({
  movie: slug.optional(),
  sort: z.enum(['recent', 'helpful', 'highest', 'lowest']).default('recent'),
  page,
  pageSize: pageSize(10, 50),
});

const REVIEW_SORTS = {
  recent: 'r.created_at DESC',
  helpful: 'r.helpful_count DESC, r.created_at DESC',
  highest: 'r.pulse_score DESC, r.created_at DESC',
  lowest: 'r.pulse_score ASC, r.created_at DESC',
};

router.get('/reviews', validate({ query: reviewListSchema }), async (req, res) => {
  const { movie, sort, page: pg, pageSize: size } = req.valid.query;
  const params = [req.user?.id ?? null, size, (pg - 1) * size];
  const where = ["r.status = 'published'"];
  if (movie) {
    params.push(movie);
    where.push(`m.slug = $${params.length}`);
  }
  const { rows } = await query(
    `SELECT ${REVIEW_SELECT},
            ($1::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM review_votes v WHERE v.review_id = r.id AND v.user_id = $1)) AS voted_helpful,
            count(*) OVER () AS total
       FROM reviews r JOIN movies m ON m.id = r.movie_id JOIN users u ON u.id = r.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${REVIEW_SORTS[sort]}
      LIMIT $2 OFFSET $3`,
    params,
  );
  const total = rows[0]?.total ?? 0;
  res.json({
    data: rows.map((r) => toReview(r, req.user?.id)),
    meta: { page: pg, pageSize: size, total, totalPages: Math.ceil(total / size) },
  });
});

router.get('/reviews/tags', (_req, res) => res.json({ data: REVIEW_TAGS }));

const rating = z.number().int().min(1).max(5);
const reviewBody = {
  ratings: z.object({ story: rating, visuals: rating, sound: rating, entertainment: rating }),
  headline: text(3, 120),
  body: text(20, 4000),
  containsSpoilers: z.boolean().default(false),
  tags: z
    .array(z.enum(REVIEW_TAGS))
    .max(5, 'Choose up to 5 tags.')
    .default([])
    .transform((t) => [...new Set(t)]),
};
const createReviewSchema = z.object({ movieId: uuid, ...reviewBody });
const updateReviewSchema = z.object(reviewBody).partial();

async function loadReview(id, viewerId) {
  const { rows } = await query(
    `SELECT ${REVIEW_SELECT},
            ($2::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM review_votes v WHERE v.review_id = r.id AND v.user_id = $2)) AS voted_helpful
       FROM reviews r JOIN movies m ON m.id = r.movie_id JOIN users u ON u.id = r.user_id WHERE r.id = $1`,
    [id, viewerId],
  );
  return rows[0] ? toReview(rows[0], viewerId) : null;
}

router.post('/reviews', requireAuth, requireVerifiedEmail, writeLimiter, validate({ body: createReviewSchema }), async (req, res) => {
  const { movieId, ratings, headline, body, containsSpoilers, tags } = req.valid.body;
  const movie = await query('SELECT id, status FROM movies WHERE id = $1', [movieId]);
  if (!movie.rowCount || movie.rows[0].status === 'archived') throw notFound('Movie not found.');
  if (movie.rows[0].status === 'coming_soon') throw conflict('NOT_RELEASED', 'Reviews open once the movie is released.');

  const { rows } = await query(
    `INSERT INTO reviews (movie_id, user_id, rating_story, rating_visuals, rating_sound, rating_entertainment,
                          headline, body, contains_spoilers, tags, verified_viewer)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
             EXISTS (SELECT 1 FROM bookings b JOIN showtimes st ON st.id = b.showtime_id
                      WHERE b.user_id = $2 AND st.movie_id = $1 AND b.status = 'confirmed' AND st.starts_at < now()))
     ON CONFLICT (movie_id, user_id) DO NOTHING
     RETURNING id`,
    [movieId, req.user.id, ratings.story, ratings.visuals, ratings.sound, ratings.entertainment, headline, body, containsSpoilers, tags],
  );
  if (!rows.length) throw conflict('ALREADY_REVIEWED', 'You have already reviewed this movie. You can edit your existing review instead.');
  await audit(req, 'review.created', { entityType: 'review', entityId: rows[0].id });
  res.status(201).json({ data: await loadReview(rows[0].id, req.user.id) });
});

router.patch('/reviews/:id', requireAuth, writeLimiter, validate({ params: idParam, body: updateReviewSchema }), async (req, res) => {
  const { id } = req.valid.params;
  const b = req.valid.body;
  const { rows } = await query(
    `UPDATE reviews SET
        rating_story = coalesce($3, rating_story), rating_visuals = coalesce($4, rating_visuals),
        rating_sound = coalesce($5, rating_sound), rating_entertainment = coalesce($6, rating_entertainment),
        headline = coalesce($7, headline), body = coalesce($8, body),
        contains_spoilers = coalesce($9, contains_spoilers), tags = coalesce($10, tags)
      WHERE id = $1 AND user_id = $2
      RETURNING id`,
    [id, req.user.id, b.ratings?.story, b.ratings?.visuals, b.ratings?.sound, b.ratings?.entertainment, b.headline, b.body, b.containsSpoilers, b.tags],
  );
  if (!rows.length) throw notFound('Review not found.');
  res.json({ data: await loadReview(id, req.user.id) });
});

router.delete('/reviews/:id', requireAuth, writeLimiter, validate({ params: idParam }), async (req, res) => {
  const { id } = req.valid.params;
  const isAdmin = req.user.role === 'admin';
  const { rowCount } = await query(`DELETE FROM reviews WHERE id = $1 AND (user_id = $2 OR $3)`, [id, req.user.id, isAdmin]);
  if (!rowCount) throw notFound('Review not found.');
  await audit(req, 'review.deleted', { entityType: 'review', entityId: id });
  res.status(204).end();
});

router.post('/reviews/:id/helpful', requireAuth, writeLimiter, validate({ params: idParam }), async (req, res) => {
  const { id } = req.valid.params;
  const { rows } = await query(`SELECT user_id FROM reviews WHERE id = $1 AND status = 'published'`, [id]);
  if (!rows.length) throw notFound('Review not found.');
  if (rows[0].user_id === req.user.id) throw forbidden('You cannot vote on your own review.');
  await query('INSERT INTO review_votes (review_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, req.user.id]);
  res.json({ data: await loadReview(id, req.user.id) });
});

router.delete('/reviews/:id/helpful', requireAuth, writeLimiter, validate({ params: idParam }), async (req, res) => {
  const { id } = req.valid.params;
  await query('DELETE FROM review_votes WHERE review_id = $1 AND user_id = $2', [id, req.user.id]);
  const review = await loadReview(id, req.user.id);
  if (!review) throw notFound('Review not found.');
  res.json({ data: review });
});

// ---------------------------------------------------------------------------
// Community events
// ---------------------------------------------------------------------------
export const EVENT_SELECT = `
  e.*, m.slug AS movie_slug, m.title AS movie_title, c.name AS cinema_name, c.timezone AS cinema_timezone`;

router.get('/events', validate({ query: z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') }) }), async (req, res) => {
  const upcoming = req.valid.query.scope === 'upcoming';
  const { rows } = await query(
    `SELECT ${EVENT_SELECT},
            (SELECT party_size FROM event_rsvps er WHERE er.event_id = e.id AND er.user_id = $1) AS my_party_size
       FROM events e LEFT JOIN movies m ON m.id = e.movie_id LEFT JOIN cinemas c ON c.id = e.cinema_id
      WHERE ${upcoming ? 'e.starts_at > now()' : 'e.starts_at <= now()'}
      ORDER BY e.starts_at ${upcoming ? 'ASC' : 'DESC'}
      LIMIT 100`,
    [req.user?.id ?? null],
  );
  res.json({ data: rows.map(toEvent) });
});

async function loadEvent(where, param, viewerId) {
  const { rows } = await query(
    `SELECT ${EVENT_SELECT},
            (SELECT party_size FROM event_rsvps er WHERE er.event_id = e.id AND er.user_id = $2) AS my_party_size
       FROM events e LEFT JOIN movies m ON m.id = e.movie_id LEFT JOIN cinemas c ON c.id = e.cinema_id
      WHERE ${where} = $1`,
    [param, viewerId ?? null],
  );
  return rows[0] ? toEvent(rows[0]) : null;
}

router.get('/events/:slug', validate({ params: z.object({ slug }) }), async (req, res) => {
  const event = await loadEvent('e.slug', req.valid.params.slug, req.user?.id);
  if (!event) throw notFound('Event not found.');
  res.json({ data: event });
});

router.post(
  '/events/:id/rsvp',
  requireAuth,
  writeLimiter,
  validate({ params: idParam, body: z.object({ partySize: z.number().int().min(1).max(4).default(1) }) }),
  async (req, res) => {
    const { id } = req.valid.params;
    const { partySize } = req.valid.body;
    const isNew = await withTransaction(async (db) => {
      const ev = await db.query('SELECT capacity, rsvp_count, status, starts_at > now() AS upcoming FROM events WHERE id = $1 FOR UPDATE', [id]);
      if (!ev.rowCount) throw notFound('Event not found.');
      const e = ev.rows[0];
      if (e.status !== 'scheduled' || !e.upcoming) throw conflict('EVENT_CLOSED', 'RSVPs for this event are closed.');
      const existing = await db.query('SELECT party_size FROM event_rsvps WHERE event_id = $1 AND user_id = $2', [id, req.user.id]);
      const previous = existing.rows[0]?.party_size ?? 0;
      const delta = partySize - previous;
      if (e.rsvp_count + delta > e.capacity) {
        const left = e.capacity - e.rsvp_count + previous;
        throw conflict('EVENT_FULL', left > 0 ? `Only ${left} spot${left === 1 ? '' : 's'} left for this event.` : 'This event is fully booked.');
      }
      await db.query(
        `INSERT INTO event_rsvps (event_id, user_id, party_size) VALUES ($1, $2, $3)
         ON CONFLICT (event_id, user_id) DO UPDATE SET party_size = EXCLUDED.party_size`,
        [id, req.user.id, partySize],
      );
      await db.query('UPDATE events SET rsvp_count = rsvp_count + $2 WHERE id = $1', [id, delta]);
      return previous === 0;
    });
    const event = await loadEvent('e.id', id, req.user.id);
    if (isNew) {
      await audit(req, 'event.rsvp', { entityType: 'event', entityId: id, metadata: { partySize } });
      sendMail({
        to: req.user.email,
        subject: `You're on the list: ${event.title}`,
        paragraphs: [
          `Hi ${req.user.fullName},`,
          `Your RSVP for ${partySize} ${partySize === 1 ? 'guest' : 'guests'} is confirmed.`,
          `${event.title}\n${formatShowtime(event.startsAt, event.cinema?.timezone || 'UTC')}\n${event.venue}`,
        ],
        action: { label: 'Event details', url: `${config.appOrigin}/events/${event.slug}` },
      });
    }
    res.json({ data: event });
  },
);

router.delete('/events/:id/rsvp', requireAuth, writeLimiter, validate({ params: idParam }), async (req, res) => {
  const { id } = req.valid.params;
  await withTransaction(async (db) => {
    const ev = await db.query('SELECT 1 FROM events WHERE id = $1 FOR UPDATE', [id]);
    if (!ev.rowCount) throw notFound('Event not found.');
    const del = await db.query('DELETE FROM event_rsvps WHERE event_id = $1 AND user_id = $2 RETURNING party_size', [id, req.user.id]);
    if (del.rowCount) await db.query('UPDATE events SET rsvp_count = rsvp_count - $2 WHERE id = $1', [id, del.rows[0].party_size]);
  });
  res.json({ data: await loadEvent('e.id', id, req.user.id) });
});

export default router;
