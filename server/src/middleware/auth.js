import config from '../config.js';
import { query } from '../db/pool.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: config.security.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: config.security.sessionAbsoluteMs,
  };
}

/** Create a server-side session; only the SHA-256 of the token is persisted. */
export async function createSession(db, res, req, userId) {
  const token = randomToken(32);
  const { rows } = await db.query(
    `INSERT INTO sessions (user_id, token_hash, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))
     RETURNING id`,
    [userId, sha256(token), req.ip || null, req.get('user-agent')?.slice(0, 512) || null, config.security.sessionAbsoluteMs / 1000],
  );
  res.cookie(config.security.sessionCookieName, token, sessionCookieOptions());
  return rows[0].id;
}

export function clearSessionCookie(res) {
  const { maxAge: _ignored, ...opts } = sessionCookieOptions();
  res.clearCookie(config.security.sessionCookieName, opts);
}

/** Resolve the session cookie (if any) into req.user / req.sessionId. */
export async function loadSession(req, res, next) {
  const token = req.cookies?.[config.security.sessionCookieName];
  if (!token || typeof token !== 'string' || token.length > 100) return next();
  try {
    const { rows } = await query(
      `SELECT s.id AS session_id, s.last_seen_at,
              u.id, u.email, u.full_name, u.phone, u.role, u.email_verified_at, u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > now()
          AND s.last_seen_at > now() - make_interval(secs => $2)
          AND u.is_active`,
      [sha256(token), config.security.sessionIdleMs / 1000],
    );
    if (!rows.length) {
      clearSessionCookie(res);
      return next();
    }
    const row = rows[0];
    req.sessionId = row.session_id;
    req.user = {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      phone: row.phone,
      role: row.role,
      emailVerified: Boolean(row.email_verified_at),
      createdAt: row.created_at,
    };
    // Sliding idle expiry, throttled to one write per minute per session.
    if (Date.now() - new Date(row.last_seen_at).getTime() > 60_000) {
      query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.session_id]).catch(() => {});
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(unauthorized());
  next();
}

const RANK = { customer: 0, staff: 1, admin: 2 };

/** Role check with hierarchy: admin ⊇ staff ⊇ customer. */
export function requireRole(minRole) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if ((RANK[req.user.role] ?? -1) < RANK[minRole]) return next(forbidden());
    next();
  };
}

export function requireVerifiedEmail(req, _res, next) {
  if (!req.user) return next(unauthorized());
  if (!req.user.emailVerified) {
    return next(forbidden('Please verify your email address first. Check your inbox or request a new link from your account page.'));
  }
  next();
}
