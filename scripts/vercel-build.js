// Build step for Vercel. Production deployments apply pending migrations and seed an
// empty database before the client is built; preview deployments only build the client,
// so a pull request can never change the production schema.
import { execSync } from 'node:child_process';

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
const isProduction = process.env.VERCEL_ENV === 'production' || process.env.RUN_DB_TASKS === 'true';

if (isProduction) {
  run('npm run db:migrate -w server');
  run('npm run db:seed -w server');
} else {
  console.log(`Skipping database tasks for VERCEL_ENV=${process.env.VERCEL_ENV || 'unset'}.`);
}
run('npm run build -w client');
