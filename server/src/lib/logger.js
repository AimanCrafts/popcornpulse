import pino from 'pino';
import config from '../config.js';

/**
 * Structured JSON logger. Credentials, cookies and tokens are redacted so they
 * can never end up in log storage.
 */
export const logger = pino({
  level: config.logLevel,
  base: { service: 'popcornpulse-api' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
      '*.password',
      '*.currentPassword',
      '*.newPassword',
      '*.token',
    ],
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export default logger;
