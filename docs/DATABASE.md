# Database

PopcornPulse stores everything in **PostgreSQL 18** and talks to it with the `pg` driver using parameterised SQL. There is no ORM and no backend-as-a-service: the schema, its constraints and its permissions are all versioned in this repository.

## Roles and least privilege

The application never connects as a superuser or as the owner of its tables.

| Role | Used by | Privileges |
|---|---|---|
| `popcornpulse_owner` | `MIGRATION_DATABASE_URL`: migrations, seeding, `create-admin` | Owns the database and every table. Not a superuser. |
| `popcornpulse_app` | `DATABASE_URL`: the running API | `CONNECT`; `USAGE` on schema `public` (no `CREATE`); `SELECT/INSERT/UPDATE/DELETE` on tables; **no** `UPDATE/DELETE/TRUNCATE` on `audit_logs`; **no** writes to `schema_migrations`. |

`PUBLIC` has no privileges on the database or the schema. The grants are re-applied after every migration run (`server/src/db/migrate.js`), so new tables are covered automatically. The test suite checks that the app role can't run DDL or erase the audit trail.

### Creating the roles on your own PostgreSQL

```sql
-- as a superuser
CREATE ROLE popcornpulse_owner LOGIN PASSWORD '<strong-random>' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE popcornpulse_app   LOGIN PASSWORD '<strong-random>' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE popcornpulse OWNER popcornpulse_owner;
REVOKE ALL ON DATABASE popcornpulse FROM PUBLIC;
GRANT CONNECT ON DATABASE popcornpulse TO popcornpulse_app;
```

Then set `DB_APP_ROLE=popcornpulse_app` and run `npm run db:migrate`. `npm run dev:db` and the Docker stack do all of this for you.

Use `DATABASE_SSL=verify-full` (with `DATABASE_SSL_CA_FILE` if needed) whenever the database is reached over a network. On the Docker stack the database sits on an internal network and isn't published to the host. Every connection sets `statement_timeout` and `idle_in_transaction_session_timeout`, so runaway queries can't hold locks indefinitely.

## Migrations

* Files live in `server/src/db/migrations/NNN_name.sql` and are applied in order, each in its own transaction.
* `schema_migrations` records each file's name and SHA-256 checksum. Editing an already-applied migration is detected and refused; add a new migration instead.
* A PostgreSQL advisory lock serialises concurrent runners (e.g. several containers starting at once).
* The Docker image runs migrations on start-up, before the API begins listening.

## Schema overview

| Table | Purpose |
|---|---|
| `users` | Accounts, role, scrypt hash, email verification, lockout counters |
| `sessions` | SHA-256 hashes of session tokens, idle/absolute expiry, revocation |
| `auth_tokens` | Hashed single-use email-verification and password-reset tokens |
| `movies` | Catalog, with a generated weighted `search_vector` for full-text search |
| `cinemas`, `auditoriums`, `seats` | Venues (IANA time zone), screens (format) and seat grid (type, row/col position, in/out of service) |
| `showtimes` | Movie × auditorium × time range with per-seat-type prices |
| `concessions` | Snack menu |
| `bookings` | Hold → confirmed / expired / cancelled lifecycle, amounts in integer cents, check-in |
| `booking_seats` | Seats claimed by a booking, with the price snapshot at booking time |
| `booking_concessions` | Snack line items with the price snapshot |
| `payments` | Charge and refund ledger (provider reference, status, failure reason) |
| `reviews`, `review_votes` | Four-axis ratings with a generated `pulse_score`; one helpful vote per user per review |
| `events`, `event_rsvps` | Community events with capacity and party sizes |
| `watchlist_items` | Saved movies |
| `audit_logs` | Append-only security and admin event log |

## Integrity enforced by the database

These rules hold no matter what the application does:

* **No double booking.** A partial unique index, `booking_seats_active_claim_key ON (showtime_id, seat_id) WHERE is_active`, guarantees a seat has at most one active claim per showtime. Concurrent holds for the same seat can't both commit.
* **No overlapping showtimes.** `showtimes_no_overlap` is a GiST exclusion constraint (`btree_gist`) on `(auditorium_id, tstzrange(starts_at, ends_at))` for scheduled showtimes.
* **Seats belong to the right auditorium.** A trigger rejects a `booking_seats` row whose seat isn't in the showtime's auditorium.
* **Money adds up.** `bookings.total_cents = tickets_cents + concessions_cents + fees_cents`, and refunds can never exceed the total. All money is in integer cents; there's no floating point.
* **Lifecycle consistency.** A confirmed booking must have `confirmed_at` and contact details; a cancelled booking must have `cancelled_at`.
* **Event capacity.** `rsvp_count` can never exceed `capacity`.
* **Derived values can't drift.**
  - `pulse_score = round((story·0.30 + visuals·0.25 + sound·0.20 + entertainment·0.25) × 20)` is a generated column.
  - `helpful_count` is maintained by a trigger on `review_votes`.
  - `updated_at` is maintained by triggers.
* **Every field is bounded.** `CHECK` constraints mirror API validation: string lengths, slug and phone formats, `https://` image URLs, YouTube id format, enum values and numeric ranges.

## Concurrency model

* **Placing a hold** locks the showtime row (`FOR NO KEY UPDATE`), expires stale holds for that showtime, then inserts the claims. The unique index is the final guarantee.
* **Checkout** locks the booking row, so a double-submitted payment is detected and doesn't charge twice.
* **Background jobs** (hold sweeper every 30 s, auto-scheduler every 6 h) take `pg_try_advisory_xact_lock`, so only one API instance runs each job at a time.

## Time zones

All instants are `timestamptz`. Each cinema has an IANA time zone. "Showtimes on date D at cinema C" is computed as `(starts_at AT TIME ZONE c.timezone)::date = D`, and the scheduler builds start times with `(date + local_time) AT TIME ZONE tz`, so daylight-saving transitions are handled correctly.

## Backups and operations

* Take regular encrypted backups (`pg_dump -Fc` or continuous archiving / PITR) and test restores.
* The data in `server/.data/` is local development data only and is git-ignored.
* `npm run db:seed -- --reset` **deletes all data**. Never point it at production.
