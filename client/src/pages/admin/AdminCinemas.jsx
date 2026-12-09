import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { SEAT_TYPE_LABELS } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { useUI } from '../../context/UIContext';
import { Alert, EmptyState, ErrorState, Field, Modal, PageLoader, Spinner } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import SeatMap from '../../components/booking/SeatMap';
import { BuildingIcon, EditIcon, GridIcon, PlusIcon } from '../../components/common/Icons';

const FALLBACK_FORMATS = ['Standard', 'IMAX', 'Dolby Cinema', '4DX', 'ScreenX'];

/** Client-side mirror of server/src/services/layout.js, used only for the live preview. */
function previewSeats(l) {
  const rows = Number(l.rows) || 0;
  const per = Number(l.seatsPerRow) || 0;
  const vipRows = Number(l.vipRows) || 0;
  const premiumRows = Number(l.premiumRows) || 0;
  const accessible = Number(l.accessibleSeats) || 0;
  if (rows < 2 || per < 2 || rows > 26 || per > 40) return [];
  const aisles = [...new Set(l.aisleAfter)].filter((n) => n > 0 && n < per).sort((a, b) => a - b);
  const vipStart = rows - vipRows;
  const premiumStart = vipStart - premiumRows;
  const seats = [];
  for (let r = 0; r < rows; r++) {
    const type = r >= vipStart ? 'vip' : r >= premiumStart ? 'premium' : 'standard';
    const gridRow = r + 1 + (vipRows > 0 && r >= vipStart ? 1 : 0);
    const label = String.fromCharCode(65 + r);
    for (let n = 1; n <= per; n++) {
      const half = Math.ceil(accessible / 2);
      const acc = r === 0 && accessible > 0 && (n <= half || n > per - (accessible - half));
      seats.push({ id: `${r}-${n}`, row: label, number: n, label: `${label}${n}`, type: acc ? 'accessible' : type, gridRow, gridCol: n + aisles.filter((a) => a < n).length, status: 'available' });
    }
  }
  return seats;
}

const parseAisles = (s) => s.split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);

function LayoutFields({ layout, onChange, errors = {} }) {
  const set = (patch) => onChange({ ...layout, ...patch });
  const num = (key, label, min, max) => (
    <Field label={label} error={errors[`layout.${key}`]}>
      {(a) => <input {...a} className="input" type="number" min={min} max={max} required value={layout[key]} onChange={(e) => set({ [key]: e.target.value })} />}
    </Field>
  );
  const seats = useMemo(() => previewSeats({ ...layout, aisleAfter: parseAisles(layout.aisles) }), [layout]);
  const cols = Math.max(0, ...seats.map((s) => s.gridCol));
  return (
    <>
      <div className="form-row three">
        {num('rows', 'Rows', 2, 26)}
        {num('seatsPerRow', 'Seats per row', 2, 40)}
        <Field label="Aisle after seat #" hint="Comma separated, up to 4." error={errors['layout.aisleAfter']}>
          {(a) => <input {...a} className="input" value={layout.aisles} onChange={(e) => set({ aisles: e.target.value })} placeholder="e.g. 4, 12" />}
        </Field>
      </div>
      <div className="form-row three">
        {num('premiumRows', 'Premium rows', 0, 26)}
        {num('vipRows', 'VIP recliner rows (back)', 0, 26)}
        {num('accessibleSeats', 'Wheelchair spaces (row A)', 0, 8)}
      </div>
      {errors['layout.premiumRows'] && <Alert type="error">{errors['layout.premiumRows']}</Alert>}
      <div className="layout-preview">
        <p className="muted small">Preview · {seats.length} seats</p>
        {seats.length > 0 && <SeatMap seats={seats} gridCols={cols} readOnly />}
      </div>
    </>
  );
}

const toLayout = (l) => ({
  rows: Number(l.rows),
  seatsPerRow: Number(l.seatsPerRow),
  aisleAfter: parseAisles(l.aisles),
  premiumRows: Number(l.premiumRows),
  vipRows: Number(l.vipRows),
  accessibleSeats: Number(l.accessibleSeats),
});
const DEFAULT_LAYOUT = { rows: 10, seatsPerRow: 14, aisles: '4, 10', premiumRows: 3, vipRows: 2, accessibleSeats: 2 };

function CinemaForm({ cinema, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: cinema?.name || '', addressLine: cinema?.addressLine || '', city: cinema?.city || '',
    timezone: cinema?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone, phone: cinema?.phone || '', isActive: cinema?.isActive ?? true,
  });
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), addressLine: f.addressLine.trim(), city: f.city.trim(), timezone: f.timezone.trim(), phone: f.phone.trim() || null, isActive: f.isActive };
      return cinema ? api.patch(`/admin/cinemas/${cinema.id}`, body) : api.post('/admin/cinemas', body);
    },
    onSuccess: () => {
      notify(cinema ? 'Cinema updated.' : 'Cinema added. Now add an auditorium.');
      qc.invalidateQueries({ queryKey: ['admin', 'cinemas'] });
      qc.invalidateQueries({ queryKey: ['cinemas'] });
      onClose();
    },
  });
  const fe = save.error?.fieldErrors || {};
  return (
    <Modal title={cinema ? `Edit ${cinema.name}` : 'Add a cinema'} onClose={onClose} footer={
      <>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button type="submit" form="cinema-form" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? <Spinner size="sm" /> : 'Save'}</button>
      </>
    }>
      <form id="cinema-form" className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Name" error={fe.name}>{(a) => <input {...a} className="input" required maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
        <Field label="Street address" error={fe.addressLine}>{(a) => <input {...a} className="input" required maxLength={200} value={f.addressLine} onChange={(e) => set({ addressLine: e.target.value })} />}</Field>
        <div className="form-row">
          <Field label="City" error={fe.city}>{(a) => <input {...a} className="input" required maxLength={100} value={f.city} onChange={(e) => set({ city: e.target.value })} />}</Field>
          <Field label="Phone" error={fe.phone}>{(a) => <input {...a} className="input" type="tel" maxLength={20} value={f.phone} onChange={(e) => set({ phone: e.target.value })} />}</Field>
        </div>
        <Field label="Time zone" hint="IANA name, e.g. America/New_York. Showtimes are shown in this zone." error={fe.timezone}>
          {(a) => <input {...a} className="input" required maxLength={64} value={f.timezone} onChange={(e) => set({ timezone: e.target.value })} />}
        </Field>
        <label className="checkbox"><input type="checkbox" checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} /><span>Open (listed publicly and schedulable)</span></label>
        {save.isError && <Alert type="error">{errorMessage(save.error)}</Alert>}
      </form>
    </Modal>
  );
}

function AuditoriumForm({ cinema, formats, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [format, setFormat] = useState(formats[0]);
  const [layout, setLayout] = useState(DEFAULT_LAYOUT);
  const save = useMutation({
    mutationFn: () => api.post(`/admin/cinemas/${cinema.id}/auditoriums`, { name: name.trim(), format, layout: toLayout(layout) }),
    onSuccess: () => {
      notify('Auditorium created with its seats.');
      qc.invalidateQueries({ queryKey: ['admin', 'cinemas'] });
      onClose();
    },
  });
  const fe = save.error?.fieldErrors || {};
  return (
    <Modal title={`New auditorium · ${cinema.name}`} size="xl" onClose={onClose} footer={
      <>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button type="submit" form="aud-form" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? <Spinner size="sm" /> : 'Create auditorium'}</button>
      </>
    }>
      <form id="aud-form" className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="form-row">
          <Field label="Name" error={fe.name}>{(a) => <input {...a} className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Screen 4" />}</Field>
          <Field label="Format" error={fe.format}>{(a) => <select {...a} className="input" value={format} onChange={(e) => setFormat(e.target.value)}>{formats.map((x) => <option key={x}>{x}</option>)}</select>}</Field>
        </div>
        <LayoutFields layout={layout} onChange={setLayout} errors={fe} />
        {save.isError && <Alert type="error">{errorMessage(save.error)}</Alert>}
      </form>
    </Modal>
  );
}

function SeatEditor({ auditorium, formats, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const [selected, setSelected] = useState(null);
  const [name, setName] = useState(auditorium.name);
  const [format, setFormat] = useState(auditorium.format);
  const [relayout, setRelayout] = useState(false);
  const [layout, setLayout] = useState(DEFAULT_LAYOUT);
  const seatsQ = useQuery({ queryKey: ['admin', 'aud-seats', auditorium.id], queryFn: () => api.get(`/admin/auditoriums/${auditorium.id}/seats`).then((r) => r.data) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['admin', 'aud-seats', auditorium.id] });
    qc.invalidateQueries({ queryKey: ['admin', 'cinemas'] });
  };
  const patchSeat = useMutation({
    mutationFn: ({ id, ...body }) => api.patch(`/admin/seats/${id}`, body),
    onSuccess: () => { refresh(); setSelected(null); notify('Seat updated.'); },
    onError: (e) => notify(errorMessage(e), { type: 'error' }),
  });
  const patchAud = useMutation({
    mutationFn: (body) => api.patch(`/admin/auditoriums/${auditorium.id}`, body),
    onSuccess: () => { refresh(); notify('Auditorium updated.'); },
    onError: (e) => notify(errorMessage(e), { type: 'error' }),
  });
  const replace = useMutation({
    mutationFn: () => api.put(`/admin/auditoriums/${auditorium.id}/layout`, { layout: toLayout(layout) }),
    onSuccess: () => { refresh(); setRelayout(false); notify('Seat layout replaced.'); },
  });
  const seats = seatsQ.data || [];
  const cols = Math.max(0, ...seats.map((s) => s.gridCol));
  const sel = seats.find((s) => s.id === selected);

  return (
    <Modal title={`${auditorium.name} · seats`} size="xl" onClose={onClose}>
      <form className="form-row inline-form" onSubmit={(e) => { e.preventDefault(); patchAud.mutate({ name: name.trim(), format }); }}>
        <Field label="Name">{(a) => <input {...a} className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Format">{(a) => <select {...a} className="input" value={format} onChange={(e) => setFormat(e.target.value)}>{formats.map((x) => <option key={x}>{x}</option>)}</select>}</Field>
        <div className="row-actions">
          <button type="submit" className="btn btn-secondary" disabled={patchAud.isPending}>Save</button>
          <button type="button" className="btn btn-ghost" onClick={() => patchAud.mutate({ isActive: !auditorium.isActive })}>
            {auditorium.isActive ? 'Disable auditorium' : 'Enable auditorium'}
          </button>
        </div>
      </form>

      {seatsQ.isLoading ? <PageLoader /> : seatsQ.isError ? <ErrorState error={seatsQ.error} /> : (
        <>
          <p className="muted small">Select a seat to change its type or take it out of service (e.g. broken). Disabled seats can never be booked.</p>
          <SeatMap
            seats={seats.map((s) => ({ ...s, status: 'available' }))}
            gridCols={cols}
            editable
            selected={new Set(selected ? [selected] : [])}
            onToggle={(s) => setSelected(s.id === selected ? null : s.id)}
            renderLabel={(s) => (s.isActive ? 'in service' : 'out of service')}
          />
          <div className="seat-legend">
            {Object.entries(SEAT_TYPE_LABELS).map(([k, v]) => <span key={k}><i className={`seat-swatch seat-${k}`} />{v}</span>)}
            <span><i className="seat-swatch seat-inactive" />Out of service</span>
          </div>
          {sel && (
            <div className="seat-inspector" role="region" aria-label={`Seat ${sel.label}`}>
              <strong>Seat {sel.label}</strong>
              <label>
                <span className="sr-only">Seat type</span>
                <select className="input" value={sel.type} onChange={(e) => patchSeat.mutate({ id: sel.id, type: e.target.value })} disabled={patchSeat.isPending}>
                  {Object.entries(SEAT_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <button type="button" className={`btn btn-sm ${sel.isActive ? 'btn-danger' : 'btn-secondary'}`} disabled={patchSeat.isPending} onClick={() => patchSeat.mutate({ id: sel.id, isActive: !sel.isActive })}>
                {sel.isActive ? 'Take out of service' : 'Return to service'}
              </button>
            </div>
          )}
        </>
      )}

      <div className="danger-zone">
        <h3><GridIcon size={16} /> Replace the whole layout</h3>
        <p className="muted small">Only possible while no seat in this auditorium has ever been booked.</p>
        {!relayout ? (
          <button type="button" className="btn btn-ghost" onClick={() => setRelayout(true)}>Design a new layout…</button>
        ) : (
          <form className="form" onSubmit={(e) => { e.preventDefault(); replace.mutate(); }}>
            <LayoutFields layout={layout} onChange={setLayout} errors={replace.error?.fieldErrors} />
            {replace.isError && <Alert type="error">{errorMessage(replace.error)}</Alert>}
            <div className="row-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setRelayout(false)}>Cancel</button>
              <button type="submit" className="btn btn-danger" disabled={replace.isPending}>{replace.isPending ? <Spinner size="sm" /> : 'Replace layout'}</button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

export default function AdminCinemas() {
  useDocumentTitle('Cinemas · Back office');
  const q = useQuery({ queryKey: ['admin', 'cinemas'], queryFn: () => api.get('/admin/cinemas').then((r) => r.data) });
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api.get('/meta').then((r) => r.data), staleTime: Infinity });
  const formats = meta.data?.formats || FALLBACK_FORMATS;
  const [cinemaForm, setCinemaForm] = useState(undefined);
  const [audFor, setAudFor] = useState(null);
  const [editingAud, setEditingAud] = useState(null);

  // Keep the seat editor in sync with refetched cinema data (e.g. after enabling/disabling).
  const liveAud = editingAud && q.data?.flatMap((c) => c.auditoriums).find((a) => a.id === editingAud);

  return (
    <>
      <AdminHeader title="Cinemas & auditoriums" subtitle="Venues, screens and seat layouts." actions={
        <button type="button" className="btn btn-primary" onClick={() => setCinemaForm(null)}><PlusIcon size={16} /> Add cinema</button>
      } />
      {q.isLoading ? <PageLoader /> : q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.data.length === 0 ? (
        <EmptyState icon={BuildingIcon} title="No cinemas yet" />
      ) : (
        <div className="cinema-admin-list">
          {q.data.map((c) => (
            <section key={c.id} className="panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">{c.name} {!c.isActive && <span className="pill pill-cancelled">Closed</span>}</h2>
                  <p className="muted small">{c.addressLine}, {c.city} · {c.timezone}{c.phone ? ` · ${c.phone}` : ''}</p>
                </div>
                <div className="row-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCinemaForm(c)}><EditIcon size={14} /> Edit</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAudFor(c)}><PlusIcon size={14} /> Auditorium</button>
                </div>
              </div>
              {c.auditoriums.length === 0 ? <p className="muted">No auditoriums yet.</p> : (
                <ul className="aud-grid">
                  {c.auditoriums.map((a) => (
                    <li key={a.id}>
                      <button type="button" className={`aud-card ${a.isActive ? '' : 'inactive'}`} onClick={() => setEditingAud(a.id)}>
                        <strong>{a.name}</strong>
                        <span className="tag">{a.format}</span>
                        <span className="muted small">{a.seatCount} seats{a.isActive ? '' : ' · disabled'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
      {cinemaForm !== undefined && <CinemaForm cinema={cinemaForm} onClose={() => setCinemaForm(undefined)} />}
      {audFor && <AuditoriumForm cinema={audFor} formats={formats} onClose={() => setAudFor(null)} />}
      {liveAud && <SeatEditor auditorium={liveAud} formats={formats} onClose={() => setEditingAud(null)} />}
    </>
  );
}
