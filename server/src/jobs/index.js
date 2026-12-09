import config from '../config.js';
import { withTransaction } from '../db/pool.js';
import logger from '../lib/logger.js';
import { expireStaleHolds } from '../modules/bookings.js';
import { scheduleShowtimes } from '../services/scheduler.js';

/**
 * Maintenance jobs. Each job is guarded by a PostgreSQL advisory lock, so several
 * API instances (or an overlapping cron call) never execute the same job twice.
 *
 * Long-running servers call them on a timer (startJobs); serverless deployments
 * call runMaintenance() from the cron endpoint instead.
 */
const LOCKS = { holds: 727_100_001, schedule: 727_100_002 };

async function runLocked(key, fn) {
  return withTransaction(async (db) => {
    const { rows } = await db.query('SELECT pg_try_advisory_xact_lock($1) AS ok', [key]);
    if (!rows[0].ok) return null;
    return fn(db);
  });
}

export async function releaseExpiredHolds() {
  const n = await runLocked(LOCKS.holds, (db) => expireStaleHolds(db));
  if (n) logger.info({ expired: n }, 'Released expired seat holds');
  return n || 0;
}

export async function autoSchedule() {
  if (config.autoScheduleDays <= 0) return 0;
  const n = await runLocked(LOCKS.schedule, (db) => scheduleShowtimes(db, { days: config.autoScheduleDays }));
  if (n) logger.info({ created: n }, 'Auto-scheduled showtimes');
  return n || 0;
}

/** Run every maintenance job once. */
export async function runMaintenance() {
  const expiredHolds = await releaseExpiredHolds();
  const scheduledShowtimes = await autoSchedule();
  return { expiredHolds, scheduledShowtimes };
}

export function startJobs() {
  const guard = (name, fn) => async () => {
    try {
      await fn();
    } catch (err) {
      logger.error({ err }, `${name} failed`);
    }
  };
  const sweep = guard('Hold sweeper', releaseExpiredHolds);
  const schedule = guard('Auto-scheduler', autoSchedule);

  const timers = [setInterval(sweep, 30_000)];
  sweep();
  if (config.autoScheduleDays > 0) {
    timers.push(setInterval(schedule, 6 * 3600_000));
    schedule();
  }
  for (const t of timers) t.unref();
  return () => timers.forEach(clearInterval);
}
