import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { formatDateTime, formatPlainDate, money } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { ErrorState, PageLoader } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { AreaChart, BarList, ColumnChart, Meter } from '../../components/admin/Charts';
import { RefreshIcon } from '../../components/common/Icons';

const RANGES = [7, 30, 90];

const compactMoney = (cents) => {
  const v = cents / 100;
  if (Math.abs(v) >= 1000) return `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`;
  return `$${Math.round(v)}`;
};
const int = (n) => Math.round(n).toLocaleString();
const shortDate = (d, long) => formatPlainDate(d.label, long ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' });

function Kpi({ label, value, hint, children }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {hint && <span className="kpi-hint">{hint}</span>}
      {children}
    </div>
  );
}

export default function AdminDashboard() {
  useDocumentTitle('Dashboard · Back office');
  const [days, setDays] = useState(30);
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['admin', 'dashboard', days],
    queryFn: () => api.get('/admin/dashboard', { days }).then((r) => r.data),
    refetchInterval: 60_000,
  });

  const range = (
    <div className="segmented" role="group" aria-label="Date range">
      {RANGES.map((d) => (
        <button key={d} type="button" className={d === days ? 'active' : ''} aria-pressed={d === days} onClick={() => setDays(d)}>
          {d} days
        </button>
      ))}
      <button type="button" className="icon-btn" onClick={() => refetch()} aria-label="Refresh" disabled={isFetching}>
        <RefreshIcon size={16} />
      </button>
    </div>
  );

  if (isLoading) return <PageLoader label="Crunching the numbers…" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;

  const k = data.kpis;
  const daily = data.daily.map((d) => ({ label: d.date, revenue: d.revenueCents, tickets: d.tickets }));
  const statuses = data.bookingStatuses;

  return (
    <>
      <AdminHeader title="Dashboard" subtitle={`Last ${days} days · times in ${data.timezone}`} actions={range} />

      <section className="kpi-grid" aria-label="Key figures">
        <Kpi label="Net revenue" value={money(k.netRevenueCents)} hint="Charges minus refunds" />
        <Kpi label="Tickets sold" value={int(k.tickets)} hint={`${int(k.bookings)} bookings`} />
        <Kpi label="Average order" value={k.avgOrderCents ? money(k.avgOrderCents) : '—'} hint="Tickets, snacks and fees" />
        <Kpi label="Occupancy (past)" value={k.pastOccupancyPct === null ? '—' : `${k.pastOccupancyPct}%`} hint="Seats sold for screenings in range">
          <Meter value={k.pastOccupancyPct} label="Past occupancy" />
        </Kpi>
        <Kpi label="Occupancy (next 7 days)" value={k.upcomingOccupancyPct === null ? '—' : `${k.upcomingOccupancyPct}%`} hint={`${int(k.upcomingShowtimes)} showtimes scheduled`}>
          <Meter value={k.upcomingOccupancyPct} label="Upcoming occupancy" />
        </Kpi>
        <Kpi label="Cancellations" value={int(k.cancellations)} hint={`${statuses.expired ?? 0} unpaid ${(statuses.expired ?? 0) === 1 ? "hold" : "holds"} expired`} />
        <Kpi label="New members" value={int(k.newUsers)} hint={`${int(k.totalUsers)} total`} />
        <Kpi label="Avg Pulse Score" value={k.avgPulseScore === null ? '—' : `${k.avgPulseScore}%`} hint={`${int(k.newReviews)} new reviews`} />
      </section>

      <div className="admin-grid two">
        <section className="panel">
          <h2 className="panel-title">Net revenue per day</h2>
          <AreaChart
            title="Net revenue"
            tone="amber"
            data={daily.map((d) => ({ label: d.label, value: d.revenue }))}
            format={compactMoney}
            xLabel={shortDate}
          />
        </section>
        <section className="panel">
          <h2 className="panel-title">Tickets sold per day</h2>
          <ColumnChart
            title="Tickets"
            tone="blue"
            data={daily.map((d) => ({ label: d.label, value: d.tickets }))}
            format={int}
            xLabel={shortDate}
          />
        </section>
      </div>

      <div className="admin-grid three">
        <section className="panel">
          <h2 className="panel-title">Top movies by tickets</h2>
          {data.topMovies.length ? (
            <BarList title="Top movies" valueLabel="Tickets" data={data.topMovies.map((m) => ({ label: m.title, value: m.tickets }))} format={int} />
          ) : <p className="muted">No sales in this range.</p>}
        </section>
        <section className="panel">
          <h2 className="panel-title">Tickets by genre</h2>
          {data.genres.length ? (
            <BarList title="Tickets by genre" valueLabel="Tickets" data={data.genres.map((g) => ({ label: g.genre, value: g.tickets }))} format={int} />
          ) : <p className="muted">No sales in this range.</p>}
        </section>
        <section className="panel">
          <h2 className="panel-title">Tickets by format</h2>
          {data.formats.length ? (
            <BarList title="Tickets by format" valueLabel="Tickets" data={data.formats.map((f) => ({ label: f.format, value: f.tickets }))} format={int} />
          ) : <p className="muted">No sales in this range.</p>}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">Next showtimes</h2>
          <Link to="/admin/showtimes" className="btn btn-ghost btn-sm">All showtimes</Link>
        </div>
        {data.upcoming.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr><th scope="col">Starts</th><th scope="col">Movie</th><th scope="col">Venue</th><th scope="col" className="num">Sold</th><th scope="col">Fill</th></tr>
              </thead>
              <tbody>
                {data.upcoming.map((s) => {
                  const pct = s.seatsTotal ? Math.round((s.seatsSold / s.seatsTotal) * 100) : 0;
                  return (
                    <tr key={s.id}>
                      <td>{formatDateTime(s.startsAt, s.timezone)}</td>
                      <td>{s.title}</td>
                      <td>{s.cinema} · {s.auditorium} <span className="tag">{s.format}</span></td>
                      <td className="num">{s.seatsSold}/{s.seatsTotal}</td>
                      <td className="fill-cell"><Meter value={pct} label={`${s.title} occupancy`} /><span>{pct}%</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">Nothing scheduled.</p>}
      </section>
    </>
  );
}
