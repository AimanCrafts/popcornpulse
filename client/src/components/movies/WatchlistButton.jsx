import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { api, errorMessage } from '../../lib/api';
import { HeartIcon } from '../common/Icons';

export default function WatchlistButton({ movie, compact = false }) {
  const { user } = useAuth();
  const { notify } = useUI();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const saved = Boolean(movie.inWatchlist);

  const mutation = useMutation({
    mutationFn: () => (saved ? api.del(`/account/watchlist/${movie.id}`) : api.put(`/account/watchlist/${movie.id}`)),
    onSuccess: () => {
      notify(saved ? `Removed “${movie.title}” from your watchlist.` : `Saved “${movie.title}” to your watchlist.`, { type: saved ? 'info' : 'success' });
      queryClient.invalidateQueries({ queryKey: ['movies'] });
      queryClient.invalidateQueries({ queryKey: ['movie', movie.slug] });
      queryClient.invalidateQueries({ queryKey: ['watchlist'] });
    },
    onError: (err) => notify(errorMessage(err), { type: 'error' }),
  });

  const onClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      notify('Sign in to build your watchlist.', { type: 'info' });
      navigate('/login', { state: { from: location } });
      return;
    }
    mutation.mutate();
  };

  return (
    <button
      type="button"
      className={`watch-btn ${saved ? 'saved' : ''} ${compact ? 'compact' : 'btn btn-secondary'}`}
      onClick={onClick}
      disabled={mutation.isPending}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${movie.title} from watchlist` : `Add ${movie.title} to watchlist`}
    >
      <HeartIcon size={compact ? 16 : 18} />
      {!compact && <span>{saved ? 'On your watchlist' : 'Watchlist'}</span>}
    </button>
  );
}
