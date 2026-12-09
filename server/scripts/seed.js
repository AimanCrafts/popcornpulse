// Seed a fresh database with the PopcornPulse demo catalogue and realistic activity.
//   npm run db:seed            → seeds an empty database
//   npm run db:seed -- --reset → wipes all data first (refused in production)
//
// Staff accounts get random passwords printed once (override with SEED_ADMIN_PASSWORD
// / SEED_STAFF_PASSWORD / SEED_DEMO_PASSWORD).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { bookingReference, hashPassword } from '../src/lib/crypto.js';
import { generateSeats, insertSeats } from '../src/services/layout.js';
import { addDays, localDate, scheduleShowtimes } from '../src/services/scheduler.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(fs.readFileSync(path.join(here, '..', 'seed', 'catalog.json'), 'utf8'));
const reset = process.argv.includes('--reset');

// Deterministic PRNG so the demo data is reproducible.
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261209);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

const TZ = 'America/New_York';
const CINEMAS = [
  {
    key: 'downtown', slug: 'grand-cinema-downtown', name: 'PopcornPulse Grand Cinema — Downtown',
    address: '1200 Marquee Avenue', city: 'Metropolis', phone: '+1 555 010 1200',
    auditoriums: [
      { name: 'Screen 1 · IMAX Laser', format: 'IMAX 70mm', layout: { rows: 12, seatsPerRow: 20, aisleAfter: [4, 16], premiumRows: 4, vipRows: 2 } },
      { name: 'Screen 2 · Dolby Cinema', format: 'Dolby Cinema', layout: { rows: 10, seatsPerRow: 16, aisleAfter: [4, 12], premiumRows: 3, vipRows: 2 } },
      { name: 'Screen 3 · 70mm Film Hall', format: '70mm Film', layout: { rows: 9, seatsPerRow: 14, aisleAfter: [7], premiumRows: 3, vipRows: 1 } },
      { name: 'Screen 4', format: 'Standard', layout: { rows: 8, seatsPerRow: 12, aisleAfter: [6], premiumRows: 2, vipRows: 1 } },
    ],
  },
  {
    key: 'uptown', slug: 'cinema-city-uptown', name: 'Cinema City Uptown',
    address: '88 Skyline Boulevard', city: 'Metropolis', phone: '+1 555 010 8800',
    auditoriums: [
      { name: 'ScreenX Dome', format: 'ScreenX', layout: { rows: 9, seatsPerRow: 14, aisleAfter: [7], premiumRows: 3, vipRows: 1 } },
      { name: '4DX Motion Theater', format: '4DX', layout: { rows: 8, seatsPerRow: 12, aisleAfter: [6], premiumRows: 2, vipRows: 0 } },
      { name: 'Laser Hall 2', format: '4K Laser', layout: { rows: 9, seatsPerRow: 14, aisleAfter: [4, 10], premiumRows: 3, vipRows: 1 } },
    ],
  },
  {
    key: 'metro', slug: 'metro-cineplex', name: 'Metro Cineplex',
    address: '45 Station Square', city: 'Metropolis', phone: '+1 555 010 4500',
    auditoriums: [
      { name: 'Auditorium 1 · Atmos', format: 'Dolby Atmos', layout: { rows: 10, seatsPerRow: 16, aisleAfter: [4, 12], premiumRows: 3, vipRows: 2 } },
      { name: 'Auditorium 2', format: 'Standard', layout: { rows: 8, seatsPerRow: 12, aisleAfter: [6], premiumRows: 2, vipRows: 0 } },
      { name: 'Auditorium 3', format: 'Standard', layout: { rows: 8, seatsPerRow: 12, aisleAfter: [6], premiumRows: 2, vipRows: 0 } },
    ],
  },
];

const AUDIENCE = [
  'Ava Thompson', 'Noah Patel', 'Mia Rodriguez', 'Liam Chen', 'Zoe Williams', 'Ethan Brooks', 'Isla Novak',
  'Lucas Romero', 'Hana Suzuki', 'Omar Haddad', 'Grace Kim', 'Leo Martins', 'Nina Petrova', 'Sam Okafor',
  'Ruby Walsh', 'Kai Andersen', 'Aria Gupta', 'Felix Wagner', 'Layla Hassan', 'Theo Laurent', 'Maya Cohen',
  'Diego Alvarez', 'Ivy Morgan', 'Arjun Mehta',
];

const emailFor = (name) => `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`;

async function main() {
  const pool = createPool(config.db.migrationUrl);
  const db = await pool.connect();
  const credentials = [];
  try {
    const hasData = (await db.query('SELECT (SELECT count(*) FROM movies) + (SELECT count(*) FROM users) AS n')).rows[0].n > 0;
    if (hasData && !reset) {
      console.log('Database already contains data. Use "npm run db:seed -- --reset" to wipe and re-seed (development only).');
      return;
    }
    if (reset) {
      if (config.isProd) throw new Error('Refusing to reset a production database.');
      console.log('Resetting all data ...');
      await db.query(`TRUNCATE audit_logs, watchlist_items, event_rsvps, events, review_votes, reviews, payments,
                      booking_concessions, booking_seats, bookings, concessions, showtimes, seats, auditoriums,
                      cinemas, movies, auth_tokens, sessions, users RESTART IDENTITY CASCADE`);
    }

    await db.query('BEGIN');

    // ---- Movies ------------------------------------------------------------
    const today = localDate(TZ);
    const movieIds = {};
    for (const m of catalog.movies) {
      const releaseDate = m.releaseDate || addDays(today, m.releaseInDays);
      const { rows } = await db.query(
        `INSERT INTO movies (slug, title, tagline, synopsis, poster_url, backdrop_url, trailer_youtube_id, runtime_minutes,
                             release_date, age_rating, director, cast_members, genres, status, is_featured, critic_score)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
        [m.slug, m.title, m.tagline, m.synopsis, m.posterUrl, m.backdropUrl, m.trailerYoutubeId, m.runtimeMinutes,
          releaseDate, m.ageRating, m.director, m.cast, m.genres, m.status, m.isFeatured, m.criticScore],
      );
      movieIds[m.key] = rows[0].id;
    }

    // ---- Cinemas, auditoriums, seats --------------------------------------
    const cinemaIds = {};
    for (const c of CINEMAS) {
      const { rows } = await db.query(
        `INSERT INTO cinemas (slug, name, address_line, city, timezone, phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [c.slug, c.name, c.address, c.city, TZ, c.phone],
      );
      cinemaIds[c.key] = rows[0].id;
      for (const a of c.auditoriums) {
        const aud = await db.query('INSERT INTO auditoriums (cinema_id, name, format) VALUES ($1,$2,$3) RETURNING id', [rows[0].id, a.name, a.format]);
        await insertSeats(db, aud.rows[0].id, generateSeats(a.layout));
      }
    }

    // ---- Concessions -------------------------------------------------------
    for (const c of catalog.concessions) {
      await db.query(
        `INSERT INTO concessions (name, description, category, price_cents, calories, dietary, badge, image_url, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [c.name, c.description, c.category, c.priceCents, c.calories, c.dietary, c.badge, c.imageUrl, c.sortOrder],
      );
    }

    // ---- Users -------------------------------------------------------------
    const makeAccount = async (email, fullName, role, envVar) => {
      const password = process.env[envVar] || crypto.randomBytes(12).toString('base64url');
      const { rows } = await db.query(
        `INSERT INTO users (email, full_name, password_hash, role, email_verified_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`,
        [email, fullName, await hashPassword(password), role],
      );
      credentials.push({ role, email, password: process.env[envVar] ? `(from ${envVar})` : password });
      return rows[0].id;
    };
    await makeAccount(process.env.SEED_ADMIN_EMAIL || 'admin@popcornpulse.local', 'Platform Admin', 'admin', 'SEED_ADMIN_PASSWORD');
    await makeAccount('staff@popcornpulse.local', 'Front-of-House Staff', 'staff', 'SEED_STAFF_PASSWORD');
    await makeAccount('demo@popcornpulse.local', 'Demo Customer', 'customer', 'SEED_DEMO_PASSWORD');

    // Community members: password login disabled (NULL hash), used only for sample activity.
    const reviewerNames = [...new Set(catalog.reviews.map((r) => r.userName))];
    const userIds = {};
    for (const name of [...reviewerNames, ...AUDIENCE]) {
      const created = new Date(Date.now() - between(20, 400) * 86400_000);
      const { rows } = await db.query(
        `INSERT INTO users (email, full_name, password_hash, email_verified_at, created_at) VALUES ($1,$2,NULL,$3,$3) RETURNING id`,
        [emailFor(name), name, created],
      );
      userIds[name] = rows[0].id;
    }
    const audienceIds = Object.values(userIds);

    // ---- Showtimes: two weeks of history + one week ahead -------------------
    const showtimeCount = await scheduleShowtimes(db, { startOffsetDays: -14, days: 21 });

    // ---- Bookings, seats, payments -----------------------------------------
    const showtimes = (
      await db.query(
        `SELECT st.id, st.starts_at, st.ends_at, st.price_standard_cents, st.price_premium_cents, st.price_vip_cents, st.auditorium_id,
                extract(hour FROM st.starts_at AT TIME ZONE $1)::int AS local_hour
           FROM showtimes st ORDER BY st.starts_at`,
        [TZ],
      )
    ).rows;
    const seatsByAud = {};
    for (const s of (await db.query('SELECT id, auditorium_id, row_label, seat_number, seat_type FROM seats ORDER BY row_label, seat_number')).rows) {
      (seatsByAud[s.auditorium_id] ||= []).push(s);
    }

    const B = { id: [], ref: [], user: [], st: [], status: [], name: [], email: [], tickets: [], fees: [], total: [], refunded: [], created: [], confirmed: [], cancelled: [], checkedIn: [], reason: [] };
    const S = { booking: [], st: [], seat: [], type: [], price: [], active: [] };
    const P = { booking: [], ref: [], kind: [], amount: [], created: [] };
    const refs = new Set();
    const now = Date.now();
    const fee = config.booking.feeCentsPerTicket;

    for (const st of showtimes) {
      const seats = seatsByAud[st.auditorium_id];
      const startMs = new Date(st.starts_at).getTime();
      const isPast = startMs < now;
      const daysAhead = (startMs - now) / 86400_000;
      const evening = st.local_hour >= 18;
      let fill = (evening ? 0.35 : 0.15) + rand() * 0.3;
      if (!isPast) fill *= Math.max(0.15, 1 - daysAhead / 8); // future shows fill up as they approach
      const target = Math.floor(seats.length * fill);

      const byRow = {};
      for (const s of seats) (byRow[s.row_label] ||= []).push(s);
      const rows = Object.values(byRow);
      const taken = new Set();
      let sold = 0;
      let guard = 0;
      while (sold < target && guard++ < 400) {
        const row = pick(rows);
        const size = between(1, 4);
        const start = between(0, Math.max(0, row.length - size));
        const group = row.slice(start, start + size).filter((s) => !taken.has(s.id));
        if (group.length !== size) continue;
        group.forEach((s) => taken.add(s.id));
        sold += size;

        let ref;
        do ref = bookingReference(); while (refs.has(ref));
        refs.add(ref);
        const bookingId = crypto.randomUUID();
        const customerName = pick(AUDIENCE);
        const userId = userIds[customerName];
        const leadDays = rand() * 6;
        let confirmedMs = startMs - leadDays * 86400_000 - between(1, 600) * 60_000;
        // Advance sales for future showtimes are spread over the past week, not stamped "now".
        if (confirmedMs > now - 60_000) confirmedMs = now - 60_000 - rand() * 6 * 86400_000;
        const confirmedAt = new Date(confirmedMs);
        const priceOf = (t) => (t === 'vip' ? st.price_vip_cents : t === 'premium' ? st.price_premium_cents : st.price_standard_cents);
        const tickets = group.reduce((sum, s) => sum + priceOf(s.seat_type), 0);
        const fees = fee * size;
        const total = tickets + fees;
        const cancelledBooking = rand() < 0.05 && startMs - confirmedAt.getTime() > 4 * 3600_000;
        const cancelledAt = cancelledBooking ? new Date(Math.min(now - 30_000, confirmedAt.getTime() + rand() * (startMs - confirmedAt.getTime() - 3 * 3600_000))) : null;

        B.id.push(bookingId); B.ref.push(ref); B.user.push(userId); B.st.push(st.id);
        B.status.push(cancelledBooking ? 'cancelled' : 'confirmed');
        B.name.push(customerName); B.email.push(emailFor(customerName));
        B.tickets.push(tickets); B.fees.push(fees); B.total.push(total);
        B.refunded.push(cancelledBooking ? tickets : 0);
        B.created.push(new Date(confirmedAt.getTime() - between(2, 9) * 60_000));
        B.confirmed.push(confirmedAt);
        B.cancelled.push(cancelledAt);
        B.reason.push(cancelledBooking ? 'Cancelled by customer' : null);
        B.checkedIn.push(!cancelledBooking && isPast && rand() < 0.9 ? new Date(startMs - between(5, 40) * 60_000) : null);
        for (const s of group) {
          S.booking.push(bookingId); S.st.push(st.id); S.seat.push(s.id); S.type.push(s.seat_type);
          S.price.push(priceOf(s.seat_type)); S.active.push(!cancelledBooking);
        }
        P.booking.push(bookingId); P.ref.push(`test_ch_seed_${ref}`); P.kind.push('charge'); P.amount.push(total); P.created.push(confirmedAt);
        if (cancelledBooking) {
          P.booking.push(bookingId); P.ref.push(`test_re_seed_${ref}`); P.kind.push('refund'); P.amount.push(tickets); P.created.push(cancelledAt);
        }
      }
    }

    const CHUNK = 3000;
    for (let i = 0; i < B.id.length; i += CHUNK) {
      const sl = (a) => a.slice(i, i + CHUNK);
      await db.query(
        `INSERT INTO bookings (id, reference, user_id, showtime_id, status, contact_name, contact_email, tickets_cents, fees_cents,
                               total_cents, refunded_cents, currency, created_at, confirmed_at, cancelled_at, checked_in_at, cancellation_reason)
         SELECT x.id, x.ref, x.uid, x.st, x.status, x.name, x.email, x.tickets, x.fees, x.total, x.refunded, $1, x.created, x.confirmed,
                x.cancelled, x.checked_in, x.reason
           FROM unnest($2::uuid[], $3::text[], $4::uuid[], $5::uuid[], $6::text[], $7::text[], $8::text[], $9::int[], $10::int[], $11::int[],
                       $12::int[], $13::timestamptz[], $14::timestamptz[], $15::timestamptz[], $16::timestamptz[], $17::text[])
             AS x(id, ref, uid, st, status, name, email, tickets, fees, total, refunded, created, confirmed, cancelled, checked_in, reason)`,
        [config.booking.currency, sl(B.id), sl(B.ref), sl(B.user), sl(B.st), sl(B.status), sl(B.name), sl(B.email), sl(B.tickets), sl(B.fees),
          sl(B.total), sl(B.refunded), sl(B.created), sl(B.confirmed), sl(B.cancelled), sl(B.checkedIn), sl(B.reason)],
      );
    }
    for (let i = 0; i < S.booking.length; i += CHUNK) {
      const sl = (a) => a.slice(i, i + CHUNK);
      await db.query(
        `INSERT INTO booking_seats (booking_id, showtime_id, seat_id, seat_type, price_cents, is_active)
         SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::text[], $5::int[], $6::boolean[])`,
        [sl(S.booking), sl(S.st), sl(S.seat), sl(S.type), sl(S.price), sl(S.active)],
      );
    }
    for (let i = 0; i < P.booking.length; i += CHUNK) {
      const sl = (a) => a.slice(i, i + CHUNK);
      await db.query(
        `INSERT INTO payments (booking_id, provider, provider_ref, kind, amount_cents, currency, status, created_at)
         SELECT x.b, 'test', x.r, x.k, x.a, $1, 'succeeded', x.c
           FROM unnest($2::uuid[], $3::text[], $4::text[], $5::int[], $6::timestamptz[]) AS x(b, r, k, a, c)`,
        [config.booking.currency, sl(P.booking), sl(P.ref), sl(P.kind), sl(P.amount), sl(P.created)],
      );
    }

    // ---- Reviews -----------------------------------------------------------
    for (const r of catalog.reviews) {
      const created = new Date(now - between(1, 20) * 86400_000);
      const { rows } = await db.query(
        `INSERT INTO reviews (movie_id, user_id, rating_story, rating_visuals, rating_sound, rating_entertainment, headline, body,
                              contains_spoilers, tags, verified_viewer, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,$11,$11) RETURNING id`,
        [movieIds[r.movieKey], userIds[r.userName], r.ratings.story, r.ratings.visuals, r.ratings.sound, r.ratings.entertainment,
          r.headline, r.body, r.containsSpoilers, r.tags, created],
      );
      const voters = audienceIds.filter((id) => id !== userIds[r.userName]).sort(() => rand() - 0.5).slice(0, Math.min(r.helpfulCount, 20));
      for (const v of voters) await db.query('INSERT INTO review_votes (review_id, user_id) VALUES ($1, $2)', [rows[0].id, v]);
    }

    // ---- Watchlists (feeds "trending") ---------------------------------------
    const nowShowing = catalog.movies.filter((m) => m.status === 'now_showing' || m.status === 'coming_soon');
    for (const uid of audienceIds) {
      for (const m of nowShowing.sort(() => rand() - 0.5).slice(0, between(0, 4))) {
        await db.query(
          `INSERT INTO watchlist_items (user_id, movie_id, created_at) VALUES ($1, $2, now() - make_interval(days => $3)) ON CONFLICT DO NOTHING`,
          [uid, movieIds[m.key], between(0, 20)],
        );
      }
    }

    // ---- Community events ----------------------------------------------------
    for (const e of catalog.events) {
      const { rows } = await db.query(
        `INSERT INTO events (slug, title, description, movie_id, cinema_id, venue, host, starts_at, capacity, badge, banner_url)
         VALUES ($1,$2,$3,$4,$5,$6,$7, ($8::date + $9::time) AT TIME ZONE $10, $11, $12, $13) RETURNING id, capacity`,
        [e.slug, e.title, e.description, e.movieKey ? movieIds[e.movieKey] : null, cinemaIds[e.cinemaKey], e.venue, e.host,
          addDays(today, e.startsInDays), e.localTime, TZ, e.capacity, e.badge, e.bannerUrl],
      );
      let count = 0;
      for (const uid of audienceIds.slice().sort(() => rand() - 0.5).slice(0, between(6, 20))) {
        const party = between(1, 4);
        if (count + party > rows[0].capacity) break;
        await db.query('INSERT INTO event_rsvps (event_id, user_id, party_size) VALUES ($1,$2,$3)', [rows[0].id, uid, party]);
        count += party;
      }
      await db.query('UPDATE events SET rsvp_count = $2 WHERE id = $1', [rows[0].id, count]);
    }

    await db.query(`INSERT INTO audit_logs (action, metadata) VALUES ('cli.seeded', $1)`, [{ showtimes: showtimeCount, bookings: B.id.length }]);
    await db.query('COMMIT');

    console.log(`Seeded ${catalog.movies.length} movies, ${CINEMAS.length} cinemas, ${showtimeCount} showtimes, ${B.id.length} bookings, ${catalog.reviews.length} reviews, ${catalog.events.length} events.`);
    console.log('\nSign-in accounts (passwords are shown only now — store them somewhere safe):');
    for (const c of credentials) console.log(`  ${c.role.padEnd(8)} ${c.email.padEnd(30)} ${c.password}`);
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    console.error('Seeding failed:', err.message);
    process.exitCode = 1;
  } finally {
    db.release();
    await pool.end();
  }
}

await main();
