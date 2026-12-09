import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useDocumentTitle } from '../lib/hooks';
import { CalendarIcon, UsersIcon } from '../components/common/Icons';
import { EmptyState, ErrorState, PageHero, PageLoader } from '../components/common/ui';
import EventCard from '../components/events/EventCard';

export default function EventsPage() {
  useDocumentTitle('Community events');
  const [scope, setScope] = useState('upcoming');
  const events = useQuery({ queryKey: ['events', scope], queryFn: () => api.get('/events', { scope }) });
  return (
    <div className="container page">
      <PageHero icon={UsersIcon} eyebrow="Cinephile community" title="Watch parties & movie nights">
        Marathons, director retrospectives and themed screenings hosted by local film societies. RSVP and bring your friends.
      </PageHero>
      <div className="segmented centered" role="group" aria-label="Which events">
        <button type="button" aria-pressed={scope === 'upcoming'} onClick={() => setScope('upcoming')}>Upcoming</button>
        <button type="button" aria-pressed={scope === 'past'} onClick={() => setScope('past')}>Past</button>
      </div>
      {events.isLoading ? <PageLoader /> : events.isError ? <ErrorState error={events.error} onRetry={events.refetch} /> : events.data.data.length === 0 ? (
        <EmptyState icon={CalendarIcon} title={scope === 'upcoming' ? 'No upcoming events' : 'No past events'}>New gatherings are announced regularly.</EmptyState>
      ) : (
        <div className="event-grid">{events.data.data.map((e) => <EventCard key={e.id} event={e} />)}</div>
      )}
    </div>
  );
}
