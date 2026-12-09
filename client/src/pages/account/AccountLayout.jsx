import { NavLink, Outlet } from 'react-router';
import { useAuth } from '../../context/AuthContext';
import { Avatar } from '../../components/common/ui';

const TABS = [
  ['bookings', 'Bookings'],
  ['watchlist', 'Watchlist'],
  ['reviews', 'My reviews'],
  ['events', 'Events'],
  ['profile', 'Profile'],
  ['security', 'Privacy & security'],
];

export default function AccountLayout() {
  const { user } = useAuth();
  return (
    <div className="container page">
      <header className="account-header">
        <Avatar name={user.fullName} size={56} />
        <div>
          <h1>{user.fullName}</h1>
          <p className="muted">{user.email} · member since {new Date(user.createdAt).getFullYear()}</p>
        </div>
      </header>
      <nav className="tabs" aria-label="Account sections">
        {TABS.map(([to, label]) => <NavLink key={to} to={`/account/${to}`}>{label}</NavLink>)}
      </nav>
      <Outlet />
    </div>
  );
}
