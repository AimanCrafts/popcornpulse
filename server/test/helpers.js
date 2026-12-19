// Integration-test harness: every test file gets a fresh, real PostgreSQL database
// with the production role split (schema owner for migrations, DML-only app role).
// Uses TEST_PG_ADMIN_URL (e.g. a CI service container) when set, otherwise boots
// embedded PostgreSQL binaries in a temp directory.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

const OWNER = 'pp_test_owner';
const APP = 'pp_test_app';

export async function setupTestEnvironment() {
  let embedded = null;
  let embeddedDir = null;
  let adminUrl = process.env.TEST_PG_ADMIN_URL;
  if (!adminUrl) {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const port = 55000 + Math.floor(Math.random() * 5000);
    embeddedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-test-pg-'));
    // persistent: true — we delete the directory ourselves (with retries), because on
    // Windows the server can still hold file handles for a moment after stop().
    embedded = new EmbeddedPostgres({ databaseDir: embeddedDir, user: 'postgres', password: 'postgres', port, persistent: true, onLog: () => {} });
    await embedded.initialise();
    await embedded.start();
    adminUrl = `postgres://postgres:postgres@127.0.0.1:${port}/postgres`;
  }

  const dbName = `pp_test_${crypto.randomBytes(4).toString('hex')}`;
  const ownerPw = crypto.randomBytes(12).toString('hex');
  const appPw = crypto.randomBytes(12).toString('hex');
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  for (const [role, pw] of [[OWNER, ownerPw], [APP, appPw]]) {
    const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    await admin.query(`${exists.rowCount ? 'ALTER' : 'CREATE'} ROLE ${role} LOGIN PASSWORD '${pw}' NOSUPERUSER NOCREATEDB NOCREATEROLE`);
  }
  await admin.query(`CREATE DATABASE ${dbName} OWNER ${OWNER}`);
  await admin.query(`REVOKE ALL ON DATABASE ${dbName} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${dbName} TO ${APP}`);
  await admin.end();

  const base = new URL(adminUrl);
  const urlFor = (user, pw) => `postgres://${user}:${pw}@${base.host}/${dbName}`;
  const ownerUrl = urlFor(OWNER, ownerPw);

  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: urlFor(APP, appPw),
    MIGRATION_DATABASE_URL: ownerUrl,
    DB_APP_ROLE: APP,
    TICKET_SIGNING_SECRET: crypto.randomBytes(32).toString('hex'),
    APP_ORIGIN: 'http://localhost:5173',
    RATE_LIMIT_ENABLED: 'false',
    BOOKING_FEE_CENTS: '150',
    CANCELLATION_CUTOFF_HOURS: '2',
    CRON_SECRET: 'test-cron-secret-0123456789abcdef0123456789',
  });

  const { runMigrations } = await import('../src/db/migrate.js');
  await runMigrations({ connectionString: ownerUrl, appRole: APP, log: {} });
  const { createApp } = await import('../src/app.js');
  const poolMod = await import('../src/db/pool.js');
  const owner = new pg.Pool({ connectionString: ownerUrl, max: 2 });

  return {
    app: createApp(),
    owner, // privileged pool for fixtures and assertions
    pool: poolMod.getPool(),
    async teardown() {
      await owner.end();
      await poolMod.closePool();
      if (embedded) {
        await embedded.stop();
        try {
          fs.rmSync(embeddedDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        } catch (err) {
          // Windows can keep a handle on the data directory briefly after shutdown; it lives
          // in the OS temp folder, so leaving it behind must not fail the suite.
          if (err.code !== 'EBUSY' && err.code !== 'EPERM') throw err;
        }
      } else {
        const a = new pg.Client({ connectionString: adminUrl });
        await a.connect();
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
        await a.end();
      }
    },
  };
}

/** A cookie-jar HTTP client that speaks the API's CSRF protocol. */
export async function client(app) {
  const { default: request } = await import('supertest');
  const agent = request.agent(app);
  const res = await agent.get('/api/v1/auth/csrf');
  let csrf = res.body.data.csrfToken;
  const refreshCsrf = (r) => {
    const set = r.headers['set-cookie'] || [];
    for (const c of set) {
      const m = /^pp_csrf=([^;]+)/.exec(c);
      if (m) csrf = m[1];
    }
    return r;
  };
  const send = (method) => (url, body) =>
    agent[method](`/api/v1${url}`)
      .set('X-CSRF-Token', csrf)
      .set('Origin', 'http://localhost:5173')
      .send(body)
      .then(refreshCsrf);
  return {
    agent,
    get: (url) => agent.get(`/api/v1${url}`).then(refreshCsrf),
    post: send('post'),
    put: send('put'),
    patch: send('patch'),
    del: send('delete'),
  };
}

/** Insert a verified user directly and return a logged-in client. */
export async function loginAs(env, { role = 'customer', email, password = 'correct-horse-battery' } = {}) {
  const { hashPassword } = await import('../src/lib/crypto.js');
  const addr = email || `${role}.${crypto.randomBytes(4).toString('hex')}@example.com`;
  const { rows } = await env.owner.query(
    `INSERT INTO users (email, full_name, password_hash, role, email_verified_at) VALUES ($1, $2, $3, $4, now()) RETURNING id`,
    [addr, `Test ${role}`, await hashPassword(password), role],
  );
  const c = await client(env.app);
  const res = await c.post('/auth/login', { email: addr, password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return Object.assign(c, { userId: rows[0].id, email: addr });
}

/** Create a cinema, a small auditorium (3 rows x 4 seats) and a showtime starting in `hoursAhead`. */
export async function makeShowtime(env, { hoursAhead = 48, status = 'now_showing' } = {}) {
  const { generateSeats, insertSeats } = await import('../src/services/layout.js');
  const tag = crypto.randomBytes(3).toString('hex');
  const m = await env.owner.query(
    `INSERT INTO movies (slug, title, synopsis, runtime_minutes, status, genres) VALUES ($1, $2, 'A test film.', 100, $3, '{Drama}') RETURNING id`,
    [`film-${tag}`, `Film ${tag}`, status],
  );
  const c = await env.owner.query(
    `INSERT INTO cinemas (slug, name, address_line, city, timezone) VALUES ($1, 'Test Cinema', '1 Test St', 'Testville', 'UTC') RETURNING id`,
    [`cinema-${tag}`],
  );
  const a = await env.owner.query(`INSERT INTO auditoriums (cinema_id, name, format) VALUES ($1, 'Screen 1', 'IMAX') RETURNING id`, [c.rows[0].id]);
  await insertSeats(env.owner, a.rows[0].id, generateSeats({ rows: 3, seatsPerRow: 4, premiumRows: 1, vipRows: 1, accessibleSeats: 0 }));
  const st = await env.owner.query(
    `INSERT INTO showtimes (movie_id, auditorium_id, starts_at, ends_at, price_standard_cents, price_premium_cents, price_vip_cents)
     VALUES ($1, $2, now() + make_interval(hours => $3), now() + make_interval(hours => $3) + interval '2 hours', 1000, 1300, 1800)
     RETURNING id`,
    [m.rows[0].id, a.rows[0].id, hoursAhead],
  );
  const seats = await env.owner.query(
    `SELECT id, row_label || seat_number AS label, seat_type FROM seats WHERE auditorium_id = $1 ORDER BY row_label, seat_number`,
    [a.rows[0].id],
  );
  return { movieId: m.rows[0].id, showtimeId: st.rows[0].id, auditoriumId: a.rows[0].id, seats: seats.rows };
}
