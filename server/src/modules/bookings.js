import { Router } from 'express';
import { z } from 'zod';
import config from '../config.js';
import { query, withTransaction } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { bookingReference, ticketCode } from '../lib/crypto.js';
import { AppError, conflict, gone, notFound, validationError } from '../lib/errors.js';
import { formatMoney, formatShowtime } from '../lib/format.js';
import { buildIcs } from '../lib/ics.js';
import { sendMail } from '../lib/mailer.js';
import { DECLINE_MESSAGES, TEST_PAYMENT_TOKENS, paymentProvider } from '../lib/payments.js';
import { email, idParam, optionalText, phone, text, uuid, validate } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/security.js';
import { isShowtimeBookable, loadShowtime } from './catalog.js';

const router = Router();

const STAFF_ROLES = new Set(['staff', 'admin']);

// ---------------------------------------------------------------------------
// Shared helpers (also used by the account and admin modules)
// ---------------------------------------------------------------------------

/** Mark expired holds and release their seats. Optionally scoped to one showtime. */
export async function expireStaleHolds(db = { query }, showtimeId = null) {
  const { rows } = await db.query(
    `WITH expired AS (
       UPDATE bookings SET status = 'expired', hold_expires_at = NULL, cancellation_reason = 'hold_timeout'
        WHERE status = 'held' AND hold_expires_at <= now() AND ($1::uuid IS NULL OR showtime_id = $1)
        RETURNING id
     ), released AS (
       UPDATE booking_seats SET is_active = false WHERE booking_id IN (SELECT id FROM expired) RETURNING 1
     )
     SELECT count(*)::int AS n FROM expired`,
    [showtimeId],
  );
  return rows[0].n;
}

export async function loadBookingDetail(id, db = { query }) {
  const { rows } = await db.query(
    `SELECT b.*, u.email AS user_email, u.full_name AS user_name,
            (SELECT coalesce(json_agg(json_build_object(
                'id', s.id, 'label', s.row_label || s.seat_number, 'row', s.row_label, 'number', s.seat_number,
                'type', bs.seat_type, 'priceCents', bs.price_cents) ORDER BY s.row_label, s.seat_number), '[]')
               FROM booking_seats bs JOIN seats s ON s.id = bs.seat_id WHERE bs.booking_id = b.id) AS seats,
            (SELECT coalesce(json_agg(json_build_object(
                'concessionId', bc.concession_id, 'name', bc.name, 'quantity', bc.quantity,
                'unitPriceCents', bc.unit_price_cents) ORDER BY bc.name), '[]')
               FROM booking_concessions bc WHERE bc.booking_id = b.id) AS concessions,
            (SELECT coalesce(json_agg(json_build_object(
                'kind', p.kind, 'status', p.status, 'amountCents', p.amount_cents, 'createdAt', p.created_at,
                'failureReason', p.failure_reason) ORDER BY p.created_at), '[]')
               FROM payments p WHERE p.booking_id = b.id) AS payments
       FROM bookings b LEFT JOIN users u ON u.id = b.user_id
      WHERE b.id = $1`,
    [id],
  );
  if (!rows.length) return null;
  const b = rows[0];
  const showtime = await loadShowtime(b.showtime_id, db);
  return { row: b, showtime };
}

function cancellationDeadline(showtime) {
  return new Date(new Date(showtime.startsAt).getTime() - config.booking.cancellationCutoffHours * 3600_000);
}

export function serializeBooking({ row: b, showtime }, { includeTicket = false, viewerRole = 'customer' } = {}) {
  const deadline = cancellationDeadline(showtime);
  const canCancel = b.status === 'confirmed' && !b.checked_in_at && deadline > new Date();
  const out = {
    id: b.id,
    reference: b.reference,
    status: b.status,
    holdExpiresAt: b.status === 'held' ? b.hold_expires_at : null,
    contact: { name: b.contact_name, email: b.contact_email, phone: b.contact_phone },
    seats: b.seats,
    concessions: b.concessions,
    amounts: {
      ticketsCents: b.tickets_cents,
      concessionsCents: b.concessions_cents,
      feesCents: b.fees_cents,
      totalCents: b.total_cents,
      refundedCents: b.refunded_cents,
      currency: b.currency,
    },
    showtime,
    confirmedAt: b.confirmed_at,
    cancelledAt: b.cancelled_at,
    cancellationReason: b.status === 'cancelled' ? b.cancellation_reason : null,
    checkedInAt: b.checked_in_at,
    createdAt: b.created_at,
    cancellation: {
      allowed: canCancel,
      deadline: deadline.toISOString(),
      refundCents: Math.max(0, b.total_cents - b.fees_cents),
    },
    payments: b.payments,
  };
  if (includeTicket && b.status === 'confirmed') out.ticketCode = ticketCode(b.id, b.reference);
  if (STAFF_ROLES.has(viewerRole)) out.customer = b.user_id ? { id: b.user_id, email: b.user_email, name: b.user_name } : null;
  return out;
}

/** Fetch a booking the viewer may see. Customers can only see their own; others get 404 (no ID probing). */
async function getAuthorizedBooking(req, id) {
  const detail = await loadBookingDetail(id);
  if (!detail) throw notFound('Booking not found.');
  const isOwner = detail.row.user_id === req.user.id;
  if (!isOwner && !STAFF_ROLES.has(req.user.role)) throw notFound('Booking not found.');
  return { detail, isOwner };
}

function priceForSeat(showtime, seatType) {
  return showtime.prices[seatType] ?? showtime.prices.standard;
}

async function recalcTotals(db, bookingId) {
  await db.query(
    `UPDATE bookings b SET
        tickets_cents = t.tickets, concessions_cents = t.conc, fees_cents = t.fees,
        total_cents = t.tickets + t.conc + t.fees
       FROM (
         SELECT coalesce((SELECT sum(price_cents) FROM booking_seats WHERE booking_id = $1), 0)::int AS tickets,
                coalesce((SELECT sum(quantity * unit_price_cents) FROM booking_concessions WHERE booking_id = $1), 0)::int AS conc,
                (SELECT count(*) FROM booking_seats WHERE booking_id = $1)::int * $2 AS fees
       ) t
      WHERE b.id = $1`,
    [bookingId, config.booking.feeCentsPerTicket],
  );
}

async function releaseSeats(db, bookingId) {
  await db.query('UPDATE booking_seats SET is_active = false WHERE booking_id = $1', [bookingId]);
}

/**
 * Cancel a confirmed booking and refund it. Used by customers (fees retained)
 * and by staff/showtime cancellation (full refund).
 */
export async function cancelConfirmedBooking(db, bookingId, { reason, fullRefund }) {
  const { rows } = await db.query(
    `SELECT b.id, b.status, b.total_cents, b.fees_cents, b.currency, b.checked_in_at,
            (SELECT provider_ref FROM payments p WHERE p.booking_id = b.id AND p.kind = 'charge' AND p.status = 'succeeded'
              ORDER BY created_at DESC LIMIT 1) AS charge_ref
       FROM bookings b WHERE b.id = $1 FOR UPDATE`,
    [bookingId],
  );
  const b = rows[0];
  if (!b || b.status !== 'confirmed') throw conflict('NOT_CANCELLABLE', 'Only confirmed bookings can be cancelled.');
  const refundCents = fullRefund ? b.total_cents : Math.max(0, b.total_cents - b.fees_cents);
  if (refundCents > 0) {
    const refund = await paymentProvider().refund({ chargeRef: b.charge_ref, amountCents: refundCents, currency: b.currency });
    await db.query(
      `INSERT INTO payments (booking_id, provider, provider_ref, kind, amount_cents, currency, status)
       VALUES ($1, $2, $3, 'refund', $4, $5, 'succeeded')`,
      [b.id, paymentProvider().name, refund.providerRef, refundCents, b.currency],
    );
  }
  await db.query(
    `UPDATE bookings SET status = 'cancelled', cancelled_at = now(), cancellation_reason = $2, refunded_cents = $3
      WHERE id = $1`,
    [b.id, reason, refundCents],
  );
  await releaseSeats(db, b.id);
  return refundCents;
}

export function sendCancellationEmail(detail, refundCents, reason) {
  const b = detail.row;
  const st = detail.showtime;
  return sendMail({
    to: b.contact_email,
    subject: `Booking ${b.reference} cancelled — ${st.movie.title}`,
    paragraphs: [
      `Hi ${b.contact_name},`,
      `Your booking ${b.reference} for ${st.movie.title} on ${formatShowtime(st.startsAt, st.cinema.timezone)} at ${st.cinema.name} has been cancelled.`,
      reason ? `Reason: ${reason}` : null,
      refundCents > 0
        ? `A refund of ${formatMoney(refundCents, b.currency)} has been issued to your original payment method. It can take 5–10 business days to appear.`
        : 'No refund was due for this booking.',
    ].filter(Boolean),
    action: { label: 'View booking', url: `${config.appOrigin}/bookings/${b.id}` },
  });
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
router.use(requireAuth);

const holdSchema = z.object({
  showtimeId: uuid,
  seatIds: z
    .array(uuid)
    .min(1, 'Select at least one seat.')
    .max(config.booking.maxSeats, `You can book up to ${config.booking.maxSeats} seats at once.`)
    .refine((a) => new Set(a).size === a.length, 'Duplicate seats selected.'),
});

/** Step 1: place a time-limited hold on the selected seats. */
router.post('/', writeLimiter, validate({ body: holdSchema }), async (req, res) => {
  const { showtimeId, seatIds } = req.valid.body;

  const bookingId = await withTransaction(async (db) => {
    // Serialise seat claims per showtime; concurrent customers queue here briefly.
    const locked = await db.query(`SELECT id FROM showtimes WHERE id = $1 FOR NO KEY UPDATE`, [showtimeId]);
    if (!locked.rowCount) throw notFound('Showtime not found.');
    const showtime = await loadShowtime(showtimeId, db);
    if (!isShowtimeBookable(showtime)) throw conflict('SHOWTIME_CLOSED', 'This showtime is no longer available for booking.');

    await expireStaleHolds(db, showtimeId);
    // A customer has at most one open hold per showtime: starting over replaces it.
    await db.query(
      `WITH replaced AS (
         UPDATE bookings SET status = 'expired', hold_expires_at = NULL, cancellation_reason = 'replaced'
          WHERE showtime_id = $1 AND user_id = $2 AND status = 'held' RETURNING id)
       UPDATE booking_seats SET is_active = false WHERE booking_id IN (SELECT id FROM replaced)`,
      [showtimeId, req.user.id],
    );

    const seats = await db.query(
      `SELECT s.id, s.seat_type FROM seats s
        WHERE s.id = ANY($1::uuid[]) AND s.is_active AND s.auditorium_id = $2`,
      [seatIds, showtime.auditorium.id],
    );
    if (seats.rowCount !== seatIds.length) throw validationError([{ field: 'seatIds', message: 'One or more seats are not part of this auditorium.' }]);

    const taken = await db.query(
      'SELECT seat_id FROM booking_seats WHERE showtime_id = $1 AND seat_id = ANY($2::uuid[]) AND is_active',
      [showtimeId, seatIds],
    );
    if (taken.rowCount) {
      throw conflict('SEATS_UNAVAILABLE', 'Sorry, some of those seats were just taken. Please choose different seats.', {
        seatIds: taken.rows.map((r) => r.seat_id),
      });
    }

    let booking;
    for (let attempt = 0; attempt < 5 && !booking; attempt++) {
      const ins = await db.query(
        `INSERT INTO bookings (reference, user_id, showtime_id, status, hold_expires_at, currency, contact_name, contact_email, contact_phone)
         VALUES ($1, $2, $3, 'held', now() + make_interval(mins => $4), $5, $6, $7, $8)
         ON CONFLICT (reference) DO NOTHING
         RETURNING id`,
        [bookingReference(), req.user.id, showtimeId, config.booking.holdMinutes, config.booking.currency, req.user.fullName, req.user.email, req.user.phone],
      );
      booking = ins.rows[0];
    }
    if (!booking) throw new Error('Could not allocate a booking reference');

    const types = seats.rows.map((s) => s.seat_type);
    await db.query(
      `INSERT INTO booking_seats (booking_id, showtime_id, seat_id, seat_type, price_cents)
       SELECT $1, $2, x.seat_id, x.seat_type, x.price
         FROM unnest($3::uuid[], $4::text[], $5::int[]) AS x(seat_id, seat_type, price)`,
      [booking.id, showtimeId, seats.rows.map((s) => s.id), types, types.map((t) => priceForSeat(showtime, t))],
    );
    await recalcTotals(db, booking.id);
    return booking.id;
  });

  await audit(req, 'booking.hold', { entityType: 'booking', entityId: bookingId, metadata: { seats: seatIds.length } });
  const detail = await loadBookingDetail(bookingId);
  res.status(201).json({ data: serializeBooking(detail) });
});

router.get('/:id', validate({ params: idParam }), async (req, res) => {
  const { detail, isOwner } = await getAuthorizedBooking(req, req.valid.params.id);
  res.json({ data: serializeBooking(detail, { includeTicket: isOwner, viewerRole: req.user.role }) });
});

/** Load a hold that belongs to the user, locked for update. Returns {row} or throws. */
async function lockOwnHold(db, bookingId, userId) {
  const { rows } = await db.query(
    `SELECT id, status, user_id, showtime_id, hold_expires_at, hold_expires_at <= now() AS expired
       FROM bookings WHERE id = $1 FOR UPDATE`,
    [bookingId],
  );
  const b = rows[0];
  if (!b || b.user_id !== userId) throw notFound('Booking not found.');
  return b;
}

const concessionsSchema = z.object({
  items: z
    .array(z.object({ concessionId: uuid, quantity: z.number().int().min(1).max(20) }))
    .max(20)
    .refine((a) => new Set(a.map((i) => i.concessionId)).size === a.length, 'Each item can only appear once.'),
});

/** Step 2 (optional): attach concessions to a held booking. Prices come from the database, never the client. */
router.put('/:id/concessions', writeLimiter, validate({ params: idParam, body: concessionsSchema }), async (req, res) => {
  const { id } = req.valid.params;
  const { items } = req.valid.body;
  await withTransaction(async (db) => {
    const b = await lockOwnHold(db, id, req.user.id);
    if (b.status !== 'held' || b.expired) throw gone('HOLD_EXPIRED', 'Your seat hold has expired. Please select your seats again.');
    await db.query('DELETE FROM booking_concessions WHERE booking_id = $1', [id]);
    if (items.length) {
      const ids = items.map((i) => i.concessionId);
      const found = await db.query('SELECT id, name, price_cents FROM concessions WHERE id = ANY($1::uuid[]) AND is_available', [ids]);
      if (found.rowCount !== ids.length) throw validationError([{ field: 'items', message: 'One or more items are unavailable.' }]);
      const byId = new Map(found.rows.map((r) => [r.id, r]));
      await db.query(
        `INSERT INTO booking_concessions (booking_id, concession_id, name, quantity, unit_price_cents)
         SELECT $1, x.cid, x.name, x.qty, x.price
           FROM unnest($2::uuid[], $3::text[], $4::int[], $5::int[]) AS x(cid, name, qty, price)`,
        [id, ids, ids.map((c) => byId.get(c).name), items.map((i) => i.quantity), ids.map((c) => byId.get(c).price_cents)],
      );
    }
    await recalcTotals(db, id);
  });
  const detail = await loadBookingDetail(id);
  res.json({ data: serializeBooking(detail) });
});

const checkoutSchema = z.object({
  contact: z.object({ name: text(1, 80), email, phone: phone.optional() }),
  paymentToken: z.enum(TEST_PAYMENT_TOKENS, { error: 'Choose a payment method.' }),
});

/**
 * Step 3: pay and confirm. Idempotent: repeating the request for an already
 * confirmed booking returns it without charging again.
 */
router.post('/:id/checkout', writeLimiter, validate({ params: idParam, body: checkoutSchema }), async (req, res) => {
  const { id } = req.valid.params;
  const { contact, paymentToken } = req.valid.body;

  const outcome = await withTransaction(async (db) => {
    const b = await lockOwnHold(db, id, req.user.id);
    if (b.status === 'confirmed') return { kind: 'already' };
    if (b.status !== 'held') return { kind: 'expired' };
    if (b.expired) {
      await db.query(`UPDATE bookings SET status = 'expired', hold_expires_at = NULL, cancellation_reason = 'hold_timeout' WHERE id = $1`, [id]);
      await releaseSeats(db, id);
      return { kind: 'expired' };
    }
    const showtime = await loadShowtime(b.showtime_id, db);
    if (!isShowtimeBookable(showtime)) throw conflict('SHOWTIME_CLOSED', 'This showtime is no longer available for booking.');

    const totals = await db.query('SELECT total_cents, currency FROM bookings WHERE id = $1', [id]);
    const { total_cents: amountCents, currency } = totals.rows[0];
    const provider = paymentProvider();
    const charge = await provider.charge({ amountCents, currency, paymentToken, bookingId: id });

    await db.query(
      `INSERT INTO payments (booking_id, provider, provider_ref, kind, amount_cents, currency, status, failure_reason)
       VALUES ($1, $2, $3, 'charge', $4, $5, $6, $7)`,
      [id, provider.name, charge.providerRef, amountCents, currency, charge.ok ? 'succeeded' : 'failed', charge.failureReason || null],
    );
    if (!charge.ok) return { kind: 'declined', reason: charge.failureReason };

    await db.query(
      `UPDATE bookings SET status = 'confirmed', confirmed_at = now(), hold_expires_at = NULL,
              contact_name = $2, contact_email = $3, contact_phone = $4
        WHERE id = $1`,
      [id, contact.name, contact.email, contact.phone ?? null],
    );
    return { kind: 'confirmed' };
  });

  if (outcome.kind === 'expired') throw gone('HOLD_EXPIRED', 'Your seat hold has expired. Please select your seats again.');
  if (outcome.kind === 'declined') {
    await audit(req, 'booking.payment_declined', { entityType: 'booking', entityId: id, metadata: { reason: outcome.reason } });
    throw new AppError(402, 'PAYMENT_DECLINED', DECLINE_MESSAGES[outcome.reason] || DECLINE_MESSAGES.invalid_payment_method);
  }

  const detail = await loadBookingDetail(id);
  if (outcome.kind === 'confirmed') {
    await audit(req, 'booking.confirmed', { entityType: 'booking', entityId: id, metadata: { totalCents: detail.row.total_cents } });
    const st = detail.showtime;
    const b = detail.row;
    sendMail({
      to: b.contact_email,
      subject: `Your tickets for ${st.movie.title} — ${b.reference}`,
      paragraphs: [
        `Hi ${b.contact_name},`,
        `You're all set! Here are your booking details:`,
        [
          `Movie: ${st.movie.title} (${st.format})`,
          `When: ${formatShowtime(st.startsAt, st.cinema.timezone)}`,
          `Where: ${st.cinema.name}, ${st.auditorium.name} — ${st.cinema.addressLine}, ${st.cinema.city}`,
          `Seats: ${b.seats.map((s) => s.label).join(', ')}`,
          b.concessions.length ? `Concessions: ${b.concessions.map((c) => `${c.quantity}× ${c.name}`).join(', ')}` : null,
          `Total paid: ${formatMoney(b.total_cents, b.currency)}`,
          `Booking reference: ${b.reference}`,
        ]
          .filter(Boolean)
          .join('\n'),
        'Show the QR code from your booking page at the entrance. Please arrive 15 minutes early.',
        `Free cancellation until ${config.booking.cancellationCutoffHours} hours before the show (booking fees are non-refundable).`,
      ],
      action: { label: 'View your tickets', url: `${config.appOrigin}/bookings/${b.id}` },
    });
  }
  res.json({ data: serializeBooking(detail, { includeTicket: true, viewerRole: req.user.role }) });
});

/** Abandon a hold so the seats return to sale immediately. */
router.delete('/:id/hold', writeLimiter, validate({ params: idParam }), async (req, res) => {
  const { id } = req.valid.params;
  await withTransaction(async (db) => {
    const b = await lockOwnHold(db, id, req.user.id);
    if (b.status !== 'held') return;
    await db.query(`UPDATE bookings SET status = 'expired', hold_expires_at = NULL, cancellation_reason = 'released' WHERE id = $1`, [id]);
    await releaseSeats(db, id);
  });
  res.status(204).end();
});

const cancelSchema = z.object({ reason: optionalText(300) });

router.post('/:id/cancel', writeLimiter, validate({ params: idParam, body: cancelSchema }), async (req, res) => {
  const { id } = req.valid.params;
  const refundCents = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `SELECT b.user_id, b.status, b.checked_in_at, st.starts_at
         FROM bookings b JOIN showtimes st ON st.id = b.showtime_id WHERE b.id = $1 FOR UPDATE OF b`,
      [id],
    );
    const b = rows[0];
    if (!b || b.user_id !== req.user.id) throw notFound('Booking not found.');
    if (b.status !== 'confirmed') throw conflict('NOT_CANCELLABLE', 'Only confirmed bookings can be cancelled.');
    if (b.checked_in_at) throw conflict('NOT_CANCELLABLE', 'Tickets that have already been used cannot be cancelled.');
    const deadline = new Date(b.starts_at).getTime() - config.booking.cancellationCutoffHours * 3600_000;
    if (Date.now() > deadline) {
      throw conflict('CANCELLATION_WINDOW_CLOSED', `Online cancellation closes ${config.booking.cancellationCutoffHours} hours before the showtime.`);
    }
    return cancelConfirmedBooking(db, id, { reason: req.valid.body.reason || 'Cancelled by customer', fullRefund: false });
  });
  await audit(req, 'booking.cancelled', { entityType: 'booking', entityId: id, metadata: { refundCents } });
  const detail = await loadBookingDetail(id);
  sendCancellationEmail(detail, refundCents, null);
  res.json({ data: serializeBooking(detail, { viewerRole: req.user.role }) });
});

router.get('/:id/calendar.ics', validate({ params: idParam }), async (req, res) => {
  const { detail, isOwner } = await getAuthorizedBooking(req, req.valid.params.id);
  if (!isOwner || detail.row.status !== 'confirmed') throw notFound('Booking not found.');
  const st = detail.showtime;
  const b = detail.row;
  const ics = buildIcs({
    uid: `${b.id}@popcornpulse`,
    start: st.startsAt,
    end: st.endsAt,
    summary: `${st.movie.title} (${st.format})`,
    location: `${st.cinema.name}, ${st.auditorium.name}, ${st.cinema.addressLine}, ${st.cinema.city}`,
    description: `Booking ${b.reference} — seats ${b.seats.map((s) => s.label).join(', ')}`,
    url: `${config.appOrigin}/bookings/${b.id}`,
  });
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="popcornpulse-${b.reference}.ics"`);
  res.send(ics);
});

export default router;
