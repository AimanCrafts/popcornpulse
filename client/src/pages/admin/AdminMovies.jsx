import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { formatPlainDate, runtime } from '../../lib/format';
import { useDebounced, useDocumentTitle } from '../../lib/hooks';
import { useUI } from '../../context/UIContext';
import { Alert, ConfirmDialog, EmptyState, ErrorState, Field, Modal, PageLoader, Pagination, ScoreBadge, Spinner, StatusPill } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { EditIcon, FilmIcon, PlusIcon, SearchIcon, TrashIcon } from '../../components/common/Icons';

const AGE_RATINGS = ['G', 'PG', 'PG-13', 'R', 'NC-17', 'NR'];

const toForm = (m) => ({
  title: m?.title || '',
  slug: m?.slug || '',
  tagline: m?.tagline || '',
  synopsis: m?.synopsis || '',
  posterUrl: m?.posterUrl || '',
  backdropUrl: m?.backdropUrl || '',
  trailerYoutubeId: m?.trailerYoutubeId || '',
  runtimeMinutes: m?.runtimeMinutes ?? 110,
  releaseDate: m?.releaseDate || '',
  ageRating: m?.ageRating || 'PG-13',
  director: m?.director || '',
  cast: (m?.cast || []).join(', '),
  genres: m?.genres || [],
  status: m?.status || 'coming_soon',
  isFeatured: m?.isFeatured || false,
  criticScore: m?.criticScore ?? '',
});

const toPayload = (f) => ({
  title: f.title.trim(),
  ...(f.slug.trim() ? { slug: f.slug.trim() } : {}),
  tagline: f.tagline.trim() || null,
  synopsis: f.synopsis.trim(),
  posterUrl: f.posterUrl.trim() || null,
  backdropUrl: f.backdropUrl.trim() || null,
  trailerYoutubeId: f.trailerYoutubeId.trim() || null,
  runtimeMinutes: Number(f.runtimeMinutes),
  releaseDate: f.releaseDate || null,
  ageRating: f.ageRating,
  director: f.director.trim() || null,
  cast: f.cast.split(',').map((s) => s.trim()).filter(Boolean),
  genres: f.genres,
  status: f.status,
  isFeatured: f.isFeatured,
  criticScore: f.criticScore === '' ? null : Number(f.criticScore),
});

function MovieForm({ movie, genres, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const [f, setF] = useState(() => toForm(movie));
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const save = useMutation({
    mutationFn: () => (movie ? api.patch(`/admin/movies/${movie.id}`, toPayload(f)) : api.post('/admin/movies', toPayload(f))),
    onSuccess: () => {
      notify(movie ? 'Movie updated.' : 'Movie added to the catalog.');
      qc.invalidateQueries({ queryKey: ['admin', 'movies'] });
      qc.invalidateQueries({ queryKey: ['movies'] });
      onClose();
    },
  });
  const fe = save.error?.fieldErrors || {};
  const toggleGenre = (g) => set({ genres: f.genres.includes(g) ? f.genres.filter((x) => x !== g) : [...f.genres, g] });

  return (
    <Modal
      title={movie ? `Edit ${movie.title}` : 'Add a movie'}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" form="movie-form" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? <Spinner size="sm" /> : 'Save'}</button>
        </>
      }
    >
      <form id="movie-form" className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="form-row">
          <Field label="Title" error={fe.title}>{(a) => <input {...a} className="input" required maxLength={200} value={f.title} onChange={(e) => set({ title: e.target.value })} />}</Field>
          <Field label="URL slug" hint="Leave blank to generate from the title." error={fe.slug}>{(a) => <input {...a} className="input" maxLength={120} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={f.slug} onChange={(e) => set({ slug: e.target.value.toLowerCase() })} />}</Field>
        </div>
        <Field label="Tagline" error={fe.tagline}>{(a) => <input {...a} className="input" maxLength={300} value={f.tagline} onChange={(e) => set({ tagline: e.target.value })} />}</Field>
        <Field label="Synopsis" error={fe.synopsis}>{(a) => <textarea {...a} className="input" rows={4} required maxLength={4000} value={f.synopsis} onChange={(e) => set({ synopsis: e.target.value })} />}</Field>
        <div className="form-row three">
          <Field label="Status" error={fe.status}>
            {(a) => (
              <select {...a} className="input" value={f.status} onChange={(e) => set({ status: e.target.value })}>
                <option value="now_showing">Now showing</option><option value="coming_soon">Coming soon</option><option value="archived">Archived</option>
              </select>
            )}
          </Field>
          <Field label="Runtime (minutes)" error={fe.runtimeMinutes}>{(a) => <input {...a} className="input" type="number" min={1} max={600} required value={f.runtimeMinutes} onChange={(e) => set({ runtimeMinutes: e.target.value })} />}</Field>
          <Field label="Age rating" error={fe.ageRating}>
            {(a) => <select {...a} className="input" value={f.ageRating} onChange={(e) => set({ ageRating: e.target.value })}>{AGE_RATINGS.map((r) => <option key={r}>{r}</option>)}</select>}
          </Field>
        </div>
        <div className="form-row three">
          <Field label="Release date" error={fe.releaseDate}>{(a) => <input {...a} className="input" type="date" value={f.releaseDate} onChange={(e) => set({ releaseDate: e.target.value })} />}</Field>
          <Field label="Critic score (0–100)" error={fe.criticScore}>{(a) => <input {...a} className="input" type="number" min={0} max={100} value={f.criticScore} onChange={(e) => set({ criticScore: e.target.value })} />}</Field>
          <Field label="Director" error={fe.director}>{(a) => <input {...a} className="input" maxLength={200} value={f.director} onChange={(e) => set({ director: e.target.value })} />}</Field>
        </div>
        <Field label="Cast" hint="Comma separated, up to 30 names." error={fe.cast}>{(a) => <input {...a} className="input" value={f.cast} onChange={(e) => set({ cast: e.target.value })} />}</Field>
        <fieldset className="fieldset">
          <legend>Genres {fe.genres && <span className="field-msg error">{fe.genres}</span>}</legend>
          <div className="chip-row">
            {genres.map((g) => (
              <label key={g} className={`chip ${f.genres.includes(g) ? 'active' : ''}`}>
                <input type="checkbox" className="sr-only" checked={f.genres.includes(g)} onChange={() => toggleGenre(g)} />
                {g}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="form-row">
          <Field label="Poster URL (https)" error={fe.posterUrl}>{(a) => <input {...a} className="input" type="url" pattern="https://.*" value={f.posterUrl} onChange={(e) => set({ posterUrl: e.target.value })} />}</Field>
          <Field label="Backdrop URL (https)" error={fe.backdropUrl}>{(a) => <input {...a} className="input" type="url" pattern="https://.*" value={f.backdropUrl} onChange={(e) => set({ backdropUrl: e.target.value })} />}</Field>
        </div>
        <Field label="Trailer" hint="A YouTube link or 11-character video id. Played via youtube-nocookie.com." error={fe.trailerYoutubeId}>
          {(a) => <input {...a} className="input" value={f.trailerYoutubeId} onChange={(e) => set({ trailerYoutubeId: e.target.value })} />}
        </Field>
        <label className="checkbox">
          <input type="checkbox" checked={f.isFeatured} onChange={(e) => set({ isFeatured: e.target.checked })} />
          <span>Feature in the home page hero</span>
        </label>
        {save.isError && <Alert type="error">{errorMessage(save.error)}</Alert>}
      </form>
    </Modal>
  );
}

export default function AdminMovies() {
  useDocumentTitle('Movies · Back office');
  const { notify } = useUI();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = new
  const [deleting, setDeleting] = useState(null);
  const search = useDebounced(q.trim(), 300);
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api.get('/meta').then((r) => r.data), staleTime: Infinity });
  const list = useQuery({
    queryKey: ['admin', 'movies', { search, status, page }],
    queryFn: () => api.get('/admin/movies', { q: search, status, page }),
    placeholderData: (prev) => prev,
  });
  const remove = useMutation({
    mutationFn: (id) => api.del(`/admin/movies/${id}`),
    onSuccess: () => {
      notify('Movie deleted.');
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ['admin', 'movies'] });
    },
    onError: (err) => {
      notify(errorMessage(err), { type: 'error' });
      setDeleting(null);
    },
  });

  return (
    <>
      <AdminHeader title="Movies" subtitle="The public catalog. Archive a movie to retire it while keeping its history." actions={
        <button type="button" className="btn btn-primary" onClick={() => setEditing(null)} disabled={!meta.data}><PlusIcon size={16} /> Add movie</button>
      } />
      <div className="toolbar">
        <label className="search-input">
          <SearchIcon size={18} /><span className="sr-only">Search movies</span>
          <input className="input" type="search" placeholder="Title or director" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </label>
        <label>
          <span className="sr-only">Status</span>
          <select className="input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">Any status</option><option value="now_showing">Now showing</option><option value="coming_soon">Coming soon</option><option value="archived">Archived</option>
          </select>
        </label>
      </div>
      {list.isLoading ? <PageLoader /> : list.isError ? <ErrorState error={list.error} onRetry={list.refetch} /> : list.data.data.length === 0 ? (
        <EmptyState icon={FilmIcon} title="No movies match" />
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr><th scope="col">Movie</th><th scope="col">Status</th><th scope="col">Release</th><th scope="col">Scores</th><th scope="col" className="num">Upcoming shows</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {list.data.data.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="cell-media">
                        {m.posterUrl ? <img src={m.posterUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="poster-ph"><FilmIcon size={16} /></span>}
                        <div>
                          <strong>{m.title}</strong>{m.isFeatured && <span className="tag">Featured</span>}
                          <div className="muted small">{m.ageRating} · {runtime(m.runtimeMinutes)} · {m.genres.join(', ')}</div>
                        </div>
                      </div>
                    </td>
                    <td><StatusPill status={m.status} /></td>
                    <td className="nowrap">{formatPlainDate(m.releaseDate, { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                    <td className="nowrap"><ScoreBadge score={m.audienceScore} label="Audience Pulse" size="sm" /> <span className="muted small">{m.reviewCount} {m.reviewCount === 1 ? 'review' : 'reviews'}{m.criticScore !== null ? ` · critics ${m.criticScore}%` : ''}</span></td>
                    <td className="num">{m.upcomingShowtimes}</td>
                    <td className="row-actions">
                      <button type="button" className="icon-btn" aria-label={`Edit ${m.title}`} onClick={() => setEditing(m)}><EditIcon size={16} /></button>
                      <button type="button" className="icon-btn danger" aria-label={`Delete ${m.title}`} onClick={() => setDeleting(m)}><TrashIcon size={16} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={list.data.meta.totalPages} onChange={setPage} />
        </>
      )}
      {editing !== undefined && meta.data && <MovieForm movie={editing} genres={meta.data.genres} onClose={() => setEditing(undefined)} />}
      {deleting && (
        <ConfirmDialog title={`Delete ${deleting.title}?`} danger confirmLabel="Delete" busy={remove.isPending} onConfirm={() => remove.mutate(deleting.id)} onClose={() => setDeleting(null)}>
          <p>Movies that ever had a showtime cannot be deleted. Archive them instead. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
