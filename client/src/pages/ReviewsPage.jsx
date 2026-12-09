import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { useDocumentTitle } from '../lib/hooks';
import { EditIcon, SparklesIcon } from '../components/common/Icons';
import { EmptyState, ErrorState, PageHero, PageLoader, Pagination } from '../components/common/ui';
import ReviewCard from '../components/reviews/ReviewCard';
import ReviewForm from '../components/reviews/ReviewForm';

function Composer({ movies }) {
  const { user } = useAuth();
  const location = useLocation();
  const released = movies.filter((m) => m.status !== 'coming_soon');
  const [movieId, setMovieId] = useState('');
  const mine = useQuery({ queryKey: ['my-reviews'], queryFn: () => api.get('/account/reviews'), enabled: Boolean(user) });
  const reviewed = new Set(mine.data?.data.map((r) => r.movie.id) || []);
  const selected = released.find((m) => m.id === movieId);

  let body;
  if (!user) {
    body = (
      <div className="composer-cta">
        <p className="muted">Rate the story, visuals, sound and fun factor. Reviewers who attended a screening get a Verified viewer badge.</p>
        <Link to="/login" state={{ from: location }} className="btn btn-glow btn-block">
          Sign in to write a review
        </Link>
      </div>
    );
  } else if (!user.emailVerified) {
    body = <p className="muted">Confirm your email address to post reviews.</p>;
  } else {
    body = (
      <>
        <label className="field">
          <span className="field-label">Select film</span>
          <select value={movieId} onChange={(e) => setMovieId(e.target.value)}>
            <option value="">Choose a film you’ve seen…</option>
            {released.map((m) => (
              <option key={m.id} value={m.id} disabled={reviewed.has(m.id)}>
                {m.title}
                {reviewed.has(m.id) ? ' (reviewed)' : ''}
              </option>
            ))}
          </select>
        </label>
        {selected ? (
          <ReviewForm key={selected.id} movieId={selected.id} onDone={() => setMovieId('')} onCancel={() => setMovieId('')} />
        ) : (
          <p className="muted small">
            Already reviewed a film? Edit it from <Link to="/account/reviews">your reviews</Link>.
          </p>
        )}
      </>
    );
  }
  return (
    <aside className="composer-panel" aria-labelledby="composer-title">
      <div className="composer-panel-head">
        <h2 id="composer-title">
          <EditIcon size={18} /> Publish your film review
        </h2>
      </div>
      {body}
    </aside>
  );
}

export default function ReviewsPage() {
  useDocumentTitle('Pulse reviews');
  const [movie, setMovie] = useState('');
  const [sort, setSort] = useState('recent');
  const [page, setPage] = useState(1);
  const movies = useQuery({ queryKey: ['movies', { pageSize: 60, sort: 'title' }], queryFn: () => api.get('/movies', { pageSize: 60, sort: 'title' }) });
  const reviews = useQuery({
    queryKey: ['reviews', { movie, sort, page }],
    queryFn: () => api.get('/reviews', { movie, sort, page, pageSize: 10 }),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="container page">
      <PageHero icon={SparklesIcon} eyebrow="Pulse reviews" title="What audiences are saying">
        Ratings for story, visuals, sound and fun from people who saw the film. Verified viewers booked their screening with us.
      </PageHero>
      <div className="reviews-layout">
        <Composer movies={movies.data?.data || []} />
        <div>
          <div className="filter-bar reviews-filter">
            <select aria-label="Movie" value={movie} onChange={(e) => { setMovie(e.target.value); setPage(1); }}>
              <option value="">All films</option>
              {movies.data?.data.map((m) => (
                <option key={m.id} value={m.slug}>
                  {m.title}
                </option>
              ))}
            </select>
            <select aria-label="Sort" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
              <option value="recent">Newest</option>
              <option value="helpful">Most helpful</option>
              <option value="highest">Highest score</option>
              <option value="lowest">Lowest score</option>
            </select>
            {reviews.data && <span className="result-count">{reviews.data.meta.total} {reviews.data.meta.total === 1 ? 'review' : 'reviews'}</span>}
          </div>
          {reviews.isLoading ? (
            <PageLoader />
          ) : reviews.isError ? (
            <ErrorState error={reviews.error} onRetry={reviews.refetch} />
          ) : reviews.data.data.length === 0 ? (
            <EmptyState icon={SparklesIcon} title="No reviews yet">
              Seen something recently? Be the first to share your pulse.
            </EmptyState>
          ) : (
            <>
              <div className="review-list">
                {reviews.data.data.map((r) => (
                  <ReviewCard key={r.id} review={r} showMovie />
                ))}
              </div>
              <Pagination page={page} totalPages={reviews.data.meta.totalPages} onChange={setPage} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
