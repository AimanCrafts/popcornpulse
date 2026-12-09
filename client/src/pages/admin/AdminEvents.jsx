import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { addDays, formatDateTime, formatLong, isoToZonedLocal, localDate, zonedToIso } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { useUI } from '../../context/UIContext';
import { Alert, EmptyState, ErrorState, Field, Modal, PageLoader, Spinner, StatusPill } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { CalendarIcon, DownloadIcon, EditIcon, PlusIcon, UsersIcon } from '../../components/common/Icons';
import { Meter } from '../../components/admin/Charts';

const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

function EventForm({ event, cinemas, movies, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const initialCinema = event?.cinema?.id || cinemas[0]?.id || '';
  const tzFor = (id) => cinemas.find((c) => c.id === id)?.timezone || browserTz;
  const [f, setF] = useState({
    title: event?.title || '', description: event?.description || '', movieId: event?.movie?.id || '', cinemaId: initialCinema,
    venue: event?.venue || '', host: event?.host || '', capacity: event?.capacity ?? 50, badge: event?.badge || '', bannerUrl: event?.bannerUrl || '',
    local: event ? isoToZonedLocal(event.startsAt, tzFor(initialCinema)) : `${addDays(localDate(tzFor(initialCinema)), 7)}T19:30`,
  });
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const tz = tzFor(f.cinemaId);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: f.title.trim(), description: f.description.trim(), movieId: f.movieId || null, cinemaId: f.cinemaId || null,
        venue: f.venue.trim(), host: f.host.trim(), capacity: Number(f.capacity), badge: f.badge.trim() || null,
        bannerUrl: f.bannerUrl.trim() || null, startsAt: zonedToIso(f.local, tz),
      };
      return event ? api.patch(`/admin/events/${event.id}`, body) : api.post('/admin/events', body);
    },
    onSuccess: () => {
      notify(event ? 'Event updated.' : 'Event published.');
      qc.invalidateQueries({ queryKey: ['admin', 'events'] });
      qc.invalidateQueries({ queryKey: ['events'] });
      onClose();
    },
  });
  const fe = save.error?.fieldErrors || {};
  return (
    <Modal title={event ? `Edit ${event.title}` : 'New community event'} size="lg" onClose={onClose} footer={
      <>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button type="submit" form="event-form" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? <Spinner size="sm" /> : 'Save'}</button>
      </>
    }>
      <form id="event-form" className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Title" error={fe.title}>{(a) => <input {...a} className="input" required minLength={3} maxLength={160} value={f.title} onChange={(e) => set({ title: e.target.value })} />}</Field>
        <Field label="Description" error={fe.description}>{(a) => <textarea {...a} className="input" rows={4} required maxLength={4000} value={f.description} onChange={(e) => set({ description: e.target.value })} />}</Field>
        <div className="form-row">
          <Field label="Cinema" error={fe.cinemaId}>
            {(a) => (
              <select {...a} className="input" value={f.cinemaId} onChange={(e) => set({ cinemaId: e.target.value })}>
                <option value="">Off-site / none</option>
                {cinemas.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
          </Field>
          <Field label="Related movie" error={fe.movieId}>
            {(a) => (
              <select {...a} className="input" value={f.movieId} onChange={(e) => set({ movieId: e.target.value })}>
                <option value="">None</option>
                {movies.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
            )}
          </Field>
        </div>
        <div className="form-row">
          <Field label="Venue / room" error={fe.venue}>{(a) => <input {...a} className="input" required maxLength={160} value={f.venue} onChange={(e) => set({ venue: e.target.value })} placeholder="Lobby lounge" />}</Field>
          <Field label="Host" error={fe.host}>{(a) => <input {...a} className="input" required maxLength={120} value={f.host} onChange={(e) => set({ host: e.target.value })} />}</Field>
        </div>
        <div className="form-row three">
          <Field label="Starts at" hint={`Local time (${tz})`} error={fe.startsAt}>{(a) => <input {...a} className="input" type="datetime-local" required value={f.local} onChange={(e) => set({ local: e.target.value })} />}</Field>
          <Field label="Capacity" error={fe.capacity}>{(a) => <input {...a} className="input" type="number" min={1} max={10000} required value={f.capacity} onChange={(e) => set({ capacity: e.target.value })} />}</Field>
          <Field label="Badge" error={fe.badge}>{(a) => <input {...a} className="input" maxLength={40} value={f.badge} onChange={(e) => set({ badge: e.target.value })} placeholder="Q&A" />}</Field>
        </div>
        <Field label="Banner image URL (https)" error={fe.bannerUrl}>{(a) => <input {...a} className="input" type="url" pattern="https://.*" value={f.bannerUrl} onChange={(e) => set({ bannerUrl: e.target.value })} />}</Field>
        {save.isError && <Alert type="error">{errorMessage(save.error)}</Alert>}
      </form>
    </Modal>
  );
}

function csvCell(v) {
  const s = String(v ?? '');
  // Neutralise spreadsheet formula injection and quote every cell.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function Attendees({ event, onClose }) {
  const q = useQuery({ queryKey: ['admin', 'attendees', event.id], queryFn: () => api.get(`/admin/events/${event.id}/attendees`).then((r) => r.data) });
  const download = () => {
    const rows = [['Name', 'Email', 'Party size', 'RSVP at'], ...q.data.map((a) => [a.name, a.email, a.partySize, a.rsvpAt])];
    const blob = new Blob([rows.map((r) => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${event.slug}-attendees.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Modal title={`Guest list · ${event.title}`} size="lg" onClose={onClose} footer={
      q.data?.length ? <button type="button" className="btn btn-secondary" onClick={download}><DownloadIcon size={16} /> Download CSV</button> : null
    }>
      {q.isLoading ? <PageLoader /> : q.isError ? <ErrorState error={q.error} /> : q.data.length === 0 ? <p className="muted">No RSVPs yet.</p> : (
        <table className="data-table compact">
          <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col" className="num">Party</th><th scope="col">RSVP</th></tr></thead>
          <tbody>{q.data.map((a) => <tr key={a.email}><td>{a.name}</td><td>{a.email}</td><td className="num">{a.partySize}</td><td>{formatDateTime(a.rsvpAt)}</td></tr>)}</tbody>
        </table>
      )}
    </Modal>
  );
}

function CancelEvent({ event, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => api.post(`/admin/events/${event.id}/cancel`, { reason: reason.trim() }),
    onSuccess: () => { notify('Event cancelled. Everyone who RSVPed has been emailed.'); qc.invalidateQueries({ queryKey: ['admin', 'events'] }); onClose(); },
  });
  return (
    <Modal title={`Cancel ${event.title}?`} size="sm" onClose={onClose} footer={
      <>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Keep event</button>
        <button type="submit" form="cancel-event" className="btn btn-danger" disabled={cancel.isPending || reason.trim().length < 3}>{cancel.isPending ? <Spinner size="sm" /> : 'Cancel event'}</button>
      </>
    }>
      <form id="cancel-event" onSubmit={(e) => { e.preventDefault(); cancel.mutate(); }}>
        <Field label="Reason (emailed to guests)" error={cancel.error?.fieldErrors?.reason}>
          {(a) => <input {...a} className="input" required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        {cancel.isError && <Alert type="error">{errorMessage(cancel.error)}</Alert>}
      </form>
    </Modal>
  );
}

export default function AdminEvents() {
  useDocumentTitle('Events · Back office');
  const q = useQuery({ queryKey: ['admin', 'events'], queryFn: () => api.get('/admin/events').then((r) => r.data) });
  const cinemas = useQuery({ queryKey: ['admin', 'cinemas'], queryFn: () => api.get('/admin/cinemas').then((r) => r.data) });
  const movies = useQuery({ queryKey: ['admin', 'movies', 'schedulable'], queryFn: () => api.get('/admin/movies', { pageSize: 100 }).then((r) => r.data) });
  const [editing, setEditing] = useState(undefined);
  const [guests, setGuests] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const ready = cinemas.data && movies.data;

  return (
    <>
      <AdminHeader title="Community events" subtitle="Watch parties, Q&As and premieres with RSVP capacity." actions={
        <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => setEditing(null)}><PlusIcon size={16} /> New event</button>
      } />
      {q.isLoading ? <PageLoader /> : q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.data.length === 0 ? (
        <EmptyState icon={CalendarIcon} title="No events yet" />
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th scope="col">Event</th><th scope="col">When</th><th scope="col">RSVPs</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {q.data.map((e) => {
                const past = new Date(e.startsAt) < new Date();
                return (
                  <tr key={e.id} className={past ? 'is-past' : ''}>
                    <td><strong>{e.title}</strong>{e.badge && <span className="tag">{e.badge}</span>}<div className="muted small">{e.venue}{e.cinema ? ` · ${e.cinema.name}` : ''} · hosted by {e.host}</div></td>
                    <td className="nowrap">{formatLong(e.startsAt, e.cinema?.timezone)}</td>
                    <td className="fill-cell"><Meter value={(e.rsvpCount / e.capacity) * 100} label="RSVP fill" /><span>{e.rsvpCount}/{e.capacity}</span></td>
                    <td><StatusPill status={e.status} />{past && e.status === 'scheduled' && <span className="tag">Past</span>}</td>
                    <td className="row-actions">
                      <button type="button" className="icon-btn" aria-label={`Guest list for ${e.title}`} onClick={() => setGuests(e)}><UsersIcon size={16} /></button>
                      {e.status === 'scheduled' && !past && (
                        <>
                          <button type="button" className="icon-btn" aria-label={`Edit ${e.title}`} disabled={!ready} onClick={() => setEditing(e)}><EditIcon size={16} /></button>
                          <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setCancelling(e)}>Cancel</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing !== undefined && ready && <EventForm event={editing} cinemas={cinemas.data} movies={movies.data.filter((m) => m.status !== 'archived')} onClose={() => setEditing(undefined)} />}
      {guests && <Attendees event={guests} onClose={() => setGuests(null)} />}
      {cancelling && <CancelEvent event={cancelling} onClose={() => setCancelling(null)} />}
    </>
  );
}
