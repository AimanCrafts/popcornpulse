import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { api, errorMessage } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { CheckIcon, EyeIcon, EyeOffIcon, SparklesIcon, StarIcon, ThumbsUpIcon } from '../common/Icons';
import { Avatar } from '../common/ui';

const AXES = [
  ['story', 'Story'],
  ['visuals', 'Visuals'],
  ['sound', 'Sound'],
  ['entertainment', 'Fun'],
];

export default function ReviewCard({ review, showMovie = false, actions }) {
  const [revealed, setRevealed] = useState(!review.containsSpoilers);
  const { user } = useAuth();
  const { notify } = useUI();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const vote = useMutation({
    mutationFn: () => (review.votedHelpful ? api.del(`/reviews/${review.id}/helpful`) : api.post(`/reviews/${review.id}/helpful`)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['reviews'] }),
    onError: (err) => notify(errorMessage(err), { type: 'error' }),
  });

  const onVote = () => {
    if (!user) {
      navigate('/login', { state: { from: location } });
      return;
    }
    vote.mutate();
  };

  return (
    <article className="review-card">
      <header className="review-head">
        <Avatar name={review.author.name} />
        <div className="review-author">
          <strong>
            {review.author.name}
            {review.author.isYou && <span className="muted"> (you)</span>}
            {review.verifiedViewer && (
              <span className="verified-badge">
                <CheckIcon size={11} /> Verified viewer
              </span>
            )}
          </strong>
          <span className="muted">
            {timeAgo(review.createdAt)}
            {review.updatedAt && new Date(review.updatedAt) - new Date(review.createdAt) > 60_000 && ' · edited'}
            {showMovie && (
              <>
                {' · for '}
                <Link className="review-movie" to={`/movies/${review.movie.slug}`}>
                  {review.movie.title}
                </Link>
              </>
            )}
          </span>
        </div>
        <span className={`pulse-score-chip ${review.pulseScore >= 85 ? 'high' : review.pulseScore >= 65 ? 'mid' : 'low'}`} title="Pulse score">
          <SparklesIcon size={13} /> {review.pulseScore}%
        </span>
      </header>
      <h3 className="review-headline">“{review.headline}”</h3>
      <div className={`review-body ${revealed ? '' : 'spoiler-hidden'}`}>
        <p>{review.body}</p>
        {!revealed && (
          <button type="button" className="spoiler-btn" onClick={() => setRevealed(true)}>
            <EyeOffIcon size={16} /> Contains spoilers. Reveal
          </button>
        )}
      </div>
      {review.containsSpoilers && revealed && (
        <button type="button" className="link-btn" onClick={() => setRevealed(false)}>
          <EyeIcon size={14} /> Hide spoilers
        </button>
      )}
      <div className="rating-strip">
        {AXES.map(([k, label]) => (
          <span key={k} className="rating-strip-item" aria-label={`${label}: ${review.ratings[k]} out of 5`}>
            <span aria-hidden="true">{label}</span>
            <strong aria-hidden="true">
              {review.ratings[k]}
              <StarIcon size={11} />
            </strong>
          </span>
        ))}
      </div>
      {review.tags.length > 0 && (
        <ul className="tag-list">
          {review.tags.map((t) => (
            <li key={t}>#{t.replace(/\s+/g, '')}</li>
          ))}
        </ul>
      )}
      <footer className="review-foot">
        {!review.author.isYou ? (
          <button type="button" className={`helpful-btn ${review.votedHelpful ? 'active' : ''}`} onClick={onVote} disabled={vote.isPending} aria-pressed={review.votedHelpful}>
            <ThumbsUpIcon size={15} /> Helpful ({review.helpfulCount})
          </button>
        ) : (
          <span className="muted">
            <ThumbsUpIcon size={14} /> {review.helpfulCount} found this helpful
          </span>
        )}
        {actions}
      </footer>
    </article>
  );
}
