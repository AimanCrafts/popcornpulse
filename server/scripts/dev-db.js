// Runs a real PostgreSQL server locally (embedded binaries; no install or Docker needed),
// creating the owner and least-privilege application roles described in docs/DATABASE.md.
// Usage: npm run dev:db   (leave it running; Ctrl+C to stop)
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(serverRoot, '.env');
if (!fs.existsSync(envFile)) {
  console.error('server/.env not found. Run "npm run setup" from the project root first.');
  process.exit(1);
}
for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

const port = Number(process.env.DEV_DB_PORT || 54320);
const superPw = process.env.DEV_DB_SUPERUSER_PASSWORD;
if (!superPw) throw new Error('DEV_DB_SUPERUSER_PASSWORD missing from server/.env');
const owner = new URL(process.env.MIGRATION_DATABASE_URL);
const app = new URL(process.env.DATABASE_URL);
const dbName = owner.pathname.slice(1);

const dataDir = path.join(serverRoot, '.data', 'postgres');
const fresh = !fs.existsSync(path.join(dataDir, 'PG_VERSION'));
const server = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: superPw,
  port,
  persistent: true,
  authMethod: 'scram-sha-256',
  onLog: () => {},
  onError: (e) => console.error(String(e)),
});

if (fresh) {
  console.log('Initialising a new PostgreSQL cluster in server/.data/postgres ...');
  await server.initialise();
}
await server.start();

const admin = new pg.Client({ host: '127.0.0.1', port, user: 'postgres', password: superPw, database: 'postgres' });
await admin.connect();
const ident = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Unsafe identifier: ${s}`);
  return `"${s}"`;
};
const literal = (s) => `'${String(s).replace(/'/g, "''")}'`;
for (const [role, pw] of [[decodeURIComponent(owner.username), decodeURIComponent(owner.password)], [decodeURIComponent(app.username), decodeURIComponent(app.password)]]) {
  const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  const verb = exists.rowCount ? 'ALTER' : 'CREATE';
  await admin.query(`${verb} ROLE ${ident(role)} WITH LOGIN PASSWORD ${literal(pw)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`);
}
const dbExists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
if (!dbExists.rowCount) {
  await admin.query(`CREATE DATABASE ${ident(dbName)} OWNER ${ident(decodeURIComponent(owner.username))}`);
  await admin.query(`REVOKE ALL ON DATABASE ${ident(dbName)} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${ident(dbName)} TO ${ident(decodeURIComponent(app.username))}`);
}
await admin.end();

console.log(`PostgreSQL ${fresh ? 'initialised and ' : ''}running on 127.0.0.1:${port} (database "${dbName}").`);
console.log('Next: "npm run db:migrate" then "npm run db:seed" in another terminal. Press Ctrl+C to stop.');

const stop = async () => {
  console.log('\nStopping PostgreSQL ...');
  await server.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
