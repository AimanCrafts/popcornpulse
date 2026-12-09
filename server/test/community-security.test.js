import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import request from 'supertest';
import { client, loginAs, makeShowtime, setupTestEnvironment } from './helpers.js';

let env;
before(async () => {
  env = await setupTestEnvironment();
});
after(() => env?.teardown());

const review = (movieId, extra = {}) => ({
  movieId,
  ratings: { story: 5, visuals: 4, sound: 4, entertainment: 5 },
  headline: 'A genuinely great night out',
  body: 'Gorgeous photography, a thunderous score and performances that stay with you.',
  tags: ['Masterpiece'],
  ...extra,
});

describe('reviews', () => {
  test('one review per movie, score computed by the database, verified-viewer badge', async () => {
    const { movieId, showtimeId, seats } = await makeShowtime(env, { hoursAhead: 48 });
    const c = await loginAs(env);
    // A past screening of this movie that the user attended:
    await env.owner.query(`UPDATE showtimes SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [showtimeId]);
    await env.owner.query(
      `WITH b AS (INSERT INTO bookings (reference, user_id, showtime_id, status, confirmed_at, contact_name, contact_email)
                  VALUES ('PP-AAAAAAAA', $1, $2, 'confirmed', now(), 'x', 'x@example.com') RETURNING id)
       INSERT INTO booking_seats (booking_id, showtime_id, seat_id, seat_type, price_cents) SELECT id, $2, $3, 'standard', 1000 FROM b`,
      [c.userId, showtimeId, seats[0].id],
    );
    const r = await c.post('/reviews', review(movieId, { pulseScore: 1 }));
    assert.equal(r.status, 201);
    assert.equal(r.body.data.pulseScore, Math.round((5 * 0.3 + 4 * 0.25 + 4 * 0.2 + 5 * 0.25) * 20));
    assert.equal(r.body.data.verifiedViewer, true);
    const dup = await c.post('/reviews', review(movieId));
    assert.equal(dup.status, 409);

    const edit = await c.patch(`/reviews/${r.body.data.id}`, { headline: 'Updated headline' });
    assert.equal(edit.body.data.headline, 'Updated headline');
  });

  test('unknown tags and out-of-range ratings are rejected', async () => {
    const { movieId } = await makeShowtime(env);
    const c = await loginAs(env);
    assert.equal((await c.post('/reviews', review(movieId, { tags: ['<img src=x onerror=alert(1)>'] }))).status, 422);
    assert.equal((await c.post('/reviews', review(movieId, { ratings: { story: 9, visuals: 4, sound: 4, entertainment: 5 } }))).status, 422);
  });

  test('helpful votes: once per user, never on your own review', async () => {
    const { movieId } = await makeShowtime(env);
    const author = await loginAs(env);
    const voter = await loginAs(env);
    const r = await author.post('/reviews', review(movieId));
    const id = r.body.data.id;
    assert.equal((await author.post(`/reviews/${id}/helpful`)).status, 403);
    await voter.post(`/reviews/${id}/helpful`);
    const twice = await voter.post(`/reviews/${id}/helpful`);
    assert.equal(twice.body.data.helpfulCount, 1);
    assert.equal(twice.body.data.votedHelpful, true);
    const undo = await voter.del(`/reviews/${id}/helpful`);
    assert.equal(undo.body.data.helpfulCount, 0);
  });

  test('coming-soon movies cannot be reviewed; others cannot edit your review', async () => {
    const soon = await makeShowtime(env, { status: 'coming_soon' });
    const c = await loginAs(env);
    assert.equal((await c.post('/reviews', review(soon.movieId))).status, 409);
    const { movieId } = await makeShowtime(env);
    const mine = await c.post('/reviews', review(movieId));
    const other = await loginAs(env);
    assert.equal((await other.patch(`/reviews/${mine.body.data.id}`, { headline: 'hijacked!' })).status, 404);
    assert.equal((await other.del(`/reviews/${mine.body.data.id}`)).status, 404);
  });

  test('hidden reviews disappear from public listings', async () => {
    const { movieId } = await makeShowtime(env);
    const c = await loginAs(env);
    const r = await c.post('/reviews', review(movieId));
    const admin = await loginAs(env, { role: 'admin' });
    await admin.patch(`/admin/reviews/${r.body.data.id}`, { status: 'hidden' });
    const list = await (await client(env.app)).get('/reviews?pageSize=50');
    assert.ok(!list.body.data.some((x) => x.id === r.body.data.id));
  });
});

describe('event RSVPs', () => {
  test('capacity is enforced and party size changes are accounted for', async () => {
    const ev = await env.owner.query(
      `INSERT INTO events (slug, title, description, venue, host, starts_at, capacity)
       VALUES ('small-event', 'Small Event', 'desc', 'Room 1', 'Host', now() + interval '2 days', 5) RETURNING id`,
    );
    const id = ev.rows[0].id;
    const a = await loginAs(env);
    const b = await loginAs(env);
    assert.equal((await a.post(`/events/${id}/rsvp`, { partySize: 4 })).status, 200);
    const full = await b.post(`/events/${id}/rsvp`, { partySize: 2 });
    assert.equal(full.status, 409);
    assert.equal(full.body.error.code, 'EVENT_FULL');
    assert.equal((await a.post(`/events/${id}/rsvp`, { partySize: 3 })).body.data.rsvpCount, 3);
    assert.equal((await b.post(`/events/${id}/rsvp`, { partySize: 2 })).status, 200);
    const left = await a.del(`/events/${id}/rsvp`);
    assert.equal(left.body.data.rsvpCount, 2);
  });
});

describe('input hardening', () => {
  test('SQL metacharacters in search are treated as data', async () => {
    const c = await client(env.app);
    for (const q of ["' OR 1=1 --", "'; DROP TABLE movies; --", '%_\\', 'a:* | b & !c']) {
      const r = await c.get(`/movies?q=${encodeURIComponent(q)}`);
      assert.equal(r.status, 200, q);
    }
    const still = await env.owner.query('SELECT count(*)::int AS n FROM movies');
    assert.ok(still.rows[0].n > 0);
  });

  test('malformed ids, parameter pollution and oversized bodies are rejected cleanly', async () => {
    const c = await loginAs(env);
    assert.equal((await c.get('/showtimes/not-a-uuid')).status, 422);
    assert.equal((await c.get('/movies?genre=Drama&genre=Action')).status, 422);
    const big = await c.post('/bookings', { junk: 'x'.repeat(40_000) });
    assert.equal(big.status, 413);
    const proto = await c.post('/bookings', JSON.parse('{"__proto__": {"admin": true}, "showtimeId": "x"}'));
    assert.equal(proto.status, 422);
  });

  test('errors never leak stack traces or SQL', async () => {
    const c = await client(env.app);
    const r = await c.get('/does-not-exist');
    assert.equal(r.status, 404);
    assert.ok(r.body.error.requestId);
    assert.ok(!JSON.stringify(r.body).match(/at .*\.js|SELECT|postgres/i));
  });

  test('security headers are present', async () => {
    const r = await (await client(env.app)).get('/movies');
    assert.match(r.headers['content-security-policy'], /default-src 'self'/);
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers['x-powered-by'], undefined);
  });
});

describe('database least privilege', () => {
  test('the application role cannot alter schema or erase the audit trail', async () => {
    const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await app.connect();
    try {
      await app.query(`INSERT INTO audit_logs (action) VALUES ('test.entry')`);
      await assert.rejects(app.query('DELETE FROM audit_logs'), /permission denied/);
      await assert.rejects(app.query(`UPDATE audit_logs SET action = 'tampered'`), /permission denied/);
      await assert.rejects(app.query('DROP TABLE movies'), /must be owner|permission denied/);
      await assert.rejects(app.query('CREATE TABLE evil (id int)'), /permission denied/);
      await assert.rejects(app.query(`DELETE FROM schema_migrations`), /permission denied/);
    } finally {
      await app.end();
    }
  });

  test('migrations are recorded with checksums and are idempotent', async () => {
    const { runMigrations } = await import('../src/db/migrate.js');
    const ran = await runMigrations({ connectionString: process.env.MIGRATION_DATABASE_URL, appRole: process.env.DB_APP_ROLE, log: {} });
    assert.deepEqual(ran, []);
  });
});

describe('scheduled maintenance endpoint', () => {
  test('is hidden without the cron secret and expires stale holds with it', async () => {
    const { showtimeId, seats } = await makeShowtime(env, { hoursAhead: 24 });
    const c = await loginAs(env);
    const held = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    assert.equal(held.status, 201);
    await env.owner.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [held.body.data.id]);

    const url = '/api/v1/internal/cron';
    assert.equal((await request(env.app).get(url)).status, 404);
    assert.equal((await request(env.app).get(url).set('Authorization', 'Bearer wrong')).status, 404);

    const ok = await request(env.app).get(url).set('Authorization', `Bearer ${process.env.CRON_SECRET}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.expiredHolds, 1);
    const { rows } = await env.owner.query('SELECT status FROM bookings WHERE id = $1', [held.body.data.id]);
    assert.equal(rows[0].status, 'expired');
  });
});
