// Vercel serverless entry point: the whole Express API runs as a single function.
// vercel.json rewrites /api/* here; the static client is served by Vercel's CDN.
import { createApp } from '../server/src/app.js';

export default createApp();
