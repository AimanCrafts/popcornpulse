import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { formatLong } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { Alert, Field, Spinner } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { AlertIcon, CheckIcon, ScanIcon } from '../../components/common/Icons';

/**
 * Door check-in. Works with a USB/Bluetooth QR scanner (they type the code and
 * press Enter) or manual entry of the booking reference. The server verifies the
 * HMAC signature, so forged or edited codes are rejected and audited.
 */
export default function AdminCheckIn() {
  useDocumentTitle('Check-in · Back office');
  const [code, setCode] = useState('');
  const [history, setHistory] = useState([]);
  const inputRef = useRef(null);

  const mutation = useMutation({
    mutationFn: (value) => api.post('/admin/checkin', { code: value }).then((r) => r.data),
    onSuccess: (booking, value) => {
      setHistory((h) => [{ ok: true, code: value, booking, at: new Date() }, ...h].slice(0, 20));
      setCode('');
    },
    onError: (err, value) => {
      setHistory((h) => [{ ok: false, code: value, message: err.fieldErrors?.code || errorMessage(err), at: new Date() }, ...h].slice(0, 20));
      setCode('');
    },
    onSettled: () => inputRef.current?.focus(),
  });

  useEffect(() => inputRef.current?.focus(), []);

  const submit = (e) => {
    e.preventDefault();
    const value = code.trim();
    if (value.length >= 5 && !mutation.isPending) mutation.mutate(value);
  };

  const latest = history[0];

  return (
    <>
      <AdminHeader title="Check-in" subtitle="Scan a ticket QR code or type the booking reference. Doors open 2 hours before showtime." />
      <div className="admin-grid two">
        <section className="panel">
          <form onSubmit={submit} className="checkin-form">
            <Field label="Ticket code or booking reference" hint="e.g. PP1.PP-ABCD2345.… or PP-ABCD2345">
              {(a) => (
                <input
                  {...a}
                  ref={inputRef}
                  className="input input-lg mono"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={80}
                  placeholder="Scan or type…"
                />
              )}
            </Field>
            <button type="submit" className="btn btn-primary btn-block" disabled={mutation.isPending || code.trim().length < 5}>
              {mutation.isPending ? <Spinner size="sm" /> : <><ScanIcon size={18} /> Admit</>}
            </button>
          </form>
          {latest && (
            <div className={`checkin-result ${latest.ok ? 'ok' : 'bad'}`} role="status" aria-live="assertive">
              {latest.ok ? <CheckIcon size={40} /> : <AlertIcon size={40} />}
              {latest.ok ? (
                <div>
                  <strong>Admit {latest.booking.seats.length} {latest.booking.seats.length === 1 ? 'guest' : 'guests'}</strong>
                  <p>{latest.booking.showtime.movie.title} · {latest.booking.showtime.auditorium.name}</p>
                  <p>Seats {latest.booking.seats.map((s) => s.label).join(', ')}</p>
                  <p className="muted">{latest.booking.contact.name} · {latest.booking.reference}</p>
                  {latest.booking.concessions?.length > 0 && (
                    <p className="muted">Snacks: {latest.booking.concessions.map((c) => `${c.quantity}× ${c.name}`).join(', ')}</p>
                  )}
                </div>
              ) : (
                <div>
                  <strong>Do not admit</strong>
                  <p>{latest.message}</p>
                </div>
              )}
            </div>
          )}
        </section>
        <section className="panel">
          <h2 className="panel-title">This session</h2>
          {history.length === 0 ? (
            <Alert>Scans you make here are listed for quick reference. Every admission is also recorded in the audit log.</Alert>
          ) : (
            <ul className="checkin-history">
              {history.map((h, i) => (
                <li key={i} className={h.ok ? 'ok' : 'bad'}>
                  {h.ok ? <CheckIcon size={16} /> : <AlertIcon size={16} />}
                  <div>
                    <strong>{h.ok ? `${h.booking.reference} · ${h.booking.seats.map((s) => s.label).join(', ')}` : h.message}</strong>
                    <span className="muted small">
                      {h.ok ? `${h.booking.showtime.movie.title} · ${formatLong(h.booking.showtime.startsAt, h.booking.showtime.cinema.timezone)}` : h.code.slice(0, 24)}
                      {' · '}{h.at.toLocaleTimeString()}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
