import config from './config.js';
import { createApp } from './app.js';
import { closePool, query } from './db/pool.js';
import { startJobs } from './jobs/index.js';
import logger from './lib/logger.js';

async function main() {
  try {
    await query('SELECT 1');
  } catch (err) {
    logger.fatal({ err: err.message }, 'Cannot connect to PostgreSQL. Check DATABASE_URL (and run "npm run dev:db" for local development).');
    process.exit(1);
  }
  const migrated = await query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ok`);
  if (!migrated.rows[0].ok) {
    logger.fatal('Database schema is missing. Run "npm run db:migrate" (and "npm run db:seed" for demo data).');
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    logger.info(`PopcornPulse API listening on http://${config.host}:${config.port} (${config.env})`);
  });
  // Slow-client (slowloris) protection.
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;

  const stopJobs = startJobs();

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down gracefully');
    stopJobs();
    server.close(async () => {
      await closePool().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => logger.error({ err: reason }, 'Unhandled promise rejection'));
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception; exiting');
    process.exit(1);
  });
}

main();
