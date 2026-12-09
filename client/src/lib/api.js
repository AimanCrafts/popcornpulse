// Thin fetch wrapper for the PopcornPulse API.
// - Cookies are same-origin (the dev server proxies /api), so credentials never cross origins.
// - Every state-changing request echoes the CSRF cookie in the X-CSRF-Token header.
const BASE = '/api/v1';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export class ApiError extends Error {
  constructor(status, error = {}) {
    super(error.message || `Request failed (${status})`);
    this.name = 'ApiError';
    this.status = status;
    this.code = error.code || 'UNKNOWN';
    this.details = error.details;
    this.requestId = error.requestId;
    this.fieldErrors = {};
    if (Array.isArray(error.details)) {
      for (const d of error.details) if (d.field && !this.fieldErrors[d.field]) this.fieldErrors[d.field] = d.message;
    }
  }
}

function readCsrfCookie() {
  const m = document.cookie.match(/(?:^|;\s*)(?:__Host-)?pp_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

let csrfRequest = null;
async function ensureCsrf(force = false) {
  if (!force && readCsrfCookie()) return readCsrfCookie();
  csrfRequest ||= fetch(`${BASE}/auth/csrf`, { credentials: 'same-origin' })
    .then((r) => r.json())
    .finally(() => {
      csrfRequest = null;
    });
  const body = await csrfRequest;
  return readCsrfCookie() || body?.data?.csrfToken;
}

function buildUrl(path, query) {
  const url = new URL(`${BASE}${path}`, window.location.origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') url.searchParams.set(k, String(v));
    }
  }
  return url.pathname + url.search;
}

async function request(method, path, { body, query, signal } = {}, retried = false) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (UNSAFE.has(method)) headers['X-CSRF-Token'] = await ensureCsrf();

  let res;
  try {
    res = await fetch(buildUrl(path, query), {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, { code: 'NETWORK', message: 'Cannot reach PopcornPulse right now. Check your connection and try again.' });
  }
  if (res.status === 204) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && json.error?.code === 'CSRF_FAILED' && !retried) {
      await ensureCsrf(true);
      return request(method, path, { body, query, signal }, true);
    }
    throw new ApiError(res.status, json.error);
  }
  return json;
}

export const api = {
  /** Returns `{ data, meta }`. */
  get: (path, query, opts) => request('GET', path, { query, ...opts }),
  post: (path, body = {}) => request('POST', path, { body }),
  put: (path, body = {}) => request('PUT', path, { body }),
  patch: (path, body = {}) => request('PATCH', path, { body }),
  del: (path, body) => request('DELETE', path, { body }),
};

export const apiUrl = (path) => `${BASE}${path}`;

export function errorMessage(err, fallback = 'Something went wrong. Please try again.') {
  return err instanceof ApiError ? err.message : fallback;
}
