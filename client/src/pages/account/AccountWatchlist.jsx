import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { HeartIcon } from '../../components/common/Icons';
import { EmptyState, ErrorState, PageLoader } from '../../components/common/ui';
import MovieCard from '../../components/movies/MovieCard';

export default function AccountWatchlist() {
  useDocumentTitle('Watchlist');
  const q = useQuery({ queryKey: ['watchlist'], queryFn: () => api.get('/account/watchlist') });
  if (q.isLoading) return <PageLoader />;
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} />;
  if (!q.data.data.length) {
    return <EmptyState icon={HeartIcon} title="Your watchlist is empty" action={<Link to="/movies" className="btn btn-primary">Browse movies</Link>}>Tap the heart on any movie to save it here.</EmptyState>;
  }
  return <div className="movie-grid">{q.data.data.map((m) => <MovieCard key={m.id} movie={m} />)}</div>;
}
