import nodemailer from 'nodemailer';
import config from '../config.js';
import logger from './logger.js';

/** Messages captured in test mode (and inspectable in development). */
export const outbox = [];

let transport = null;
function getTransport() {
  if (transport) return transport;
  if (config.mail.smtpUrl) {
    transport = nodemailer.createTransport(config.mail.smtpUrl);
  } else {
    // No SMTP configured: capture the message and log it so local development works end-to-end.
    transport = {
      async sendMail(msg) {
        outbox.push(msg);
        if (outbox.length > 50) outbox.shift();
        if (!config.isTest) {
          logger.info({ to: msg.to, subject: msg.subject }, `[dev-mail] (SMTP_URL not set)\n${msg.text}`);
        }
        return { messageId: `dev-${Date.now()}` };
      },
    };
    if (config.isProd) logger.warn('SMTP_URL is not set: emails will only be logged, not delivered.');
  }
  return transport;
}

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Send an email built from plain-text paragraphs. HTML is derived with every
 * dynamic value escaped. Delivery errors are logged, never thrown, so a mail
 * outage cannot fail a booking that has already been committed.
 */
export async function sendMail({ to, subject, paragraphs, action }) {
  const lines = [...paragraphs];
  if (action) lines.push(`${action.label}: ${action.url}`);
  lines.push('', 'The PopcornPulse team');
  const text = lines.join('\n\n');

  const htmlParas = paragraphs.map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  const button = action
    ? `<p style="margin:22px 0"><a href="${escapeHtml(action.url)}" style="background:#ffb800;color:#111;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${escapeHtml(action.label)}</a></p>`
    : '';
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;background:#f4f4f7;padding:24px;color:#1b1b24">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
<h2 style="margin:0 0 18px;color:#111">PopcornPulse</h2>${htmlParas}${button}
<p style="color:#777;font-size:12px;margin-top:28px">You received this email because of activity on your PopcornPulse account.</p>
</div></body></html>`;

  try {
    await getTransport().sendMail({ from: config.mail.from, to, subject, text, html });
  } catch (err) {
    logger.error({ err, subject }, 'Email delivery failed');
  }
}
