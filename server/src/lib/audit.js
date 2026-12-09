import { query } from '../db/pool.js';
import logger from './logger.js';

/**
 * Append a security/audit event. Failures are logged but never break the
 * request that triggered them.
 */
export async function audit(req, action, { entityType = null, entityId = null, metadata = {}, actorId, db } = {}) {
  const actor = actorId !== undefined ? actorId : req?.user?.id ?? null;
  try {
    await (db || { query }).query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, ip, user_agent, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        actor,
        action,
        entityType,
        entityId === null ? null : String(entityId),
        req?.ip || null,
        req?.get?.('user-agent')?.slice(0, 512) || null,
        metadata,
      ],
    );
  } catch (err) {
    logger.error({ err, action }, 'Failed to write audit log');
  }
}
