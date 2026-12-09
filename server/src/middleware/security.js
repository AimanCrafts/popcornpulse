import helmet from 'helmet';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import config from '../config.js';

/**
 * HTTP security headers. The CSP is strict (no inline scripts, no eval) and
 * applies to the SPA when the API also serves the client bundle.
 */
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'"],
      frameSrc: ['https://www.youtube-nocookie.com'],
      mediaSrc: ["'self'"],
      objectSrc: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      manifestSrc: ["'self'"],
      workerSrc: ["'self'"],
      ...(config.security.cookieSecure ? { upgradeInsecureRequests: [] } : {}),
    },
  },
  crossOriginEmbedderPolicy: false, // poster images are hosted on third-party CDNs
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  strictTransportSecurity: config.security.cookieSecure
    ? { maxAge: 63072000, includeSubDomains: true, preload: false }
    : false,
  xFrameOptions: { action: 'deny' },
});

export function permissionsPolicy(_req, res, next) {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  next();
}

/** API responses contain personal data: never let shared caches store them. */
export function noStore(_req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

function limiter({ windowMs, limit, message, key }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => !config.security.rateLimitEnabled,
    keyGenerator: key || ((req) => ipKeyGenerator(req.ip)),
    handler: (req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message, requestId: req.id } });
    },
  });
}

const minutes = (n) => n * 60_000;

export const apiLimiter = limiter({
  windowMs: minutes(5),
  limit: 600,
  message: 'Too many requests. Please wait a moment and try again.',
});

export const loginLimiter = limiter({
  windowMs: minutes(15),
  limit: 10,
  message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
  key: (req) => `${ipKeyGenerator(req.ip)}:${String(req.body?.email || '').toLowerCase().slice(0, 254)}`,
});

export const registerLimiter = limiter({
  windowMs: minutes(60),
  limit: 10,
  message: 'Too many accounts created from this network. Please try again later.',
});

export const emailActionLimiter = limiter({
  windowMs: minutes(60),
  limit: 5,
  message: 'Too many email requests. Please try again later.',
});

export const writeLimiter = limiter({
  windowMs: minutes(10),
  limit: 120,
  message: 'You are doing that too often. Please slow down.',
  key: (req) => (req.user ? `u:${req.user.id}` : ipKeyGenerator(req.ip)),
});
