# Security model

This document describes how PopcornPulse protects accounts, payments-adjacent data and the integrity of bookings, and what an operator must do to keep it that way.

## Reporting a vulnerability

Please report suspected vulnerabilities privately to the repository owner (GitHub → *Security* → *Report a vulnerability*) rather than in a public issue.

## Authentication

| Control | Implementation |
|---|---|
| Password storage | scrypt (N=2¹⁵, r=8, p=3, 16-byte salt, 64-byte key), self-describing format `scrypt$N$r$p$salt$hash`. Hashes are transparently upgraded on login if parameters are raised. |
| Password policy | 10–128 characters, not on a common-password blocklist, at least 4 distinct characters. Live strength meter in the UI. |
| Login throttling | 5 consecutive failures lock the account for 15 minutes (configurable), plus a per-IP+email rate limit (10 / 15 min). The response is identical whether the email exists, the password is wrong or the account is locked. |
| Timing safety | Unknown emails are checked against a dummy hash so response time does not reveal which accounts exist; token comparisons use `crypto.timingSafeEqual`. |
| Enumeration resistance | Registration, resend-verification and forgot-password always return the same generic response. |
| Email verification | Required before sign-in. Tokens are 256-bit random, stored only as SHA-256 hashes, single-use, expire after 48 hours, and are consumed by a POST from the page (so link-scanners that merely GET the URL cannot use them). |
| Password reset | Single-use hashed token valid for 1 hour; a successful reset revokes **every** session for the account. |

## Sessions

* Opaque 256-bit random tokens in an `HttpOnly`, `SameSite=Lax` cookie. In production the cookie is `Secure` and uses the `__Host-` prefix (no `Domain`, path `/`, HTTPS only).
* Only the SHA-256 hash of the token is stored, so a database leak does not yield usable sessions.
* Idle timeout (24 h) and absolute lifetime (14 days); both are enforced server-side.
* Users can see their active sessions (device, IP, last seen) and revoke any or all others. Password changes, deactivation and role changes revoke sessions immediately.

## Cross-site request forgery

Defence in depth:

1. **Double-submit token**: a random token is set in a readable `SameSite=Strict` cookie (`__Host-pp_csrf` in production) and must be echoed in the `X-CSRF-Token` header on every `POST/PUT/PATCH/DELETE`. Comparison is constant-time.
2. **Origin check**: when a request carries an `Origin` header it must match `APP_ORIGIN`/`ALLOWED_ORIGINS`.
3. **Fetch metadata**: requests without an `Origin` but marked `Sec-Fetch-Site: cross-site` are rejected.
4. Session cookie is `SameSite=Lax`.

## Authorisation

Role-based: `customer` < `staff` < `admin`, enforced per route on the server (`requireRole`). Every resource lookup for customers is scoped to the owner (`WHERE user_id = $current`), so guessing another booking's UUID returns 404. Admins cannot demote or deactivate themselves, and the last admin cannot delete their account.

## Input handling

* Every request body, query string and route parameter is parsed by a **zod** schema (`req.valid`); unknown or malformed input is rejected with `422` and field-level messages. Control characters are stripped from free text.
* All SQL uses **parameterised queries** (`$1, $2…`); dynamic `UPDATE` column lists are built only from server-side whitelists. `LIKE` patterns are escaped.
* JSON bodies are capped at 32 kB; duplicate query parameters (`?a=1&a=2`) are rejected.
* Database `CHECK` constraints mirror the validation rules, so even a bug in a route cannot persist out-of-range data (see [DATABASE.md](DATABASE.md)).
* React escapes all rendered text; no `dangerouslySetInnerHTML` is used. Outgoing email HTML escapes every interpolated value.
* CSV exports neutralise spreadsheet formula injection.

## HTTP hardening

Set by `helmet` and custom middleware:

* **Content-Security-Policy**: `default-src 'self'; script-src 'self'; style-src 'self'; frame-src https://www.youtube-nocookie.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` (+ `upgrade-insecure-requests` in production). No inline scripts, no `eval`. Fonts are self-hosted, so no third-party font CDN is contacted.
* `Strict-Transport-Security` (2 years) when served over HTTPS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, restrictive `Permissions-Policy`.
* `Cache-Control: no-store` on all API responses; `X-Powered-By` removed.
* Rate limits: global API (600 / 5 min / IP), login, registration, email-sending actions and writes each have their own budgets. Rate-limited responses return `429` with standard `RateLimit` headers.
* Errors never include stack traces, SQL or internal messages; every response carries a request id for correlating with server logs.

## Bookings, tickets and payments

* **Prices are computed only on the server** from the showtime and seat type; the client sends seat ids, never amounts. Totals are enforced again by a database constraint.
* **Double booking is impossible**: a partial unique index on `(showtime_id, seat_id) WHERE is_active` means two concurrent requests for the same seat cannot both succeed, even if application checks race.
* Holds expire after 10 minutes and are swept by a background job; expired holds can never be paid.
* Checkout is idempotent: retrying a payment for an already-confirmed booking cannot charge twice.
* **QR ticket codes** are `PP1.<reference>.<HMAC-SHA256 signature>` keyed by `TICKET_SIGNING_SECRET`. Door staff can only admit a genuine, confirmed, not-yet-admitted ticket for a showtime that is open; forged codes are rejected and logged.
* The bundled payment provider is a **test provider only** (tokens such as `tok_visa`). No card number, CVC or expiry ever reaches the server. Integrate a PCI-DSS compliant provider (hosted fields / Payment Intents) before taking real payments.

## Scheduled maintenance endpoint

Serverless deployments cannot run in-process timers, so `GET /api/v1/internal/cron` runs the maintenance jobs (releasing expired seat holds, scheduling showtimes ahead). It exists only when `CRON_SECRET` is set, requires `Authorization: Bearer <CRON_SECRET>` (compared in constant time) and answers 404 to anything else, so it is indistinguishable from an unknown route. Jobs take PostgreSQL advisory locks, so overlapping calls are harmless.

## Audit trail

Security-relevant events (sign-in success and failure, lockouts, password changes, session revocation, account deletion, bookings, refunds, check-ins, forged tickets and every admin change) are written to `audit_logs` with actor, IP, user agent and metadata. The application's database role **cannot update or delete** audit rows.

## Privacy

* Users can download all their data as JSON and delete their account (past bookings are kept for financial records but their name, email and phone are anonymised; deletion is refused while upcoming bookings exist).
* Logs redact cookies, authorization headers, passwords and tokens.
* Avatars are generated locally from initials (no third-party avatar service); trailers use YouTube's privacy-enhanced domain and load only when the user presses play.

## Operator checklist

- [ ] Serve only over HTTPS; set `APP_ORIGIN` to the `https://` URL (the server refuses to start in production otherwise).
- [ ] Generate a unique `TICKET_SIGNING_SECRET` (≥ 32 random characters) and keep it out of version control.
- [ ] Use two database roles: the owner for migrations, the least-privilege app role for `DATABASE_URL` (see [DATABASE.md](DATABASE.md)).
- [ ] Use `DATABASE_SSL=verify-full` whenever the database is reached over a network.
- [ ] Set `TRUST_PROXY` to match your proxy topology so rate limits and audit logs see real client IPs.
- [ ] Configure `SMTP_URL` so verification and reset emails are delivered.
- [ ] Keep dependencies patched (`npm audit` runs in CI) and take regular, encrypted, tested database backups.
