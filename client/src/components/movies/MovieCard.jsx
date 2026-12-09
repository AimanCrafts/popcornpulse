import { Link } from 'react-router';
import { formatPlainDate, runtime } from '../../lib/format';
import { ClockIcon, SparklesIcon, StarIcon, TicketIcon } from '../common/Icons';
import WatchlistButton from './WatchlistButton';

export default function MovieCard({ movie }) {
  const coming = movie.status === 'coming_soon';
  const year = movie.releaseDate ? movie.releaseDate.slice(0, 4) : null;
  const score = movie.audienceScore ?? null;
  return (
    <article className={`movie-card ${coming ? 'is-coming' : ''}`}>
      <Link to={`/movies/${movie.slug}`} className="movie-poster" tabIndex={-1} aria-hidden="true">
        {movie.posterUrl ? <img src={movie.posterUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="poster-fallback">{movie.title}</span>}
        <span className="poster-shade" />
        {score !== null ? (
          <span className="pulse-chip" title={`${movie.reviewCount} community ${movie.reviewCount === 1 ? 'review' : 'reviews'}`}>
            <SparklesIcon size={12} /> {score}%
          </span>
        ) : movie.criticScore !== null ? (
          <span className="pulse-chip critic" title="Critic consensus">
            <StarIcon size={12} /> {movie.criticScore}%
          </span>
        ) : null}
        <span className="age-rating">{movie.ageRating}</span>
        {coming && <span className="ribbon">{movie.releaseDate ? `Opens ${formatPlainDate(movie.releaseDate, { month: 'short', day: 'numeric' })}` : 'Coming soon'}</span>}
      </Link>
      <div className="movie-card-body">
        <div className="movie-card-tags">
          <span className="genre-tags">
            {movie.genres.slice(0, 2).map((g) => (
              <span key={g}>{g}</span>
            ))}
          </span>
          <span className="runtime">
            <ClockIcon size={12} /> {runtime(movie.runtimeMinutes)}
          </span>
        </div>
        <h3>
          <Link to={`/movies/${movie.slug}`} className="movie-card-title">
            {movie.title}
          </Link>
        </h3>
        <p className="movie-card-credit">{[movie.director && `Dir. ${movie.director}`, year].filter(Boolean).join(' · ')}</p>
        {movie.formats.length > 0 && (
          <ul className="format-chips" aria-label="Formats">
            {movie.formats.slice(0, 2).map((f) => (
              <li key={f}>{f}</li>
            ))}
            {movie.formats.length > 2 && <li className="more">+{movie.formats.length - 2}</li>}
          </ul>
        )}
        <div className="movie-card-cta">
          <Link to={`/movies/${movie.slug}#showtimes`} className="btn btn-primary btn-sm">
            <TicketIcon size={15} /> {coming ? 'Details' : 'Showtimes'}
          </Link>
          <Link to={`/movies/${movie.slug}#reviews`} className="btn btn-ghost btn-sm">
            Reviews
          </Link>
        </div>
      </div>
      <div className="movie-card-actions">
        <WatchlistButton movie={movie} compact />
      </div>
    </article>
  );
}

export function MovieGridSkeleton({ count = 8 }) {
  return (
    <div className="movie-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="movie-card skeleton">
          <div className="movie-poster" />
          <div className="movie-card-body">
            <div className="sk-line" />
            <div className="sk-line short" />
          </div>
        </div>
      ))}
    </div>
  );
}
