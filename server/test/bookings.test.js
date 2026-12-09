import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { client, loginAs, makeShowtime, setupTestEnvironment } from './helpers.js';

let env;
before(async () => {
  env = await setupTestEnvironment();
});
after(() => env?.teardown());

const contact = { name: 'Test Buyer', email: 'buyer@example.com' };

describe('seat holds', () => {
  test('requires authentication', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const anon = await client(env.app);
    const r = await anon.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    assert.equal(r.status, 401);
  });

  test('prices are computed server-side from seat types', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const c = await loginAs(env);
    const standard = seats.find((s) => s.seat_type === 'standard');
    const vip = seats.find((s) => s.seat_type === 'vip');
    const r = await c.post('/bookings', { showtimeId, seatIds: [standard.id, vip.id], totalCents: 1 });
    assert.equal(r.status, 201);
    assert.equal(r.body.data.status, 'held');
    assert.equal(r.body.data.amounts.ticketsCents, 1000 + 1800);
    assert.equal(r.body.data.amounts.feesCents, 300);
    assert.equal(r.body.data.amounts.totalCents, 3100);
    assert.ok(new Date(r.body.data.holdExpiresAt) > new Date());
  });

  test('a seat can only be held by one customer, even under concurrency', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const users = await Promise.all(Array.from({ length: 6 }, () => loginAs(env)));
    const results = await Promise.all(users.map((u) => u.post('/bookings', { showtimeId, seatIds: [seats[1].id, seats[2].id] })));
    const statuses = results.map((r) => r.status).sort();
    assert.equal(statuses.filter((s) => s === 201).length, 1, `exactly one winner, got ${statuses}`);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'SEATS_UNAVAILABLE'));
    const active = await env.owner.query('SELECT count(*)::int AS n FROM booking_seats WHERE showtime_id = $1 AND is_active', [showtimeId]);
    assert.equal(active.rows[0].n, 2);
  });

  test('the database itself refuses a double claim', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const c = await loginAs(env);
    const held = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    await assert.rejects(
      env.owner.query(
        `INSERT INTO bookings (id, reference, showtime_id, status, hold_expires_at) VALUES (gen_random_uuid(), 'PP-ZZZZZZZZ', $1, 'held', now() + interval '5 min');
         INSERT INTO booking_seats (booking_id, showtime_id, seat_id, seat_type, price_cents)
         SELECT id, $1, $2, 'standard', 100 FROM bookings WHERE reference = 'PP-ZZZZZZZZ'`.replace(/\$1/g, `'${showtimeId}'`).replace(/\$2/g, `'${seats[0].id}'`),
      ),
      /duplicate key value violates unique constraint "booking_seats_active_claim_key"/,
    );
    assert.equal(held.status, 201);
  });

  test('rejects seats from another auditorium', async () => {
    const a = await makeShowtime(env);
    const b = await makeShowtime(env);
    const c = await loginAs(env);
    const r = await c.post('/bookings', { showtimeId: a.showtimeId, seatIds: [b.seats[0].id] });
    assert.equal(r.status, 422);
  });

  test('starting over replaces the previous hold for the same showtime', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const c = await loginAs(env);
    const first = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    const second = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id, seats[1].id] });
    assert.equal(second.status, 201);
    const old = await env.owner.query('SELECT status FROM bookings WHERE id = $1', [first.body.data.id]);
    assert.equal(old.rows[0].status, 'expired');
  });

  test('expired holds release their seats', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const a = await loginAs(env);
    const b = await loginAs(env);
    const held = await a.post('/bookings', { showtimeId, seatIds: [seats[3].id] });
    await env.owner.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, [held.body.data.id]);
    const map = await b.get(`/showtimes/${showtimeId}/seats`);
    assert.equal(map.body.data.seats.find((s) => s.id === seats[3].id).status, 'available');
    const r = await b.post('/bookings', { showtimeId, seatIds: [seats[3].id] });
    assert.equal(r.status, 201);
    const late = await a.post(`/bookings/${held.body.data.id}/checkout`, { contact, paymentToken: 'tok_visa' });
    assert.equal(late.status, 410);
  });

  test('closed showtimes cannot be booked', async () => {
    const { showtimeId, seats } = await makeShowtime(env, { hoursAhead: -3 });
    const c = await loginAs(env);
    const r = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'SHOWTIME_CLOSED');
  });

  test('seat map marks your own hold distinctly and hides other customers', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const a = await loginAs(env);
    await a.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    const mine = await a.get(`/showtimes/${showtimeId}/seats`);
    assert.equal(mine.body.data.seats[0].status, 'held_by_you');
    const anon = await client(env.app);
    const theirs = await anon.get(`/showtimes/${showtimeId}/seats`);
    assert.equal(theirs.body.data.seats[0].status, 'taken');
    assert.ok(!JSON.stringify(theirs.body).includes(a.userId));
  });
});

describe('checkout, tickets and cancellation', () => {
  test('full purchase flow with concessions, decline and idempotent retry', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const conc = await env.owner.query(`INSERT INTO concessions (name, category, price_cents) VALUES ('Test Popcorn', 'Popcorn', 750) RETURNING id`);
    const c = await loginAs(env);
    const hold = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    const id = hold.body.data.id;

    const withSnacks = await c.put(`/bookings/${id}/concessions`, { items: [{ concessionId: conc.rows[0].id, quantity: 2, priceCents: 1 }] });
    assert.equal(withSnacks.status, 200);
    assert.equal(withSnacks.body.data.amounts.concessionsCents, 1500);
    assert.equal(withSnacks.body.data.amounts.totalCents, 1000 + 150 + 1500);

    const declined = await c.post(`/bookings/${id}/checkout`, { contact, paymentToken: 'tok_chargeDeclined' });
    assert.equal(declined.status, 402);
    assert.equal(declined.body.error.code, 'PAYMENT_DECLINED');

    const paid = await c.post(`/bookings/${id}/checkout`, { contact, paymentToken: 'tok_visa' });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.data.status, 'confirmed');
    assert.match(paid.body.data.ticketCode, /^PP1\.PP-[A-Z2-9]{8}\./);

    const again = await c.post(`/bookings/${id}/checkout`, { contact, paymentToken: 'tok_visa' });
    assert.equal(again.status, 200);
    const charges = await env.owner.query(`SELECT status FROM payments WHERE booking_id = $1 AND kind = 'charge' ORDER BY created_at`, [id]);
    assert.deepEqual(charges.rows.map((r) => r.status), ['failed', 'succeeded'], 'charged exactly once');

    const ics = await c.agent.get(`/api/v1/bookings/${id}/calendar.ics`);
    assert.equal(ics.status, 200);
    assert.match(ics.text, /BEGIN:VCALENDAR/);
  });

  test('customers cannot see or cancel other customers bookings', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const owner = await loginAs(env);
    const other = await loginAs(env);
    const hold = await owner.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    const id = hold.body.data.id;
    assert.equal((await other.get(`/bookings/${id}`)).status, 404);
    assert.equal((await other.post(`/bookings/${id}/checkout`, { contact, paymentToken: 'tok_visa' })).status, 404);
    assert.equal((await other.del(`/bookings/${id}/hold`)).status, 404);
  });

  test('cancellation refunds tickets (minus fees) and returns seats to sale', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const c = await loginAs(env);
    const hold = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id, seats[1].id] });
    const id = hold.body.data.id;
    await c.post(`/bookings/${id}/checkout`, { contact, paymentToken: 'tok_visa' });
    const cancelled = await c.post(`/bookings/${id}/cancel`, {});
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.data.status, 'cancelled');
    assert.equal(cancelled.body.data.amounts.refundedCents, 2000);
    const map = await c.get(`/showtimes/${showtimeId}/seats`);
    assert.equal(map.body.data.seats[0].status, 'available');
    assert.equal((await c.post(`/bookings/${id}/cancel`, {})).status, 409);
  });

  test('cancellation closes before the showtime', async () => {
    const { showtimeId, seats } = await makeShowtime(env, { hoursAhead: 1 });
    const c = await loginAs(env);
    const hold = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    await c.post(`/bookings/${hold.body.data.id}/checkout`, { contact, paymentToken: 'tok_visa' });
    const r = await c.post(`/bookings/${hold.body.data.id}/cancel`, {});
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'CANCELLATION_WINDOW_CLOSED');
  });
});

describe('staff check-in', () => {
  test('accepts a genuine ticket once, rejects forgeries and re-use', async () => {
    const { showtimeId, seats } = await makeShowtime(env, { hoursAhead: 1 });
    const c = await loginAs(env);
    const hold = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    const paid = await c.post(`/bookings/${hold.body.data.id}/checkout`, { contact, paymentToken: 'tok_visa' });
    const code = paid.body.data.ticketCode;
    const staff = await loginAs(env, { role: 'staff' });

    assert.equal((await c.post('/admin/checkin', { code })).status, 403, 'customers cannot check in');
    const forged = code.slice(0, -3) + (code.endsWith('AAA') ? 'BBB' : 'AAA');
    const bad = await staff.post('/admin/checkin', { code: forged });
    assert.equal(bad.status, 409);
    assert.equal(bad.body.error.code, 'TICKET_INVALID');

    const ok = await staff.post('/admin/checkin', { code });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.data.checkedInAt);
    const twice = await staff.post('/admin/checkin', { code });
    assert.equal(twice.body.error.code, 'ALREADY_CHECKED_IN');
  });
});

describe('admin showtime management', () => {
  test('overlapping showtimes in one auditorium are refused', async () => {
    const { movieId, auditoriumId } = await makeShowtime(env, { hoursAhead: 72 });
    const admin = await loginAs(env, { role: 'admin' });
    const startsAt = new Date(Date.now() + 72.5 * 3600_000).toISOString();
    const r = await admin.post('/admin/showtimes', { movieId, auditoriumId, startsAt });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'SCHEDULE_CONFLICT');
    const later = await admin.post('/admin/showtimes', { movieId, auditoriumId, startsAt: new Date(Date.now() + 80 * 3600_000).toISOString() });
    assert.equal(later.status, 201);
  });

  test('cancelling a showtime fully refunds every booking', async () => {
    const { showtimeId, seats } = await makeShowtime(env);
    const c = await loginAs(env);
    const hold = await c.post('/bookings', { showtimeId, seatIds: [seats[0].id] });
    await c.post(`/bookings/${hold.body.data.id}/checkout`, { contact, paymentToken: 'tok_visa' });
    const admin = await loginAs(env, { role: 'admin' });
    const r = await admin.post(`/admin/showtimes/${showtimeId}/cancel`, { reason: 'Projector failure' });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.bookingsRefunded, 1);
    const b = await c.get(`/bookings/${hold.body.data.id}`);
    assert.equal(b.body.data.status, 'cancelled');
    assert.equal(b.body.data.amounts.refundedCents, 1150);
  });
});
