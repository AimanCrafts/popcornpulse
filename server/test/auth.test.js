import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { client, loginAs, makeShowtime, setupTestEnvironment } from './helpers.js';

let env;
let outbox;
before(async () => {
  env = await setupTestEnvironment();
  ({ outbox } = await import('../src/lib/mailer.js'));
});
after(() => env?.teardown());

const tokenFrom = (msg) => /token=([A-Za-z0-9_-]{43})/.exec(msg.text)?.[1];
const lastMailTo = (email) => [...outbox].reverse().find((m) => m.to === email);

describe('registration & email verification', () => {
  test('registers, blocks sign-in until verified, then verifies and signs in', async () => {
    const c = await client(env.app);
    const email = 'new.user@example.com';
    const reg = await c.post('/auth/register', { fullName: 'New User', email, password: 'a-very-solid-passphrase' });
    assert.equal(reg.status, 202);

    const early = await c.post('/auth/login', { email, password: 'a-very-solid-passphrase' });
    assert.equal(early.status, 403);
    assert.equal(early.body.error.code, 'EMAIL_NOT_VERIFIED');

    const token = tokenFrom(lastMailTo(email));
    assert.ok(token, 'verification email contains a token');
    const verified = await c.post('/auth/verify-email', { token });
    assert.equal(verified.status, 200);
    assert.equal(verified.body.data.user.emailVerified, true);

    const me = await c.get('/auth/me');
    assert.equal(me.body.data.user.email, email);

    // Tokens are single use.
    const reuse = await c.post('/auth/verify-email', { token });
    assert.equal(reuse.status, 400);

    // Only a hash of the token is stored.
    const stored = await env.owner.query('SELECT token_hash FROM auth_tokens');
    assert.ok(stored.rows.every((r) => !r.token_hash.toString('utf8').includes(token)));
  });

  test('does not reveal whether an email is already registered', async () => {
    const c = await client(env.app);
    const first = await c.post('/auth/register', { fullName: 'A', email: 'dupe@example.com', password: 'a-very-solid-passphrase' });
    const second = await c.post('/auth/register', { fullName: 'B', email: 'dupe@example.com', password: 'another-solid-passphrase' });
    assert.equal(first.status, 202);
    assert.equal(second.status, 202);
    assert.deepEqual(first.body, second.body);
    const users = await env.owner.query(`SELECT full_name FROM users WHERE email = 'dupe@example.com'`);
    assert.equal(users.rowCount, 1);
    assert.equal(users.rows[0].full_name, 'A');
  });

  test('rejects weak and common passwords', async () => {
    const c = await client(env.app);
    const short = await c.post('/auth/register', { fullName: 'X', email: 'weak@example.com', password: 'short' });
    assert.equal(short.status, 422);
    const common = await c.post('/auth/register', { fullName: 'X', email: 'weak@example.com', password: 'password123' });
    assert.equal(common.status, 422);
  });

  test('stores passwords as salted scrypt hashes', async () => {
    const { rows } = await env.owner.query(`SELECT password_hash FROM users WHERE email = 'new.user@example.com'`);
    assert.match(rows[0].password_hash, /^scrypt\$32768\$8\$3\$/);
    assert.ok(!rows[0].password_hash.includes('a-very-solid-passphrase'));
  });
});

describe('sign-in protections', () => {
  test('logout ends the session', async () => {
    const c = await loginAs(env);
    const res = await c.post('/auth/logout');
    assert.equal(res.status, 200);
    const me = await c.get('/auth/me');
    assert.equal(me.body.data.user, null);
  });

  test('login response sets a hardened cookie and the token is stored hashed', async () => {
    const { hashPassword } = await import('../src/lib/crypto.js');
    await env.owner.query(
      `INSERT INTO users (email, full_name, password_hash, email_verified_at) VALUES ('cookie@example.com', 'C', $1, now())`,
      [await hashPassword('cookie-pass-phrase')],
    );
    const c = await client(env.app);
    const res = await c.post('/auth/login', { email: 'cookie@example.com', password: 'cookie-pass-phrase' });
    const cookie = res.headers['set-cookie'].find((s) => s.startsWith('pp_session='));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    const token = /pp_session=([^;]+)/.exec(cookie)[1];
    const raw = await env.owner.query('SELECT count(*)::int AS n FROM sessions WHERE token_hash::text LIKE $1', [`%${token}%`]);
    assert.equal(raw.rows[0].n, 0);
  });

  test('locks the account after repeated failures, with a generic message', async () => {
    const c = await loginAs(env, { email: 'victim@example.com', password: 'the-real-passphrase' });
    await c.post('/auth/logout');
    const attacker = await client(env.app);
    for (let i = 0; i < 5; i++) {
      const r = await attacker.post('/auth/login', { email: 'victim@example.com', password: `wrong-guess-${i}` });
      assert.equal(r.status, 401);
    }
    const locked = await attacker.post('/auth/login', { email: 'victim@example.com', password: 'the-real-passphrase' });
    assert.equal(locked.status, 401, 'correct password is refused while locked');
    const unknown = await attacker.post('/auth/login', { email: 'nobody@example.com', password: 'whatever-pass' });
    assert.equal(unknown.body.error.message, locked.body.error.message, 'no account enumeration via messages');
    const audit = await env.owner.query(`SELECT 1 FROM audit_logs WHERE action = 'auth.lockout'`);
    assert.equal(audit.rowCount, 1);
  });

  test('password reset is single-use and revokes all sessions', async () => {
    const victim = await loginAs(env, { email: 'reset.me@example.com', password: 'old-passphrase-ok' });
    const anon = await client(env.app);
    const r = await anon.post('/auth/forgot-password', { email: 'reset.me@example.com' });
    assert.equal(r.status, 202);
    const unknown = await anon.post('/auth/forgot-password', { email: 'ghost@example.com' });
    assert.deepEqual(unknown.body, r.body);

    const token = tokenFrom(lastMailTo('reset.me@example.com'));
    const done = await anon.post('/auth/reset-password', { token, password: 'brand-new-passphrase' });
    assert.equal(done.status, 200);
    const again = await anon.post('/auth/reset-password', { token, password: 'another-new-passphrase' });
    assert.equal(again.status, 400);

    const stale = await victim.get('/auth/me');
    assert.equal(stale.body.data.user, null, 'old session was revoked');
    const login = await anon.post('/auth/login', { email: 'reset.me@example.com', password: 'brand-new-passphrase' });
    assert.equal(login.status, 200);
  });
});

describe('CSRF & origin checks', () => {
  test('rejects state-changing requests without a CSRF token', async () => {
    const { default: request } = await import('supertest');
    const res = await request(env.app).post('/api/v1/auth/login').send({ email: 'a@example.com', password: 'x' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'CSRF_FAILED');
  });

  test('rejects a mismatched CSRF token', async () => {
    const c = await client(env.app);
    const res = await c.agent.post('/api/v1/auth/logout').set('X-CSRF-Token', 'forged').send({});
    assert.equal(res.status, 403);
  });

  test('rejects foreign origins', async () => {
    const c = await client(env.app);
    const csrf = (await c.get('/auth/csrf')).body.data.csrfToken;
    const res = await c.agent.post('/api/v1/auth/logout').set('X-CSRF-Token', csrf).set('Origin', 'https://evil.example').send({});
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'BAD_ORIGIN');
  });
});

describe('account management', () => {
  test('changing password signs out other devices but keeps the current one', async () => {
    const a = await loginAs(env, { email: 'multi@example.com', password: 'first-passphrase-1' });
    const b = await client(env.app);
    await b.post('/auth/login', { email: 'multi@example.com', password: 'first-passphrase-1' });
    const sessions = await a.get('/account/sessions');
    assert.equal(sessions.body.data.length, 2);

    const wrong = await a.post('/account/password', { currentPassword: 'nope', newPassword: 'second-passphrase-2' });
    assert.equal(wrong.status, 400);
    const ok = await a.post('/account/password', { currentPassword: 'first-passphrase-1', newPassword: 'second-passphrase-2' });
    assert.equal(ok.status, 200);
    assert.ok((await a.get('/auth/me')).body.data.user);
    assert.equal((await b.get('/auth/me')).body.data.user, null);
  });

  test('profile updates are validated', async () => {
    const c = await loginAs(env);
    const bad = await c.patch('/account/profile', { phone: '<script>' });
    assert.equal(bad.status, 422);
    const ok = await c.patch('/account/profile', { fullName: '  Jane  Doe ', phone: '+1 555 123 4567' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.fullName, 'Jane  Doe');
  });

  test('account deletion requires the password and removes personal data', async () => {
    const c = await loginAs(env, { email: 'leaving@example.com', password: 'leaving-passphrase' });
    assert.equal((await c.del('/account', { password: 'wrong' })).status, 400);
    // A past, confirmed booking: kept for the books, but stripped of personal data.
    const past = await makeShowtime(env, { hoursAhead: -72 });
    const b = await env.owner.query(
      `INSERT INTO bookings (reference, user_id, showtime_id, status, contact_name, contact_email, contact_phone,
                             tickets_cents, fees_cents, total_cents, confirmed_at)
       VALUES ('PP-LEAVE234', $1, $2, 'confirmed', 'Leaving Person', 'leaving@example.com', '+1 555 0100', 1000, 150, 1150, now() - interval '4 days')
       RETURNING id`,
      [c.userId, past.showtimeId],
    );
    assert.equal((await c.del('/account', { password: 'leaving-passphrase' })).status, 204);
    const gone = await env.owner.query(`SELECT 1 FROM users WHERE email = 'leaving@example.com'`);
    assert.equal(gone.rowCount, 0);
    const kept = await env.owner.query('SELECT user_id, contact_name, contact_email, contact_phone, total_cents FROM bookings WHERE id = $1', [b.rows[0].id]);
    assert.equal(kept.rows[0].user_id, null);
    assert.equal(kept.rows[0].contact_name, 'Deleted user');
    assert.match(kept.rows[0].contact_email, /@deleted\.invalid$/);
    assert.equal(kept.rows[0].contact_phone, null);
    assert.equal(kept.rows[0].total_cents, 1150);
  });
});

describe('authorization', () => {
  test('customers cannot reach admin endpoints; staff cannot reach admin-only ones', async () => {
    const customer = await loginAs(env);
    assert.equal((await customer.get('/admin/dashboard')).status, 403);
    const staff = await loginAs(env, { role: 'staff' });
    assert.equal((await staff.get('/admin/dashboard')).status, 200);
    assert.equal((await staff.get('/admin/users')).status, 403);
    const anon = await client(env.app);
    assert.equal((await anon.get('/admin/dashboard')).status, 401);
  });

  test('deactivating a user revokes their sessions immediately', async () => {
    const admin = await loginAs(env, { role: 'admin' });
    const user = await loginAs(env);
    const r = await admin.patch(`/admin/users/${user.userId}`, { isActive: false });
    assert.equal(r.status, 200);
    assert.equal((await user.get('/auth/me')).body.data.user, null);
  });

  test('admins cannot demote themselves', async () => {
    const admin = await loginAs(env, { role: 'admin' });
    const r = await admin.patch(`/admin/users/${admin.userId}`, { role: 'customer' });
    assert.equal(r.status, 403);
  });
});
