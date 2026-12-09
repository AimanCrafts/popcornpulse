import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express from 'express';
import { pinoHttp } from 'pino-http';
import config from './config.js';
import { query } from './db/pool.js';
import logger from './lib/logger.js';
import { loadSession } from './middleware/auth.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { runMaintenance } from './jobs/index.js';
import { apiLimiter, noStore, permissionsPolicy, securityHeaders } from './middleware/security.js';
import account from './modules/account.js';
import admin from './modules/admin/index.js';
import auth from './modules/auth.js';
import bookings from './modules/bookings.js';
import catalog from './modules/catalog.js';
import community from './modules/community.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('query parser', 'simple');

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = crypto.randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url.split('?')[0] }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(securityHeaders);
  app.use(permissionsPolicy);
  app.use(compression());

  // ---- API ----------------------------------------------------------------
  const api = express.Router();
  api.use(noStore);
  api.use(express.json({ limit: '32kb', strict: true }));
  api.use(cookieParser());
  api.use(apiLimiter);

  // Liveness + readiness (checks database connectivity). Registered before CSRF/session work.
  api.get('/health', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.json({ data: { status: 'ok', database: 'ok', uptimeSeconds: Math.round(process.uptime()) } });
    } catch {
      res.status(503).json({ data: { status: 'degraded', database: 'unreachable' } });
    }
  });

  // Scheduled maintenance for serverless hosts (e.g. Vercel Cron), which cannot run
  // in-process timers. Disabled unless CRON_SECRET is set; requires "Bearer <secret>".
  if (config.cronSecret) {
    const expected = crypto.createHash('sha256').update(`Bearer ${config.cronSecret}`).digest();
    api.get('/internal/cron', async (req, res, next) => {
      const given = crypto.createHash('sha256').update(String(req.get('authorization') || '')).digest();
      if (!crypto.timingSafeEqual(given, expected)) return notFoundHandler(req, res, next);
      try {
        res.json({ data: await runMaintenance() });
      } catch (err) {
        next(err);
      }
    });
  }

  api.use(csrfProtection);
  api.use(loadSession);

  api.use('/auth', auth);
  api.use('/account', account);
  api.use('/bookings', bookings);
  api.use('/admin', admin);
  api.use(catalog);
  api.use(community);
  api.use(notFoundHandler);

  app.use('/api/v1', api);
  app.use('/api', notFoundHandler);

  // ---- Static client (production single-origin deployment) ----------------
  if (config.serveClient) {
    const dist = config.clientDistDir;
    const indexFile = path.join(dist, 'index.html');
    if (!fs.existsSync(indexFile)) {
      logger.warn({ dist }, 'SERVE_CLIENT=true but the client build was not found; run "npm run build" in the project root.');
    }
    app.use(
      '/assets',
      express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', index: false, fallthrough: false }),
    );
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    // SPA fallback for client-side routes.
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexFile);
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export default createApp;
