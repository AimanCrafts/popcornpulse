import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { formatPlainDate, runtime } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { CalendarIcon, ClockIcon, FilmIcon, PlayIcon, TicketIcon } from '../components/common/Icons';
import { EmptyState, ErrorState, PageLoader, Pagination, ScoreBadge, SectionHeader, Spinner } from '../components/common/ui';
import ReviewCard from '../components/reviews/ReviewCard';
import ReviewForm from '../components/reviews/ReviewForm';
import DateTabs from '../components/showtimes/DateTabs';
import ShowtimeChips from '../components/showtimes/ShowtimeChips';
import TrailerModal from '../components/movies/TrailerModal';
import WatchlistButton from '../components/movies/WatchlistButton';

function Showtimes({ movie }) {
  const dates = useQuery({ queryKey: ['showtime-dates', movie.slug], queryFn: () => api.get('/showtimes/dates', { movie: movie.slug }) });
  const [date, setDate] = useState(null);
  const active = date || dates.data?.data[0];
  const showtimes = useQuery({
    queryKey: ['showtimes', { movie: movie.slug, date: active }],
    queryFn: () => api.get('/showtimes', { movie: movie.slug, date: active }),
    enabled: Boolean(active),
    refetchInterval: 60_000,
  });

  if (movie.status === 'coming_soon') {
    return (
      <EmptyState icon={CalendarIcon} title={`Opens ${movie.releaseDate ? formatPlainDate(movie.releaseDate) : 'soon'}`}>
        Tickets go on sale closer to release. Add it to your watchlist so it is easy to find.
      </EmptyState>
    );
  }
  if (dates.isLoading) return <Spinner />;
  if (!dates.data?.data.length) {
    return <EmptyState icon={TicketIcon} title="No upcoming showtimes">New screenings are added every week. Please check back soon.</EmptyState>;
  }
  const tz = showtimes.data?.data[0]?.cinema.timezone;
  return (
    <>
      <DateTabs dates={dates.data.data} value={active} onChange={setDate} timeZone={tz} />
      {showtimes.isLoading ? <Spinner /> : showtimes.isError ? <ErrorState error={showtimes.error} onRetry={showtimes.refetch} /> : <ShowtimeChips showtimes={showtimes.data.data} />}
    </>
  );
}

function Reviews({ movie }) {
  const { user } = useAuth();
  const location = useLocation();
  const [sort, setSort] = useState('helpful');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const reviews = useQuery({
    queryKey: ['reviews', { movie: movie.slug, sort, page }],
    queryFn: () => api.get('/reviews', { movie: movie.slug, sort, page, pageSize: 6 }),
    placeholderData: keepPreviousData,
  });
  const mine = useQuery({ queryKey: ['my-reviews'], queryFn: () => api.get('/account/reviews'), enabled: Boolean(user) });
  const myReview = mine.data?.data.find((r) => r.movie.id === movie.id);

  let composer = null;
  if (!user) {
    composer = (
      <p className="muted">
        <Link to="/login" state={{ from: location }}>Sign in</Link> to share your Pulse review.
      </p>
    );
  } else if (movie.status === 'coming_soon') {
    composer = <p className="muted">Reviews open once the movie is released.</p>;
  } else if (!user.emailVerified) {
    composer = <p className="muted">Confirm your email address to post reviews.</p>;
  } else if (myReview && !editing) {
    composer = (
      <div className="my-review-note">
        <span>You rated this movie <strong>{myReview.pulseScore}%</strong>.</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>Edit your review</button>
      </div>
    );
  } else if (myReview && editing) {
    composer = <ReviewForm existing={myReview} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />;
  } else if (mine.isSuccess) {
    composer = (
      <details className="composer">
        <summary className="btn btn-primary">Write a review</summary>
        <ReviewForm movieId={movie.id} />
      </details>
    );
  }

  return (
    <section className="section" id="reviews" aria-labelledby="reviews-title">
      <SectionHeader
        title={<span id="reviews-title">Pulse reviews</span>}
        subtitle={movie.reviewCount ? `${movie.reviewCount} review${movie.reviewCount === 1 ? '' : 's'} from the community` : 'Be the first to review'}
        action={
          <select aria-label="Sort reviews" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
            <option value="helpful">Most helpful</option>
            <option value="recent">Newest</option>
            <option value="highest">Highest score</option>
            <option value="lowest">Lowest score</option>
          </select>
        }
      />
      <div className="composer-wrap">{composer}</div>
      {reviews.isLoading ? <Spinner /> : reviews.data?.data.length ? (
        <>
          <div className="review-list">
            {reviews.data.data.map((r) => <ReviewCard key={r.id} review={r} />)}
          </div>
          <Pagination page={page} totalPages={reviews.data.meta.totalPages} onChange={setPage} />
        </>
      ) : (
        <p className="muted">No reviews yet.</p>
      )}
    </section>
  );
}

const AXIS_LABELS = { story: 'Story', visuals: 'Visuals', sound: 'Sound', entertainment: 'Popcorn fun' };

export default function MovieDetailPage() {
  const { slug } = useParams();
  const { hash } = useLocation();
  const [trailer, setTrailer] = useState(false);
  const movie = useQuery({ queryKey: ['movie', slug], queryFn: () => api.get(`/movies/${slug}`) });
  const m = movie.data?.data;
  useDocumentTitle(m?.title);

  useEffect(() => {
    if (m && (hash === '#showtimes' || hash === '#reviews')) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth' });
  }, [m, hash]);

  if (movie.isLoading) return <PageLoader />;
  if (movie.isError) return <div className="container page"><ErrorState error={movie.error} onRetry={movie.refetch} /></div>;

  return (
    <>
      <section className="movie-hero">
        <div className="movie-hero-bg" style={{ backgroundImage: m.backdropUrl ? `url("${encodeURI(m.backdropUrl)}")` : undefined }} />
        <div className="container movie-hero-inner">
          <div className="movie-hero-poster">
            {m.posterUrl ? <img src={m.posterUrl} alt={`${m.title} poster`} referrerPolicy="no-referrer" /> : <div className="poster-fallback"><FilmIcon size={40} /></div>}
          </div>
          <div className="movie-hero-info">
            <div className="chips">
              <span className="pill pill-accent">{m.ageRating}</span>
              {m.genres.map((g) => <Link key={g} className="pill" to={`/movies?genre=${encodeURIComponent(g)}`}>{g}</Link>)}
            </div>
            <h1>{m.title}</h1>
            {m.tagline && <p className="hero-tagline">{m.tagline}</p>}
            <p className="movie-facts">
              <span><ClockIcon size={14} /> {runtime(m.runtimeMinutes)}</span>
              {m.releaseDate && <span><CalendarIcon size={14} /> {formatPlainDate(m.releaseDate)}</span>}
              {m.director && <span>Directed by {m.director}</span>}
            </p>
            <div className="scores">
              <div className="score-box">
                <ScoreBadge score={m.audienceScore} size="lg" />
                <span>{m.audienceScore !== null ? `Audience pulse · ${m.reviewCount} ${m.reviewCount === 1 ? 'review' : 'reviews'}` : 'No audience reviews yet'}</span>
              </div>
              {m.criticScore !== null && (
                <div className="score-box">
                  <ScoreBadge score={m.criticScore} size="lg" />
                  <span>Critics</span>
                </div>
              )}
              {m.ratingBreakdown && (
                <dl className="breakdown">
                  {Object.entries(m.ratingBreakdown).map(([k, v]) => (
                    <div key={k}>
                      <dt>{AXIS_LABELS[k]}</dt>
                      <dd><div className="axis-bar"><div style={{ width: `${v * 20}%` }} /></div><span>{v}</span></dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
            <div className="hero-actions">
              {m.status === 'now_showing' && <a href="#showtimes" className="btn btn-primary btn-lg"><TicketIcon size={18} /> Get tickets</a>}
              {m.trailerYoutubeId && <button type="button" className="btn btn-secondary btn-lg" onClick={() => setTrailer(true)}><PlayIcon size={18} /> Watch trailer</button>}
              <WatchlistButton movie={m} />
            </div>
          </div>
        </div>
      </section>

      <div className="container page movie-body">
        <section className="section movie-about">
          <h2>Synopsis</h2>
          <p className="synopsis">{m.synopsis}</p>
          {m.cast.length > 0 && (
            <>
              <h3>Cast</h3>
              <ul className="cast-list">{m.cast.map((c) => <li key={c}>{c}</li>)}</ul>
            </>
          )}
        </section>
        <section className="section" id="showtimes" aria-labelledby="showtimes-title">
          <SectionHeader title={<span id="showtimes-title">Showtimes & tickets</span>} subtitle={m.formats.length ? `Playing in ${m.formats.join(', ')}` : undefined} />
          <Showtimes movie={m} />
        </section>
        <Reviews movie={m} />
      </div>
      {trailer && <TrailerModal movie={m} onClose={() => setTrailer(false)} />}
    </>
  );
}
