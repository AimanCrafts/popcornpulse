import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { addDays, formatPlainDate, formatTime, localDate, money, zonedToIso } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { Alert, EmptyState, ErrorState, Field, Modal, PageLoader, Pagination, Spinner, StatusPill } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { ClockIcon, PlusIcon, SparklesIcon } from '../../components/common/Icons';
import { Meter } from '../../components/admin/Charts';

const centsToInput = (c) => (c === undefined || c === null ? '' : (c / 100).toFixed(2));
const inputToCents = (v) => Math.round(Number(v) * 100);

function PriceFields({ prices, onChange, errors = {} }) {
  return (
    <div className="form-row three">
      {['standard', 'premium', 'vip'].map((k) => (
        <Field key={k} label={`${k === 'vip' ? 'VIP' : k[0].toUpperCase() + k.slice(1)} price`} error={errors[`prices.${k}`]}>
          {(a) => (
            <input {...a} className="input" type="number" min="0" max="1000" step="0.01" required value={prices[k]} onChange={(e) => onChange({ ...prices, [k]: e.target.value })} />
          )}
        </Field>
      ))}
    </div>
  );
}

function CreateShowtime({ cinemas, movies, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const [cinemaId, setCinemaId] = useState(cinemas[0]?.id || '');
  const cinema = cinemas.find((c) => c.id === cinemaId);
  const auditoriums = (cinema?.auditoriums || []).filter((a) => a.isActive);
  const [form, setForm] = useState({
    movieId: movies[0]?.id || '',
    auditoriumId: '',
    local: `${addDays(localDate(cinema?.timezone || 'UTC'), 1)}T19:00`,
    language: 'English',
    subtitles: '',
    customPrices: false,
    prices: { standard: '12.50', premium: '15.50', vip: '22.00' },
  });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const auditoriumId = auditoriums.some((a) => a.id === form.auditoriumId) ? form.auditoriumId : auditoriums[0]?.id || '';

  const create = useMutation({
    mutationFn: () =>
      api.post('/admin/showtimes', {
        movieId: form.movieId,
        auditoriumId,
        startsAt: zonedToIso(form.local, cinema.timezone),
        language: form.language.trim(),
        subtitles: form.subtitles.trim() || null,
        ...(form.customPrices
          ? { prices: { standard: inputToCents(form.prices.standard), premium: inputToCents(form.prices.premium), vip: inputToCents(form.prices.vip) } }
          : {}),
      }),
    onSuccess: () => {
      notify('Showtime scheduled.');
      qc.invalidateQueries({ queryKey: ['admin', 'showtimes'] });
      onClose();
    },
  });
  const fe = create.error?.fieldErrors || {};

  return (
    <Modal
      title="Schedule a showtime"
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" form="create-showtime" className="btn btn-primary" disabled={create.isPending || !auditoriumId || !form.movieId}>
            {create.isPending ? <Spinner size="sm" /> : 'Schedule'}
          </button>
        </>
      }
    >
      <form id="create-showtime" className="form" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <Field label="Movie" error={fe.movieId}>
          {(a) => (
            <select {...a} className="input" value={form.movieId} onChange={(e) => set({ movieId: e.target.value })} required>
              {movies.map((m) => <option key={m.id} value={m.id}>{m.title} ({m.runtimeMinutes} min)</option>)}
            </select>
          )}
        </Field>
        <div className="form-row">
          <Field label="Cinema">
            {(a) => (
              <select {...a} className="input" value={cinemaId} onChange={(e) => setCinemaId(e.target.value)}>
                {cinemas.filter((c) => c.isActive).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
          </Field>
          <Field label="Auditorium" error={fe.auditoriumId}>
            {(a) => (
              <select {...a} className="input" value={auditoriumId} onChange={(e) => set({ auditoriumId: e.target.value })} required>
                {auditoriums.length === 0 && <option value="">No active auditoriums</option>}
                {auditoriums.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.format} · {x.seatCount} seats</option>)}
              </select>
            )}
          </Field>
        </div>
        <Field label="Starts at" hint={cinema ? `Local time at ${cinema.name} (${cinema.timezone}). Cleaning time of 20 minutes is added automatically.` : undefined} error={fe.startsAt}>
          {(a) => <input {...a} className="input" type="datetime-local" required value={form.local} onChange={(e) => set({ local: e.target.value })} />}
        </Field>
        <div className="form-row">
          <Field label="Language" error={fe.language}>
            {(a) => <input {...a} className="input" required maxLength={40} value={form.language} onChange={(e) => set({ language: e.target.value })} />}
          </Field>
          <Field label="Subtitles (optional)" error={fe.subtitles}>
            {(a) => <input {...a} className="input" maxLength={40} value={form.subtitles} onChange={(e) => set({ subtitles: e.target.value })} />}
          </Field>
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={form.customPrices} onChange={(e) => set({ customPrices: e.target.checked })} />
          <span>Set prices manually (otherwise format and time-of-day pricing is applied)</span>
        </label>
        {form.customPrices && <PriceFields prices={form.prices} onChange={(prices) => set({ prices })} errors={fe} />}
        {create.isError && <Alert type="error">{errorMessage(create.error)}</Alert>}
      </form>
    </Modal>
  );
}

function EditShowtime({ showtime, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const [language, setLanguage] = useState(showtime.language);
  const [subtitles, setSubtitles] = useState(showtime.subtitles || '');
  const [prices, setPrices] = useState({
    standard: centsToInput(showtime.prices.standard), premium: centsToInput(showtime.prices.premium), vip: centsToInput(showtime.prices.vip),
  });
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const done = (msg) => {
    notify(msg);
    qc.invalidateQueries({ queryKey: ['admin'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/admin/showtimes/${showtime.id}`, {
        language: language.trim(),
        subtitles: subtitles.trim() || null,
        prices: { standard: inputToCents(prices.standard), premium: inputToCents(prices.premium), vip: inputToCents(prices.vip) },
      }),
    onSuccess: () => done('Showtime updated. New prices apply to new bookings only.'),
  });
  const cancel = useMutation({
    mutationFn: () => api.post(`/admin/showtimes/${showtime.id}/cancel`, { reason: reason.trim() }),
    onSuccess: (res) => done(`Showtime cancelled. ${res.data.bookingsRefunded} booking(s) fully refunded and notified.`),
  });
  const tz = showtime.cinema.timezone;
  const editable = showtime.status === 'scheduled';

  return (
    <Modal title={`${showtime.movie.title}`} onClose={onClose} size="lg">
      <p className="muted">
        {formatPlainDate(localDate(tz, new Date(showtime.startsAt)), { weekday: 'long', month: 'long', day: 'numeric' })} at {formatTime(showtime.startsAt, tz)} ·{' '}
        {showtime.cinema.name} · {showtime.auditorium.name} ({showtime.format})
      </p>
      {!editable ? <Alert>This showtime was cancelled.</Alert> : (
        <>
          <form className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <div className="form-row">
              <Field label="Language">{(a) => <input {...a} className="input" required maxLength={40} value={language} onChange={(e) => setLanguage(e.target.value)} />}</Field>
              <Field label="Subtitles">{(a) => <input {...a} className="input" maxLength={40} value={subtitles} onChange={(e) => setSubtitles(e.target.value)} />}</Field>
            </div>
            <PriceFields prices={prices} onChange={setPrices} errors={save.error?.fieldErrors} />
            {save.isError && <Alert type="error">{errorMessage(save.error)}</Alert>}
            <div className="row-actions">
              <button type="submit" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? <Spinner size="sm" /> : 'Save changes'}</button>
            </div>
          </form>
          <div className="danger-zone">
            <h3>Cancel showtime</h3>
            <p className="muted small">Every confirmed booking is refunded in full (including fees) and the customer is emailed. This cannot be undone.</p>
            {!cancelling ? (
              <button type="button" className="btn btn-danger" onClick={() => setCancelling(true)}>Cancel this showtime…</button>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); cancel.mutate(); }}>
                <Field label="Reason (sent to customers)" error={cancel.error?.fieldErrors?.reason}>
                  {(a) => <input {...a} className="input" required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
                </Field>
                {cancel.isError && <Alert type="error">{errorMessage(cancel.error)}</Alert>}
                <div className="row-actions">
                  <button type="button" className="btn btn-ghost" onClick={() => setCancelling(false)}>Keep showtime</button>
                  <button type="submit" className="btn btn-danger" disabled={cancel.isPending || reason.trim().length < 3}>
                    {cancel.isPending ? <Spinner size="sm" /> : 'Cancel and refund everyone'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

export default function AdminShowtimes() {
  useDocumentTitle('Showtimes · Back office');
  const { isAdmin } = useAuth();
  const { notify } = useUI();
  const qc = useQueryClient();
  const cinemasQ = useQuery({ queryKey: ['admin', 'cinemas'], queryFn: () => api.get('/admin/cinemas').then((r) => r.data) });
  const moviesQ = useQuery({ queryKey: ['admin', 'movies', 'schedulable'], queryFn: () => api.get('/admin/movies', { pageSize: 100 }).then((r) => r.data) });
  const tz = cinemasQ.data?.find((c) => c.isActive)?.timezone || 'UTC';
  const [date, setDate] = useState('');
  const [cinemaId, setCinemaId] = useState('');
  const [movieId, setMovieId] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null);
  const effectiveDate = date || localDate(tz);

  const list = useQuery({
    queryKey: ['admin', 'showtimes', { effectiveDate, cinemaId, movieId, status, page }],
    queryFn: () => api.get('/admin/showtimes', { date: effectiveDate, cinemaId, movieId, status, page }),
    enabled: cinemasQ.isSuccess,
    placeholderData: (prev) => prev,
  });

  const generate = useMutation({
    mutationFn: () => api.post('/admin/showtimes/generate', { days: 7 }),
    onSuccess: (res) => {
      notify(res.data.created ? `${res.data.created} ${res.data.created === 1 ? 'showtime' : 'showtimes'} added for the next 7 days.` : 'The next 7 days are already fully scheduled.');
      qc.invalidateQueries({ queryKey: ['admin', 'showtimes'] });
    },
    onError: (err) => notify(errorMessage(err), { type: 'error' }),
  });

  const schedulable = useMemo(() => (moviesQ.data || []).filter((m) => m.status !== 'archived'), [moviesQ.data]);
  const reset = (fn) => (e) => { fn(e.target.value); setPage(1); };

  return (
    <>
      <AdminHeader
        title="Showtimes"
        subtitle="Overlapping showtimes in one auditorium are refused by the database."
        actions={isAdmin && (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => generate.mutate()} disabled={generate.isPending}>
              {generate.isPending ? <Spinner size="sm" /> : <><SparklesIcon size={16} /> Auto-fill next 7 days</>}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)} disabled={!cinemasQ.data || !schedulable.length}>
              <PlusIcon size={16} /> New showtime
            </button>
          </>
        )}
      />
      <div className="toolbar">
        <label>
          <span className="sr-only">Date</span>
          <input type="date" className="input" value={effectiveDate} onChange={reset(setDate)} />
        </label>
        <label>
          <span className="sr-only">Cinema</span>
          <select className="input" value={cinemaId} onChange={reset(setCinemaId)}>
            <option value="">All cinemas</option>
            {cinemasQ.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">Movie</span>
          <select className="input" value={movieId} onChange={reset(setMovieId)}>
            <option value="">All movies</option>
            {moviesQ.data?.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">Status</span>
          <select className="input" value={status} onChange={reset(setStatus)}>
            <option value="">Any status</option>
            <option value="scheduled">Scheduled</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
      </div>

      {list.isLoading || cinemasQ.isLoading ? <PageLoader /> : list.isError ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data || list.data.data.length === 0 ? (
        <EmptyState icon={ClockIcon} title="No showtimes on this day" />
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Time</th><th scope="col">Movie</th><th scope="col">Venue</th><th scope="col">Prices</th>
                  <th scope="col">Sold</th><th scope="col" className="num">Revenue</th><th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.data.data.map((s) => {
                  const sold = s.seatsTotal - s.seatsAvailable;
                  const pct = s.seatsTotal ? Math.round((sold / s.seatsTotal) * 100) : 0;
                  return (
                    <tr key={s.id}>
                      <td className="nowrap">{formatTime(s.startsAt, s.cinema.timezone)}–{formatTime(s.endsAt, s.cinema.timezone)}</td>
                      <td>
                        <button type="button" className="link-btn" onClick={() => setEditing(s)}>{s.movie.title}</button>
                        <div className="muted small">{s.language}{s.subtitles ? ` · ${s.subtitles} subs` : ''}</div>
                      </td>
                      <td>{s.cinema.name}<div className="muted small">{s.auditorium.name} · {s.format}</div></td>
                      <td className="small nowrap">{money(s.prices.standard)} / {money(s.prices.premium)} / {money(s.prices.vip)}</td>
                      <td className="fill-cell"><Meter value={pct} label="Occupancy" /><span>{sold}/{s.seatsTotal}</span></td>
                      <td className="num">{money(s.revenueCents)}</td>
                      <td><StatusPill status={s.status} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={list.data.meta.totalPages} onChange={setPage} />
        </>
      )}
      {creating && cinemasQ.data && <CreateShowtime cinemas={cinemasQ.data} movies={schedulable} onClose={() => setCreating(false)} />}
      {editing && (isAdmin ? <EditShowtime showtime={editing} onClose={() => setEditing(null)} /> : (
        <Modal title={editing.movie.title} onClose={() => setEditing(null)}>
          <p className="muted">Only administrators can change or cancel showtimes.</p>
        </Modal>
      ))}
    </>
  );
}
