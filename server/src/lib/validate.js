import { z } from 'zod';
import { validationError } from './errors.js';

function formatIssues(error) {
  return error.issues.map((i) => ({ field: i.path.join('.') || null, message: i.message }));
}

/**
 * Validate request parts against zod schemas. Parsed (coerced, stripped) values
 * are placed on `req.valid` so handlers never touch raw input.
 */
export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    req.valid = req.valid || {};
    for (const [part, schema] of [
      ['params', params],
      ['query', query],
      ['body', body],
    ]) {
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) return next(validationError(formatIssues(result.error)));
      req.valid[part] = result.data;
    }
    next();
  };
}

export function parseOrThrow(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(formatIssues(result.error));
  return result.data;
}

// ---------------------------------------------------------------------------
// Shared field schemas
// ---------------------------------------------------------------------------
// Strip control characters (except newline/tab) and trim.
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const clean = (s) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

export const text = (min, max) => z.string().transform(clean).pipe(z.string().min(min).max(max));
export const optionalText = (max) =>
  z
    .string()
    .transform(clean)
    .pipe(z.string().max(max))
    .transform((s) => (s === '' ? null : s))
    .nullish();

export const uuid = z.uuid({ error: 'Invalid identifier.' });
export const idParam = z.object({ id: uuid });
export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Invalid slug.').max(120);
export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: 'Enter a valid email address.' }));
export const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{6,20}$/, 'Enter a valid phone number.')
  .nullish()
  .or(z.literal('').transform(() => null));
export const httpsUrl = z
  .string()
  .trim()
  .max(2048)
  .pipe(z.url({ protocol: /^https$/, error: 'Must be an https:// URL.' }))
  .nullish()
  .or(z.literal('').transform(() => null));
export const page = z.coerce.number().int().min(1).max(10_000).default(1);
export const pageSize = (def = 20, max = 100) => z.coerce.number().int().min(1).max(max).default(def);
export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');
export const boolString = z.enum(['true', 'false']).transform((v) => v === 'true');

/**
 * NIST SP 800-63B style policy: length over composition rules, plus a blocklist
 * of the most common passwords.
 */
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', 'passw0rd', '1234567890', '12345678910', '123456789',
  'qwertyuiop', 'qwerty123', '1q2w3e4r5t', 'iloveyou', 'letmein123', 'welcome123', 'admin12345',
  'administrator', 'popcornpulse', 'popcorn123', 'football', 'baseball', 'sunshine1', 'princess1',
  'dragon1234', 'monkey1234', 'abc1234567', 'trustno1', 'superman1', 'starwars1', 'whatever1',
  'changeme123', 'cinema1234', 'movies1234', 'aaaaaaaaaa', '0000000000', '1111111111',
]);
export const newPassword = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(128, 'Use at most 128 characters.')
  .refine((p) => !COMMON_PASSWORDS.has(p.toLowerCase()), 'This password is too common. Choose another.')
  .refine((p) => new Set(p).size >= 4, 'This password is too repetitive.');
