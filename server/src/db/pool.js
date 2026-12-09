import fs from 'node:fs';
import pg from 'pg';
import config from '../config.js';
import logger from '../lib/logger.js';

// Return BIGINT/NUMERIC aggregates as JS numbers (values here are well within 2^53).
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => (v === null ? null : Number(v)));
// Keep DATE columns as 'YYYY-MM-DD' strings instead of shifting them through local time.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

export function sslOptions(mode = config.db.ssl, caFile = config.db.sslCaFile) {
  if (mode === 'disable') return false;
  const ssl = { rejectUnauthorized: mode === 'verify-full' };
  if (caFile) ssl.ca = fs.readFileSync(caFile, 'utf8');
  return ssl;
}

export function createPool(connectionString = config.db.url, overrides = {}) {
  const pool = new pg.Pool({
    connectionString,
    ssl: sslOptions(),
    max: config.db.poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: config.db.statementTimeoutMs,
    idle_in_transaction_session_timeout: 30_000,
    application_name: 'popcornpulse-api',
    ...overrides,
  });
  pool.on('error', (err) => logger.error({ err }, 'Idle PostgreSQL client error'));
  return pool;
}

let pool = null;

export function getPool() {
  if (!pool) pool = createPool();
  return pool;
}

export async function closePool() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

/** Run a parameterised query on the shared pool. Never interpolate values into SQL text. */
export function query(text, params) {
  return getPool().query(text, params);
}

/**
 * Run `fn` inside a transaction. The callback receives a client whose `query`
 * participates in the transaction; COMMIT on success, ROLLBACK on any error.
 */
export async function withTransaction(fn, { isolationLevel } = {}) {
  const client = await getPool().connect();
  try {
    await client.query(isolationLevel ? `BEGIN ISOLATION LEVEL ${isolationLevel}` : 'BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      logger.error({ err: rollbackErr }, 'Rollback failed');
    }
    throw err;
  } finally {
    client.release();
  }
}
