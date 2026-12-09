import config from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';

try {
  const ran = await runMigrations({ connectionString: config.db.migrationUrl, appRole: config.db.appRole, log: console });
  console.log(ran.length ? `Applied ${ran.length} migration(s): ${ran.join(', ')}` : 'Database schema is up to date.');
  if (config.db.appRole) console.log(`Least-privilege grants applied to role "${config.db.appRole}".`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
