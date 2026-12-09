import { Router } from 'express';
import { z } from 'zod';
import config from '../config.js';
import { query, withTransaction } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { hashPassword, needsRehash, randomToken, sha256, verifyPassword } from '../lib/crypto.js';
import { AppError, badRequest } from '../lib/errors.js';
import { sendMail } from '../lib/mailer.js';
import { email, newPassword, text, validate } from '../lib/validate.js';
import { clearSessionCookie, createSession } from '../middleware/auth.js';
import { issueCsrfToken } from '../middleware/csrf.js';
import { emailActionLimiter, loginLimiter, registerLimiter } from '../middleware/security.js';

const router = Router();

const VERIFY_TTL_HOURS = 48;
const RESET_TTL_MINUTES = 60;

export function publicUser(u) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName ?? u.full_name,
    phone: u.phone ?? null,
    role: u.role,
    emailVerified: u.emailVerified ?? Boolean(u.email_verified_at),
    createdAt: u.createdAt ?? u.created_at,
  };
}

async function issueAuthToken(db, userId, purpose, ttlSeconds) {
  const token = randomToken(32);
  // Only one live token per purpose: older links stop working.
  await db.query('UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL', [userId, purpose]);
  await db.query(
    `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
    [userId, purpose, sha256(token), ttlSeconds],
  );
  return token;
}

/** Atomically consume a single-use token. Returns the user id or null. */
async function consumeAuthToken(db, token, purpose) {
  const { rows } = await db.query(
    `UPDATE auth_tokens SET used_at = now()
      WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [sha256(token), purpose],
  );
  return rows[0]?.user_id ?? null;
}

function sendVerificationEmail(user, token) {
  return sendMail({
    to: user.email,
    subject: 'Confirm your PopcornPulse account',
    paragraphs: [
      `Hi ${user.full_name},`,
      `Welcome to PopcornPulse! Please confirm your email address to activate your account. This link expires in ${VERIFY_TTL_HOURS} hours.`,
    ],
    action: { label: 'Confirm email', url: `${config.appOrigin}/verify-email?token=${encodeURIComponent(token)}` },
  });
}

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This link is invalid.');

// ---------------------------------------------------------------------------

router.get('/csrf', (req, res) => {
  res.json({ data: { csrfToken: req.csrfToken } });
});

router.get('/me', (req, res) => {
  res.json({ data: { user: req.user ? publicUser(req.user) : null } });
});

const registerSchema = z.object({
  fullName: text(1, 80),
  email,
  password: newPassword,
});

/**
 * Registration never reveals whether an email is already registered: the
 * response is identical, and the existing owner is notified by email instead.
 */
router.post('/register', registerLimiter, validate({ body: registerSchema }), async (req, res) => {
  const { fullName, email: addr, password } = req.valid.body;
  if (password.toLowerCase().includes(addr.split('@')[0]) && addr.split('@')[0].length >= 4) {
    throw badRequest('Your password must not contain your email name.');
  }
  const passwordHash = await hashPassword(password);

  const result = await withTransaction(async (db) => {
    const inserted = await db.query(
      `INSERT INTO users (email, full_name, password_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email, full_name`,
      [addr, fullName, passwordHash],
    );
    if (inserted.rowCount) {
      const user = inserted.rows[0];
      const token = await issueAuthToken(db, user.id, 'verify_email', VERIFY_TTL_HOURS * 3600);
      return { created: true, user, token };
    }
    const existing = await db.query('SELECT id, email, full_name, email_verified_at FROM users WHERE email = $1', [addr]);
    return { created: false, user: existing.rows[0] };
  });

  if (result.created) {
    await audit(req, 'auth.register', { entityType: 'user', entityId: result.user.id, actorId: result.user.id });
    sendVerificationEmail(result.user, result.token);
  } else if (result.user) {
    sendMail({
      to: result.user.email,
      subject: 'Someone tried to create a PopcornPulse account with your email',
      paragraphs: [
        `Hi ${result.user.full_name},`,
        'Somebody (hopefully you) tried to register a new PopcornPulse account using this email address, but you already have one.',
        'If you forgot your password you can reset it below. If this was not you, you can safely ignore this message.',
      ],
      action: { label: 'Reset password', url: `${config.appOrigin}/forgot-password` },
    });
  }

  res.status(202).json({
    data: { message: 'Check your inbox: we sent a link to confirm your email address and activate your account.' },
  });
});

const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password.').max(128),
});

const INVALID_LOGIN = 'Incorrect email or password, or the account is temporarily locked.';

router.post('/login', loginLimiter, validate({ body: loginSchema }), async (req, res) => {
  const { email: addr, password } = req.valid.body;
  const { rows } = await query(
    `SELECT id, email, full_name, phone, role, email_verified_at, created_at, password_hash, is_active,
            failed_login_attempts, (locked_until IS NOT NULL AND locked_until > now()) AS locked
       FROM users WHERE email = $1`,
    [addr],
  );
  const user = rows[0];
  // verifyPassword always does the full scrypt work, so timing does not reveal unknown emails.
  const passwordOk = await verifyPassword(password, user?.password_hash ?? null);

  if (!user || !user.is_active || user.locked || !passwordOk) {
    if (user && !user.locked && !passwordOk) {
      const updated = await query(
        `UPDATE users
            SET failed_login_attempts = failed_login_attempts + 1,
                locked_until = CASE WHEN failed_login_attempts + 1 >= $2
                                    THEN now() + make_interval(secs => $3) ELSE locked_until END
          WHERE id = $1
          RETURNING failed_login_attempts, locked_until`,
        [user.id, config.security.loginMaxAttempts, config.security.loginLockoutMs / 1000],
      );
      const locked = updated.rows[0]?.failed_login_attempts >= config.security.loginMaxAttempts;
      await audit(req, locked ? 'auth.lockout' : 'auth.login_failed', { entityType: 'user', entityId: user.id, actorId: null });
      if (locked) {
        await query('UPDATE users SET failed_login_attempts = 0 WHERE id = $1', [user.id]);
        sendMail({
          to: user.email,
          subject: 'Your PopcornPulse account was temporarily locked',
          paragraphs: [
            `Hi ${user.full_name},`,
            `We locked sign-in to your account for ${config.security.loginLockoutMs / 60000} minutes after several failed password attempts.`,
            'If this was not you, we recommend resetting your password.',
          ],
          action: { label: 'Reset password', url: `${config.appOrigin}/forgot-password` },
        });
      }
    } else {
      await audit(req, 'auth.login_failed', { actorId: null, metadata: { reason: user ? 'locked_or_inactive' : 'unknown_email' } });
    }
    throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_LOGIN);
  }

  if (!user.email_verified_at) {
    throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Please confirm your email address before signing in. We can send you a new link.');
  }

  const sessionId = await withTransaction(async (db) => {
    // Session fixation defence: any pre-existing session on this browser is revoked.
    if (req.sessionId) await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [req.sessionId]);
    await db.query(
      'UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1',
      [user.id],
    );
    if (needsRehash(user.password_hash)) {
      await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(password)]);
    }
    return createSession(db, res, req, user.id);
  });
  issueCsrfToken(res); // rotate the CSRF token together with the session
  await audit(req, 'auth.login', { entityType: 'session', entityId: sessionId, actorId: user.id });
  res.json({ data: { user: publicUser(user) } });
});

router.post('/logout', async (req, res) => {
  if (req.sessionId) {
    await query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [req.sessionId]);
    await audit(req, 'auth.logout', { entityType: 'session', entityId: req.sessionId });
  }
  clearSessionCookie(res);
  issueCsrfToken(res);
  res.json({ data: { ok: true } });
});

router.post('/verify-email', emailActionLimiter, validate({ body: z.object({ token: tokenSchema }) }), async (req, res) => {
  const user = await withTransaction(async (db) => {
    const userId = await consumeAuthToken(db, req.valid.body.token, 'verify_email');
    if (!userId) return null;
    const { rows } = await db.query(
      `UPDATE users SET email_verified_at = coalesce(email_verified_at, now())
        WHERE id = $1 AND is_active
        RETURNING id, email, full_name, phone, role, email_verified_at, created_at`,
      [userId],
    );
    if (!rows.length) return null;
    if (req.sessionId) await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [req.sessionId]);
    await createSession(db, res, req, userId);
    return rows[0];
  });
  if (!user) throw new AppError(400, 'INVALID_TOKEN', 'This confirmation link is invalid or has expired. Request a new one from the sign-in page.');
  issueCsrfToken(res);
  await audit(req, 'auth.email_verified', { entityType: 'user', entityId: user.id, actorId: user.id });
  res.json({ data: { user: publicUser(user) } });
});

router.post('/resend-verification', emailActionLimiter, validate({ body: z.object({ email }) }), async (req, res) => {
  const { rows } = await query(
    'SELECT id, email, full_name FROM users WHERE email = $1 AND is_active AND email_verified_at IS NULL',
    [req.valid.body.email],
  );
  if (rows.length) {
    const token = await withTransaction((db) => issueAuthToken(db, rows[0].id, 'verify_email', VERIFY_TTL_HOURS * 3600));
    sendVerificationEmail(rows[0], token);
  }
  res.status(202).json({ data: { message: 'If that address has an unconfirmed account, a new confirmation link is on its way.' } });
});

router.post('/forgot-password', emailActionLimiter, validate({ body: z.object({ email }) }), async (req, res) => {
  const { rows } = await query('SELECT id, email, full_name FROM users WHERE email = $1 AND is_active', [req.valid.body.email]);
  if (rows.length) {
    const user = rows[0];
    const token = await withTransaction((db) => issueAuthToken(db, user.id, 'reset_password', RESET_TTL_MINUTES * 60));
    await audit(req, 'auth.password_reset_requested', { entityType: 'user', entityId: user.id, actorId: null });
    sendMail({
      to: user.email,
      subject: 'Reset your PopcornPulse password',
      paragraphs: [
        `Hi ${user.full_name},`,
        `We received a request to reset your password. This link expires in ${RESET_TTL_MINUTES} minutes and can be used once.`,
        'If you did not request this, you can ignore this email; your password will not change.',
      ],
      action: { label: 'Choose a new password', url: `${config.appOrigin}/reset-password?token=${encodeURIComponent(token)}` },
    });
  }
  res.status(202).json({ data: { message: 'If an account exists for that email, a password reset link is on its way.' } });
});

router.post(
  '/reset-password',
  emailActionLimiter,
  validate({ body: z.object({ token: tokenSchema, password: newPassword }) }),
  async (req, res) => {
    const passwordHash = await hashPassword(req.valid.body.password);
    const user = await withTransaction(async (db) => {
      const userId = await consumeAuthToken(db, req.valid.body.token, 'reset_password');
      if (!userId) return null;
      const { rows } = await db.query(
        `UPDATE users
            SET password_hash = $2, password_changed_at = now(), failed_login_attempts = 0, locked_until = NULL,
                email_verified_at = coalesce(email_verified_at, now())
          WHERE id = $1 AND is_active
          RETURNING id, email, full_name`,
        [userId, passwordHash],
      );
      if (!rows.length) return null;
      // Every existing session is invalidated after a password reset.
      await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      return rows[0];
    });
    if (!user) throw new AppError(400, 'INVALID_TOKEN', 'This reset link is invalid or has expired. Please request a new one.');
    clearSessionCookie(res);
    await audit(req, 'auth.password_reset', { entityType: 'user', entityId: user.id, actorId: user.id });
    sendMail({
      to: user.email,
      subject: 'Your PopcornPulse password was changed',
      paragraphs: [`Hi ${user.full_name},`, 'Your password was just reset and all devices were signed out. If this was not you, contact support immediately.'],
    });
    res.json({ data: { message: 'Your password has been reset. You can now sign in.' } });
  },
);

export default router;
