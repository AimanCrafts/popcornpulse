<div align="center">

<img src="client/public/favicon.svg" width="64" height="64" alt="PopcornPulse logo" />

# PopcornPulse

**Cinema discovery and seat reservation platform**

Browse what's showing, pick your exact seats on a live auditorium map, pre-order snacks, pay, and walk in with a QR ticket. Cinema staff run the whole operation from a built-in back office.

**[Live site: popcornpulse.vercel.app](https://popcornpulse.vercel.app)**

[![CI](https://github.com/AimanCrafts/popcornpulse/actions/workflows/ci.yml/badge.svg)](https://github.com/AimanCrafts/popcornpulse/actions/workflows/ci.yml)
![React 19](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![Express 5](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-336791?logo=postgresql&logoColor=white)
![Node 22+](https://img.shields.io/badge/Node.js-22%2B-5fa04e?logo=nodedotjs&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAimanCrafts%2Fpopcornpulse&project-name=popcornpulse&repository-name=popcornpulse&env=TICKET_SIGNING_SECRET%2CCRON_SECRET%2CSEED_ADMIN_EMAIL%2CSEED_ADMIN_PASSWORD&envDescription=Two%20random%20secrets%20of%20at%20least%2032%20characters%2C%20plus%20the%20email%20and%20password%20for%20your%20administrator%20account.&envLink=https%3A%2F%2Fgithub.com%2FAimanCrafts%2Fpopcornpulse%23deploy-to-vercel&products=%5B%7B%22type%22%3A%22integration%22%2C%22protocol%22%3A%22storage%22%2C%22productSlug%22%3A%22neon%22%2C%22integrationSlug%22%3A%22neon%22%7D%5D)

</div>

![PopcornPulse home page](docs/screenshots/home.png)

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Scripts](#scripts)
- [Deployment](#deployment)
- [API overview](#api-overview)
- [Security](#security)
- [License](#license)

## Features

### For moviegoers

- **Discover films.** Now showing and coming soon, with search by title, director or cast and filters for genre and premium format (IMAX, Dolby Cinema, 4DX, ScreenX and more).
- **Movie pages.** Trailers, synopsis, credits, critic and audience scores, and every upcoming showtime grouped by cinema.
- **Seat selection.** An interactive map of the actual auditorium with standard, premium, VIP recliner and wheelchair spaces, live availability and per-tier pricing.
- **Fair seat holds.** Chosen seats are held for a few minutes during checkout. A database constraint makes double-booking impossible, even under concurrent requests.
- **Snack bar.** Browse the menu, build a snack tray in advance and add it to your order at checkout.
- **Checkout and tickets.** Contact details, payment, and a boarding-pass style e-ticket with a signed QR code, printable and addable to your calendar (`.ics`).
- **Self-service cancellation.** Cancel up to 2 hours before showtime from your account.
- **Pulse reviews.** Rate story, visuals, sound and fun. Reviewers who attended a screening get a *Verified viewer* badge. Spoilers are hidden until revealed.
- **Watch parties.** RSVP to themed screenings and community events with a party size.
- **Account.** Bookings, watchlist, reviews, RSVPs, active sessions, password change, data export and account deletion.
- **Comfort.** A "dim the lights" mode, full keyboard support, screen-reader labels, reduced-motion and high-contrast support, and a responsive layout from phones to wide screens.

### For cinema staff and admins (`/admin`)

- **Dashboard.** Revenue, tickets sold, occupancy, top films, genre and format mix, plus upcoming screenings.
- **Check-in.** Scan or type a ticket code to admit guests; duplicate scans are rejected.
- **Operations.** Manage bookings (with refunds and cancellation reasons), showtimes (with overlap protection and one-click weekly scheduling), films, cinemas, auditorium seat layouts, the snack menu, events and review moderation.
- **People and audit.** Role management (customer, staff, admin), account locks, and an append-only audit log of every privileged action.

## Screenshots

| Seat selection | Snack bar |
|---|---|
| ![Seat selection](docs/screenshots/seat-selection.png) | ![Snack bar](docs/screenshots/snack-bar.png) |
| **Movies** | **Pulse reviews** |
| ![Movies](docs/screenshots/movies.png) | ![Reviews](docs/screenshots/reviews.png) |
| **Back office** | **Mobile** |
| ![Admin dashboard](docs/screenshots/admin-dashboard.png) | <img src="docs/screenshots/mobile.png" width="260" alt="Mobile home page" /> |

## Tech stack

| Layer | Technology |
|---|---|
| Web client | React 19, React Router 7, TanStack Query 5, Vite 7, hand-written CSS (no UI framework), self-hosted Poppins font |
| API | Node.js 22+, Express 5, Zod 4 validation, Pino structured logging, Helmet, express-rate-limit, Nodemailer |
| Database | PostgreSQL 18 with raw parameterised SQL (`pg`), versioned SQL migrations, exclusion constraints and partial unique indexes |
| Auth | Opaque server-side sessions in `HttpOnly` cookies, scrypt password hashing, CSRF protection, role-based access control |
| Testing | Node's built-in test runner and Supertest against a real PostgreSQL instance |
| Delivery | GitHub Actions CI, Vercel (serverless) or Docker Compose (self-hosted, with Caddy for HTTPS) |

## Project structure

```text
popcornpulse/
├── client/                  React single-page app (npm workspace)
│   ├── public/              Static assets
│   └── src/
│       ├── components/      Reusable UI: layout, movies, booking, reviews, admin charts…
│       ├── context/         Auth and UI providers (session, toasts, snack tray, dim mode)
│       ├── lib/             API client, formatting and hooks
│       ├── pages/           Route screens, including account/, admin/ and auth/
│       └── styles/          Design tokens, components, pages and the admin console
├── server/                  REST API (npm workspace)
│   ├── src/
│   │   ├── db/              Connection pool, migration runner, SQL migrations
│   │   ├── jobs/            Maintenance jobs (expired holds, auto-scheduling)
│   │   ├── lib/             Crypto, validation, mailer, audit log, calendar files
│   │   ├── middleware/      Security headers, CSRF, sessions, error handling
│   │   ├── modules/         Route modules: auth, catalog, bookings, community, account, admin
│   │   ├── services/        Seat layouts and showtime scheduling
│   │   ├── app.js           Express application
│   │   └── index.js         HTTP server entry point
│   ├── scripts/             Migrate, seed, create admin, local database
│   ├── seed/                Catalogue data
│   └── test/                Integration tests
├── api/                     Vercel serverless entry (wraps the Express app)
├── docker/                  PostgreSQL init script and Caddy config
├── docs/                    Security and database notes, screenshots
├── scripts/                 Build helpers
├── Dockerfile · docker-compose.yml · vercel.json
└── package.json             Workspace root
```

## Getting started

**Requirements:** Node.js 22 or newer. You do not need to install PostgreSQL for development: the project runs an embedded PostgreSQL 18 server.

```bash
git clone https://github.com/AimanCrafts/popcornpulse.git
cd popcornpulse
npm run setup        # install dependencies and create server/.env with random secrets

npm run dev:db       # terminal 1: start the local PostgreSQL server
npm run db:migrate   # terminal 2: create the schema
npm run db:seed      #             load films, cinemas, showtimes and sample activity
npm run dev          #             start the API (port 5000) and web app (port 5173)
```

Open <http://localhost:5173>.

`db:seed` prints the passwords for the `admin@`, `staff@` and `demo@popcornpulse.local` accounts **once**. To choose them yourself, set `SEED_ADMIN_PASSWORD`, `SEED_STAFF_PASSWORD` and `SEED_DEMO_PASSWORD` before seeding. To start over, run `npm run db:seed -- --reset` (development only).

Emails (verification, password reset, tickets) are written to the API log unless `SMTP_URL` is set.

## Scripts

Run from the repository root.

| Command | Purpose |
|---|---|
| `npm run setup` | Install all workspaces and create `server/.env` |
| `npm run dev` | API and web app with live reload |
| `npm run dev:db` | Embedded PostgreSQL for local development |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Seed an empty database |
| `npm run db:create-admin -- you@example.com "Your Name"` | Create or promote an administrator |
| `npm run build` | Production build of the web app (`client/dist`) |
| `npm run lint` | ESLint across client and server |
| `npm test` | API integration tests |
| `npm start` | Start the API in production mode |

## Deployment

### Deploy to Vercel

The repository is ready for Vercel. The web app is served from Vercel's CDN and the Express API runs as a single serverless function (`api/index.js`). Production builds apply database migrations and seed an empty database automatically, and a daily Vercel Cron job runs the maintenance tasks.

**One click:** the **Deploy with Vercel** button above creates the project, provisions a Neon PostgreSQL database and asks for the four values below.

**From this repository:**

1. Import the repository at [vercel.com/new](https://vercel.com/new). Settings come from `vercel.json`, so leave the framework preset as *Other*.
2. Open the project's **Storage** tab, add **Neon** (serverless PostgreSQL) and connect it to all environments. This sets `DATABASE_URL` and `DATABASE_URL_UNPOOLED`.
3. Add these environment variables under **Settings → Environment Variables**:

   | Variable | Value |
   |---|---|
   | `TICKET_SIGNING_SECRET` | At least 32 random characters, e.g. `openssl rand -hex 32` |
   | `CRON_SECRET` | At least 32 random characters (a different value) |
   | `SEED_ADMIN_EMAIL` | Email address for your administrator account |
   | `SEED_ADMIN_PASSWORD` | A strong password for that account (12+ characters) |

4. Redeploy, then sign in with your administrator account and open `/admin`.

On Vercel the API fills in sensible defaults: production mode, HTTPS origin from the project's production domain, verified TLS to the database, a small connection pool for serverless, and migrations over Neon's direct connection. Optional overrides:

| Variable | Purpose |
|---|---|
| `APP_ORIGIN` | Your custom domain, e.g. `https://tickets.example.com` |
| `SMTP_URL`, `MAIL_FROM` | An SMTP provider for real email delivery (otherwise emails go to the function log) |
| `AUTO_SCHEDULE_DAYS` | How many days of showtimes to keep scheduled ahead (default `7`) |
| `CURRENCY`, `BOOKING_FEE_CENTS`, `BOOKING_HOLD_MINUTES` | Commercial settings, see `server/.env.example` |

For stricter least-privilege access, create a separate DML-only role, set it as `DATABASE_URL`, put the owner connection in `MIGRATION_DATABASE_URL` and the role name in `DB_APP_ROLE`. See [docs/DATABASE.md](docs/DATABASE.md).

### Docker Compose (self-hosted)

`docker-compose.yml` runs PostgreSQL 18 on a private network, the app as a read-only, non-root container, and Caddy with automatic HTTPS.

```bash
cp .env.example .env          # set your domain and generate the secrets listed inside
docker compose up -d --build
docker compose exec app node scripts/create-admin.js you@example.com "Your Name"
```

## API overview

Base path: `/api/v1`

| Area | Endpoints |
|---|---|
| Health | `GET /health` |
| Auth | `GET /auth/csrf`, `GET /auth/me`, `POST /auth/register`, `/login`, `/logout`, `/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password` |
| Catalog | `GET /movies`, `/movies/facets`, `/movies/:slug`, `/showtimes`, `/showtimes/dates`, `/showtimes/:id`, `/showtimes/:id/seats`, `/cinemas`, `/concessions`, `/meta` |
| Bookings | `POST /bookings` (hold seats), `GET /bookings/:id`, `PUT /bookings/:id/concessions`, `POST /bookings/:id/checkout`, `DELETE /bookings/:id/hold`, `POST /bookings/:id/cancel`, `GET /bookings/:id/calendar.ics` |
| Community | `GET/POST /reviews`, `PATCH/DELETE /reviews/:id`, `POST/DELETE /reviews/:id/helpful`, `GET /reviews/tags`, `GET /events`, `/events/:slug`, `POST/DELETE /events/:id/rsvp` |
| Account | `/account/profile`, `/password`, `/sessions`, `/bookings`, `/watchlist`, `/reviews`, `/rsvps`, `/export`, `DELETE /account` |
| Admin | `/admin/dashboard`, `/checkin`, `/bookings`, `/showtimes`, `/movies`, `/cinemas`, `/auditoriums`, `/seats`, `/concessions`, `/events`, `/reviews`, `/users`, `/audit-logs` |

Successful responses have the shape `{ data, meta? }`, and errors `{ error: { code, message, details?, requestId } }`. State-changing requests require the `X-CSRF-Token` header.

## Security

Highlights:

- **Passwords:** scrypt hashing, a common-password blocklist and account lockout.
- **Sessions:** opaque, hashed server-side sessions with idle and absolute expiry.
- **Requests:** CSRF tokens plus Origin and Fetch-Metadata checks, a strict Content Security Policy, and rate limiting.
- **Database:** a least-privilege database role and parameterised SQL throughout.
- **Tickets and audit:** HMAC-signed tickets and an append-only audit log.

Details are in [docs/SECURITY.md](docs/SECURITY.md), and the data model is in [docs/DATABASE.md](docs/DATABASE.md).

> **Payments:** checkout uses a sandbox payment provider, so no card data is collected and no one is charged. Connect a PCI-DSS compliant provider (for example Stripe Payment Intents) before selling real tickets.

## License

[MIT](LICENSE) © 2026 AimanCrafts
