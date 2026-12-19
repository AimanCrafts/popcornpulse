import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Minimal .env loader (no dependency). Real environment variables always win,
 * so production deployments configure via the process environment.
 */
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

if (process.env.NODE_ENV !== 'test') loadDotEnv(path.join(serverRoot, '.env'));

/**
 * Platform defaults for Vercel, so a new project only needs its secrets and a database.
 * Anything set explicitly in the project's environment variables still wins.
 */
function applyVercelDefaults(env) {
  if (!env.VERCEL) return;
  const defaults = {
    NODE_ENV: 'production',
    TRUST_PROXY: '1',
    DATABASE_SSL: 'verify-full',
    DATABASE_POOL_MAX: '3',
    AUTO_SCHEDULE_DAYS: '7',
  };
  if (env.VERCEL_PROJECT_PRODUCTION_URL) defaults.APP_ORIGIN = `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  // Migrations hold a session-level advisory lock, which needs a direct (unpooled) connection.
  if (env.DATABASE_URL_UNPOOLED) defaults.MIGRATION_DATABASE_URL = env.DATABASE_URL_UNPOOLED;
  for (const [key, value] of Object.entries(defaults)) {
    if (!env[key]) env[key] = value;
  }
}

applyVercelDefaults(process.env);

const bool = (def) =>
  z
    .enum(['true', 'false', '1', '0', 'yes', 'no'])
    .default(def ? 'true' : 'false')
    .transform((v) => v === 'true' || v === '1' || v === 'yes');

const int = (def, min, max) => z.coerce.number().int().min(min).max(max).default(def);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().optional(),
  PORT: int(5000, 1, 65535),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  TRUST_PROXY: z.string().default('loopback'),

  APP_ORIGIN: z.url().default('http://localhost:5173'),
  ALLOWED_ORIGINS: z.string().optional(),
  SERVE_CLIENT: bool(false),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  MIGRATION_DATABASE_URL: z.string().optional(),
  DATABASE_SSL: z.enum(['disable', 'require', 'verify-full']).default('disable'),
  DATABASE_SSL_CA_FILE: z.string().optional(),
  DATABASE_POOL_MAX: int(10, 1, 100),
  DATABASE_STATEMENT_TIMEOUT_MS: int(10000, 100, 600000),
  DB_APP_ROLE: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/, 'DB_APP_ROLE must be a simple lowercase identifier')
    .optional(),

  TICKET_SIGNING_SECRET: z.string().min(32, 'TICKET_SIGNING_SECRET must be at least 32 characters'),
  COOKIE_SECURE: z.enum(['true', 'false', 'auto']).default('auto'),
  SESSION_IDLE_HOURS: int(24, 1, 24 * 30),
  SESSION_ABSOLUTE_HOURS: int(24 * 14, 1, 24 * 90),
  LOGIN_MAX_ATTEMPTS: int(5, 3, 50),
  LOGIN_LOCKOUT_MINUTES: int(15, 1, 1440),
  RATE_LIMIT_ENABLED: bool(true),

  CURRENCY: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  BOOKING_HOLD_MINUTES: int(10, 2, 60),
  MAX_SEATS_PER_BOOKING: int(10, 1, 50),
  BOOKING_FEE_CENTS: int(150, 0, 10000),
  CANCELLATION_CUTOFF_HOURS: int(2, 0, 168),
  SALES_CLOSE_MINUTES_AFTER_START: int(15, 0, 120),
  PAYMENT_PROVIDER: z.enum(['test']).default('test'),

  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('PopcornPulse <no-reply@popcornpulse.local>'),

  AUTO_SCHEDULE_DAYS: int(0, 0, 60),
  CRON_SECRET: z.string().min(32, 'CRON_SECRET must be at least 32 characters').optional(),
});

function buildConfig() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid server configuration:\n${problems}\nSee server/.env.example`);
  }
  const env = parsed.data;
  const isProd = env.NODE_ENV === 'production';
  const appOrigin = new URL(env.APP_ORIGIN).origin;

  const cookieSecure = env.COOKIE_SECURE === 'auto' ? appOrigin.startsWith('https://') : env.COOKIE_SECURE === 'true';

  if (isProd) {
    const fatal = [];
    if (!cookieSecure) fatal.push('Production requires HTTPS: set APP_ORIGIN to an https:// URL (cookies must be Secure).');
    if (/change-me|example|secret/i.test(env.TICKET_SIGNING_SECRET)) {
      fatal.push('TICKET_SIGNING_SECRET looks like a placeholder; generate a random value.');
    }
    if (fatal.length) throw new Error(`Refusing to start in production:\n  - ${fatal.join('\n  - ')}`);
  }

  const allowedOrigins = new Set([appOrigin]);
  for (const o of (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    allowedOrigins.add(new URL(o).origin);
  }
  // A Vercel deployment is also reachable on its own deployment and branch URLs.
  if (process.env.VERCEL) {
    for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
      if (host) allowedOrigins.add(`https://${host}`);
    }
  }

  let trustProxy = env.TRUST_PROXY;
  if (/^\d+$/.test(trustProxy)) trustProxy = Number(trustProxy);
  else if (trustProxy === 'false') trustProxy = false;
  else if (trustProxy === 'true') trustProxy = true;

  return Object.freeze({
    env: env.NODE_ENV,
    isProd,
    isTest: env.NODE_ENV === 'test',
    host: env.HOST || (isProd ? '0.0.0.0' : '127.0.0.1'),
    port: env.PORT,
    logLevel: env.LOG_LEVEL || (env.NODE_ENV === 'test' ? 'error' : isProd ? 'info' : 'debug'),
    trustProxy,
    appOrigin,
    allowedOrigins,
    serveClient: env.SERVE_CLIENT,
    clientDistDir: path.resolve(serverRoot, '..', 'client', 'dist'),
    serverRoot,
    db: {
      url: env.DATABASE_URL,
      migrationUrl: env.MIGRATION_DATABASE_URL || env.DATABASE_URL,
      ssl: env.DATABASE_SSL,
      sslCaFile: env.DATABASE_SSL_CA_FILE,
      poolMax: env.DATABASE_POOL_MAX,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
      appRole: env.DB_APP_ROLE,
    },
    security: {
      ticketSigningSecret: env.TICKET_SIGNING_SECRET,
      cookieSecure,
      sessionCookieName: cookieSecure ? '__Host-pp_session' : 'pp_session',
      csrfCookieName: cookieSecure ? '__Host-pp_csrf' : 'pp_csrf',
      sessionIdleMs: env.SESSION_IDLE_HOURS * 3600_000,
      sessionAbsoluteMs: env.SESSION_ABSOLUTE_HOURS * 3600_000,
      loginMaxAttempts: env.LOGIN_MAX_ATTEMPTS,
      loginLockoutMs: env.LOGIN_LOCKOUT_MINUTES * 60_000,
      rateLimitEnabled: env.RATE_LIMIT_ENABLED,
    },
    booking: {
      currency: env.CURRENCY,
      holdMinutes: env.BOOKING_HOLD_MINUTES,
      maxSeats: env.MAX_SEATS_PER_BOOKING,
      feeCentsPerTicket: env.BOOKING_FEE_CENTS,
      cancellationCutoffHours: env.CANCELLATION_CUTOFF_HOURS,
      salesCloseMinutesAfterStart: env.SALES_CLOSE_MINUTES_AFTER_START,
      paymentProvider: env.PAYMENT_PROVIDER,
    },
    mail: {
      smtpUrl: env.SMTP_URL,
      from: env.MAIL_FROM,
    },
    autoScheduleDays: env.AUTO_SCHEDULE_DAYS,
    cronSecret: env.CRON_SECRET,
  });
}

export const config = buildConfig();
export default config;
