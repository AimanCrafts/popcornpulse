import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { CalendarIcon } from '../../components/common/Icons';
import { EmptyState, ErrorState, PageLoader } from '../../components/common/ui';
import EventCard from '../../components/events/EventCard';

export default function AccountEvents() {
  useDocumentTitle('My events');
  const q = useQuery({ queryKey: ['my-rsvps'], queryFn: () => api.get('/account/rsvps') });
  if (q.isLoading) return <PageLoader />;
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} />;
  if (!q.data.data.length) return <EmptyState icon={CalendarIcon} title="No RSVPs yet" action={<Link to="/events" className="btn btn-primary">Browse events</Link>} />;
  return <div className="event-grid">{q.data.data.map((e) => <EventCard key={e.id} event={e} />)}</div>;
}
