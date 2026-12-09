import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { CalendarIcon, ChevronDownIcon, FilmIcon, HeartIcon, LogOutIcon, MenuIcon, MoonIcon, PopcornIcon, SearchIcon, ShieldIcon, SparklesIcon, SunIcon, TicketIcon, UserIcon, UsersIcon, XIcon } from '../common/Icons';
import { Avatar } from '../common/ui';

const LINKS = [
  { to: '/movies', label: 'Movies', icon: FilmIcon },
  { to: '/showtimes', label: 'Showtimes', icon: CalendarIcon },
  { to: '/events', label: 'Watch parties', icon: UsersIcon },
  { to: '/reviews', label: 'Pulse reviews', icon: SparklesIcon },
  { to: '/concessions', label: 'Snack bar', icon: PopcornIcon },
];

export default function Navbar() {
  const { user, isStaff, logout } = useAuth();
  const { dimmed, toggleDim, notify, trayCount } = useUI();
  const watchlist = useQuery({ queryKey: ['watchlist'], queryFn: () => api.get('/account/watchlist'), enabled: Boolean(user), staleTime: 60_000 });
  const watchCount = user ? watchlist.data?.data.length || 0 : 0;
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const accountRef = useRef(null);

  // Close menus when the route changes (state adjusted during render, not in an effect).
  const [lastPath, setLastPath] = useState(location.pathname);
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname);
    setMenuOpen(false);
    setAccountOpen(false);
  }

  useEffect(() => {
    if (!accountOpen) return undefined;
    const onClick = (e) => !accountRef.current?.contains(e.target) && setAccountOpen(false);
    const onKey = (e) => e.key === 'Escape' && setAccountOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [accountOpen]);

  const submitSearch = (e) => {
    e.preventDefault();
    const term = q.trim();
    navigate(term ? `/movies?q=${encodeURIComponent(term)}` : '/movies');
  };

  const signOut = async () => {
    await logout();
    notify('You have been signed out.', { type: 'info' });
    navigate('/');
  };

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link to="/" className="brand" aria-label="PopcornPulse home">
          <span className="brand-mark">
            <PopcornIcon size={22} />
          </span>
          <span className="brand-text">
            <span className="brand-name">
              Popcorn<span>Pulse</span>
            </span>
            <span className="brand-sub">Cinema experience</span>
          </span>
        </Link>

        <nav className={`nav-links ${menuOpen ? 'open' : ''}`} aria-label="Main">
          {LINKS.map((l) => (
            <NavLink key={l.to} to={l.to}>
              <l.icon size={16} />
              <span>{l.label}</span>
            </NavLink>
          ))}
          {isStaff && (
            <NavLink to="/admin" className="nav-admin">
              <ShieldIcon size={16} />
              <span>Admin</span>
            </NavLink>
          )}
        </nav>

        <form className="nav-search" role="search" onSubmit={submitSearch}>
          <SearchIcon size={16} />
          <input type="search" placeholder="Search films, cast…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search movies" maxLength={100} />
        </form>

        <div className="nav-actions">
          <button type="button" className="dim-btn" onClick={toggleDim} aria-pressed={dimmed} title={dimmed ? 'Raise the house lights' : 'Dim the house lights'}>
            {dimmed ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            <span className="dim-label">{dimmed ? 'Lights' : 'Dim'}</span>
            <span className="sr-only">house lights</span>
          </button>

          <Link to={user ? '/account/watchlist' : '/login'} state={user ? undefined : { from: location }} className="counter-btn" aria-label={`Watchlist, ${watchCount} ${watchCount === 1 ? 'film' : 'films'}`} title="Your watchlist">
            <HeartIcon size={18} />
            {watchCount > 0 && <span className="counter-badge" aria-hidden="true">{watchCount > 99 ? '99+' : watchCount}</span>}
          </Link>
          <Link to="/concessions" className="counter-btn" aria-label={`Snack tray, ${trayCount} ${trayCount === 1 ? 'item' : 'items'}`} title="Your snack tray">
            <PopcornIcon size={18} />
            {trayCount > 0 && <span className="counter-badge" aria-hidden="true">{trayCount}</span>}
          </Link>

          {user ? (
            <div className="account-menu" ref={accountRef}>
              <button type="button" className="account-trigger" aria-haspopup="menu" aria-expanded={accountOpen} onClick={() => setAccountOpen((o) => !o)}>
                <Avatar name={user.fullName} size={30} />
                <span className="account-name">{user.fullName.split(' ')[0]}</span>
                <ChevronDownIcon size={14} />
              </button>
              {accountOpen && (
                <div className="dropdown" role="menu">
                  <div className="dropdown-head">
                    <strong>{user.fullName}</strong>
                    <span>{user.email}</span>
                  </div>
                  <Link role="menuitem" to="/account/bookings">
                    <TicketIcon size={16} /> My bookings
                  </Link>
                  <Link role="menuitem" to="/account/profile">
                    <UserIcon size={16} /> Account settings
                  </Link>
                  {isStaff && (
                    <Link role="menuitem" to="/admin">
                      <ShieldIcon size={16} /> Admin console
                    </Link>
                  )}
                  <button type="button" role="menuitem" onClick={signOut}>
                    <LogOutIcon size={16} /> Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="auth-links">
              <Link to="/login" state={{ from: location }} className="btn btn-ghost btn-sm">
                Sign in
              </Link>
              <Link to="/register" className="btn btn-outline btn-sm">
                Join
              </Link>
            </div>
          )}

          <Link to="/showtimes" className="btn-book">
            <TicketIcon size={17} /> <span>Book tickets</span>
          </Link>

          <button type="button" className="icon-btn nav-toggle" aria-expanded={menuOpen} aria-label="Toggle navigation" onClick={() => setMenuOpen((o) => !o)}>
            {menuOpen ? <XIcon size={20} /> : <MenuIcon size={20} />}
          </button>
        </div>
      </div>
    </header>
  );
}
