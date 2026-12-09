// Program showtimes for the next N days (default 7). Safe to re-run.
import { closePool, createPool } from '../src/db/pool.js';
import config from '../src/config.js';
import { scheduleShowtimes } from '../src/services/scheduler.js';

const days = Number(process.argv[2] || 7);
const pool = createPool(config.db.migrationUrl);
const client = await pool.connect();
try {
  await client.query('BEGIN');
  const n = await scheduleShowtimes(client, { days });
  await client.query('COMMIT');
  console.log(`Created ${n} showtime(s) across the next ${days} day(s).`);
} catch (err) {
  await client.query('ROLLBACK');
  console.error(err.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
  await closePool();
}
