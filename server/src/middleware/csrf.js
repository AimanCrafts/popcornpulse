import config from '../config.js';
import { randomToken, safeEqual } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfCookieOptions() {
  return {
    httpOnly: false, // the SPA must read it to echo it in the X-CSRF-Token header
    secure: config.security.cookieSecure,
    sameSite: 'strict',
    path: '/',
  };
}

export function issueCsrfToken(res) {
  const token = randomToken(32);
  res.cookie(config.security.csrfCookieName, token, csrfCookieOptions());
  return token;
}

/**
 * Double-submit CSRF protection plus Origin verification.
 * In production the cookie uses the `__Host-` prefix, which prevents subdomains
 * from planting a token (the classic weakness of plain double-submit).
 */
export function csrfProtection(req, res, next) {
  let token = req.cookies?.[config.security.csrfCookieName];
  if (!token) {
    token = issueCsrfToken(res);
    req.csrfIssued = token;
  }
  req.csrfToken = token;

  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.get('origin');
  if (origin && !config.allowedOrigins.has(origin)) {
    return next(new AppError(403, 'BAD_ORIGIN', 'Cross-origin request blocked.'));
  }
  if (!origin && req.get('sec-fetch-site') === 'cross-site') {
    return next(new AppError(403, 'BAD_ORIGIN', 'Cross-site request blocked.'));
  }

  const header = req.get('x-csrf-token');
  if (!header || req.csrfIssued || !safeEqual(header, token)) {
    return next(new AppError(403, 'CSRF_FAILED', 'Your session security token is missing or expired. Refresh the page and try again.'));
  }
  next();
}
