import { NavLink, Outlet } from 'react-router';
import { useAuth } from '../../context/AuthContext';
import {
  BarChartIcon, BuildingIcon, CalendarIcon, ClockIcon, FilmIcon, ListIcon, PopcornIcon, ScanIcon, ShieldIcon, StarIcon, TicketIcon, UsersIcon,
} from '../../components/common/Icons';

const LINKS = [
  { to: '/admin', label: 'Dashboard', icon: BarChartIcon, end: true },
  { to: '/admin/check-in', label: 'Check-in', icon: ScanIcon },
  { to: '/admin/bookings', label: 'Bookings', icon: TicketIcon },
  { to: '/admin/showtimes', label: 'Showtimes', icon: ClockIcon },
  { to: '/admin/reviews', label: 'Reviews', icon: StarIcon },
  { to: '/admin/movies', label: 'Movies', icon: FilmIcon, admin: true },
  { to: '/admin/cinemas', label: 'Cinemas', icon: BuildingIcon, admin: true },
  { to: '/admin/concessions', label: 'Concessions', icon: PopcornIcon, admin: true },
  { to: '/admin/events', label: 'Events', icon: CalendarIcon, admin: true },
  { to: '/admin/users', label: 'Users', icon: UsersIcon, admin: true },
  { to: '/admin/audit', label: 'Audit log', icon: ListIcon, admin: true },
];

export default function AdminLayout() {
  const { user, isAdmin } = useAuth();
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar" aria-label="Back office">
        <div className="admin-identity">
          <ShieldIcon size={18} />
          <div>
            <strong>Back office</strong>
            <span className="muted">{user.fullName} · {user.role}</span>
          </div>
        </div>
        <nav className="admin-nav">
          {LINKS.filter((l) => !l.admin || isAdmin).map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end}>
              <Icon size={18} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        {!isAdmin && <p className="admin-note muted">Staff accounts can view operations and admit guests. Catalog changes need an administrator.</p>}
      </aside>
      <div className="admin-main">
        <Outlet />
      </div>
    </div>
  );
}
