// Create (or promote) an administrator account.
// Usage: npm run db:create-admin -- <email> "<Full Name>"
// The password is read from ADMIN_PASSWORD or generated and printed once.
import crypto from 'node:crypto';
import config from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/crypto.js';

const [email, fullName = 'Administrator'] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage: npm run db:create-admin -- <email> "<Full Name>"');
  process.exit(1);
}
const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(15).toString('base64url');
if (password.length < 12) {
  console.error('ADMIN_PASSWORD must be at least 12 characters.');
  process.exit(1);
}
const pool = createPool(config.db.migrationUrl);
const { rows } = await pool.query(
  `INSERT INTO users (email, full_name, password_hash, role, email_verified_at)
   VALUES ($1, $2, $3, 'admin', now())
   ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash, is_active = true,
                                     email_verified_at = coalesce(users.email_verified_at, now())
   RETURNING id`,
  [email.toLowerCase(), fullName, await hashPassword(password)],
);
await pool.query(`INSERT INTO audit_logs (action, entity_type, entity_id, metadata) VALUES ('cli.admin_created', 'user', $1, '{}')`, [rows[0].id]);
await pool.end();
console.log(`Administrator ready: ${email.toLowerCase()}`);
if (!process.env.ADMIN_PASSWORD) console.log(`Generated password (shown once): ${password}`);
