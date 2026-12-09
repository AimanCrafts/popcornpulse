import config from '../config.js';
import { AppError } from '../lib/errors.js';

const PG_ERRORS = {
  '23505': [409, 'DUPLICATE', 'That record already exists.'],
  '23503': [409, 'IN_USE', 'This record is referenced by other data and cannot be changed or removed.'],
  '23514': [422, 'CONSTRAINT_VIOLATION', 'One or more values are out of the allowed range.'],
  '23P01': [409, 'SCHEDULE_CONFLICT', 'This conflicts with an existing schedule.'],
  '22P02': [400, 'BAD_REQUEST', 'Malformed value in request.'],
  '22001': [422, 'CONSTRAINT_VIOLATION', 'A value is too long.'],
  '40001': [503, 'RETRY', 'The system is busy. Please try again.'],
  '40P01': [503, 'RETRY', 'The system is busy. Please try again.'],
  '57014': [503, 'TIMEOUT', 'The request took too long. Please try again.'],
};

export function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.', requestId: req.id } });
}

export function errorHandler(err, req, res, _next) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong on our side. Please try again.';
  let details;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err?.type === 'entity.too.large') {
    [status, code, message] = [413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.'];
  } else if (err?.type === 'entity.parse.failed') {
    [status, code, message] = [400, 'BAD_JSON', 'Request body is not valid JSON.'];
  } else if (typeof err?.code === 'string' && PG_ERRORS[err.code]) {
    [status, code, message] = PG_ERRORS[err.code];
  }

  if (status >= 500) req.log?.error({ err }, 'Request failed');
  else req.log?.debug({ code, status }, 'Request rejected');

  if (res.headersSent) return;
  const body = { error: { code, message, requestId: req.id } };
  if (details !== undefined) body.error.details = details;
  if (status === 500 && config.env === 'development') body.error.debug = String(err?.message || err);
  res.status(status).json(body);
}
