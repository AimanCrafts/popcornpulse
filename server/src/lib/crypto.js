import crypto from 'node:crypto';
import { promisify } from 'node:util';
import config from '../config.js';

const scrypt = promisify(crypto.scrypt);

// OWASP-recommended scrypt profile (N=2^15, r=8, p=3) ≈ 32 MiB per hash.
const SCRYPT = { N: 2 ** 15, r: 8, p: 3, keyLen: 64, saltLen: 16 };
const SCRYPT_MAXMEM = 128 * SCRYPT.N * SCRYPT.r * 2;

/** Hash a password as `scrypt$N$r$p$salt$hash` so parameters can be upgraded later. */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(SCRYPT.saltLen);
  const hash = await scrypt(password.normalize('NFKC'), salt, SCRYPT.keyLen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: SCRYPT_MAXMEM,
  });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

// Pre-computed hash used to equalise timing when the account does not exist.
let dummyHashPromise = null;
function dummyHash() {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(crypto.randomBytes(16).toString('hex'));
  return dummyHashPromise;
}

/** Constant-time password verification. Always performs a full hash computation. */
export async function verifyPassword(password, stored) {
  const target = typeof stored === 'string' && stored.startsWith('scrypt$') ? stored : await dummyHash();
  const [, N, r, p, saltB64, hashB64] = target.split('$');
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: 128 * Number(N) * Number(r) * 2,
  });
  const ok = crypto.timingSafeEqual(actual, expected);
  return ok && target === stored;
}

export function needsRehash(stored) {
  const [, N, r, p] = String(stored).split('$');
  return Number(N) !== SCRYPT.N || Number(r) !== SCRYPT.r || Number(p) !== SCRYPT.p;
}

/** 256-bit URL-safe random token. */
export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Tokens are stored only as SHA-256 digests, so a database leak does not leak live tokens. */
export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest();
}

export function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// Unambiguous alphabet: no 0/O, 1/I.
const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function bookingReference() {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (const b of bytes) out += REF_ALPHABET[b % REF_ALPHABET.length];
  return `PP-${out}`;
}

function ticketSignature(bookingId, reference) {
  return crypto
    .createHmac('sha256', config.security.ticketSigningSecret)
    .update(`ticket:v1:${bookingId}:${reference}`)
    .digest('base64url')
    .slice(0, 27);
}

/** Tamper-evident ticket payload encoded in the QR code. */
export function ticketCode(bookingId, reference) {
  return `PP1.${reference}.${ticketSignature(bookingId, reference)}`;
}

export function parseTicketCode(code) {
  const m = /^PP1\.(PP-[A-HJ-NP-Z2-9]{8})\.([A-Za-z0-9_-]{27})$/.exec(String(code).trim());
  if (!m) return null;
  return { reference: m[1], signature: m[2] };
}

export function verifyTicketSignature(bookingId, reference, signature) {
  return safeEqual(ticketSignature(bookingId, reference), signature);
}
