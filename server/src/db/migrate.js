import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { sslOptions } from './pool.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const LOCK_KEY = 727_011_337; // arbitrary constant: serialises concurrent migration runs

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Apply pending SQL migrations in filename order. Each file runs in its own
 * transaction and is recorded with a checksum; editing an applied migration is
 * detected and refused.
 */
export async function runMigrations({ connectionString, appRole, log = console } = {}) {
  const client = new pg.Client({ connectionString, ssl: sslOptions(), application_name: 'popcornpulse-migrate' });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    text PRIMARY KEY,
        checksum   text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);

    const applied = new Map(
      (await client.query('SELECT version, checksum FROM schema_migrations')).rows.map((r) => [r.version, r.checksum]),
    );
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();
    const ran = [];

    for (const file of files) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const version = file.replace(/\.sql$/, '');
      if (applied.has(version)) {
        if (applied.get(version) !== checksum) {
          throw new Error(`Migration ${file} was modified after being applied (checksum mismatch).`);
        }
        continue;
      }
      log.info?.(`Applying migration ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [version, checksum]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`, { cause: err });
      }
      ran.push(version);
    }

    if (appRole) await applyAppRoleGrants(client, appRole);
    return ran;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

/**
 * Least-privilege grants for the runtime role: data manipulation only, no DDL,
 * no ability to rewrite or erase the audit trail or migration history.
 */
async function applyAppRoleGrants(client, role) {
  if (!IDENT.test(role)) throw new Error('Invalid DB_APP_ROLE identifier');
  const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  if (!exists.rowCount) throw new Error(`DB_APP_ROLE "${role}" does not exist; create it first (see docs/DATABASE.md).`);
  const r = `"${role}"`;
  await client.query(`
    REVOKE ALL ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO ${r};
    REVOKE CREATE ON SCHEMA public FROM ${r};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${r};
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${r};
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON schema_migrations FROM ${r};
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM ${r};
  `);
}
