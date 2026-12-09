import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useDebounced, useDocumentTitle } from '../lib/hooks';
import { FilmIcon, SearchIcon } from '../components/common/Icons';
import { EmptyState, ErrorState, PageHero, Pagination } from '../components/common/ui';
import MovieCard, { MovieGridSkeleton } from '../components/movies/MovieCard';

const STATUSES = [
  { value: 'all', label: 'All' },
  { value: 'now_showing', label: 'Now showing' },
  { value: 'coming_soon', label: 'Coming soon' },
];
const SORTS = [
  { value: 'popular', label: 'Trending' },
  { value: 'rating', label: 'Top rated' },
  { value: 'newest', label: 'Newest releases' },
  { value: 'release', label: 'Release date' },
  { value: 'title', label: 'Title A–Z' },
];

export default function MoviesPage() {
  useDocumentTitle('Movies');
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || 'all';
  const genre = params.get('genre') || '';
  const format = params.get('format') || '';
  const sort = params.get('sort') || 'popular';
  const page = Number(params.get('page') || 1);
  const [q, setQ] = useState(params.get('q') || '');
  const debouncedQ = useDebounced(q.trim(), 350);

  const update = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === 'all' || (k === 'page' && v === 1)) next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if ((params.get('q') || '') !== debouncedQ) update({ q: debouncedQ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);

  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api.get('/meta'), staleTime: Infinity });
  const query = { q: debouncedQ, status, genre, format, sort, page, pageSize: 24 };
  const movies = useQuery({ queryKey: ['movies', query], queryFn: () => api.get('/movies', query), placeholderData: keepPreviousData });

  const hasFilters = debouncedQ || status !== 'all' || genre || format;

  return (
    <div className="container page">
      <PageHero icon={FilmIcon} eyebrow="Movies & screens" title="Discover what’s playing">
        Browse what’s showing now and what’s coming next. Filter by genre or premium format.
      </PageHero>

      <div className="filter-bar">
        <label className="search-field">
          <SearchIcon size={16} />
          <span className="sr-only">Search</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Title, director or cast" maxLength={100} />
        </label>
        <div className="segmented" role="group" aria-label="Release status">
          {STATUSES.map((s) => (
            <button key={s.value} type="button" aria-pressed={status === s.value} onClick={() => update({ status: s.value })}>
              {s.label}
            </button>
          ))}
        </div>
        <select aria-label="Format" value={format} onChange={(e) => update({ format: e.target.value })}>
          <option value="">Any format</option>
          {meta.data?.data.formats.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <select aria-label="Sort by" value={sort} onChange={(e) => update({ sort: e.target.value })}>
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      <div className="chip-row" role="group" aria-label="Genre">
        <button type="button" className="chip" aria-pressed={!genre} onClick={() => update({ genre: '' })}>
          All genres
        </button>
        {meta.data?.data.genres.map((g) => (
          <button key={g} type="button" className="chip" aria-pressed={genre === g} onClick={() => update({ genre: genre === g ? '' : g })}>
            {g}
          </button>
        ))}
      </div>

      {movies.isLoading ? (
        <MovieGridSkeleton count={12} />
      ) : movies.isError ? (
        <ErrorState error={movies.error} onRetry={movies.refetch} />
      ) : movies.data.data.length === 0 ? (
        <EmptyState
          title="No movies match"
          action={
            hasFilters && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setQ('');
                  setParams({}, { replace: true });
                }}
              >
                Clear filters
              </button>
            )
          }
        >
          Try a different search or remove some filters.
        </EmptyState>
      ) : (
        <>
          <p className="result-count" aria-live="polite">
            {movies.data.meta.total} {movies.data.meta.total === 1 ? 'movie' : 'movies'}
          </p>
          <div className={`movie-grid ${movies.isPlaceholderData ? 'is-stale' : ''}`}>
            {movies.data.data.map((m) => (
              <MovieCard key={m.id} movie={m} />
            ))}
          </div>
          <Pagination page={page} totalPages={movies.data.meta.totalPages} onChange={(p) => update({ page: p })} />
        </>
      )}
    </div>
  );
}
