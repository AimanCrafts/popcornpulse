import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { PopcornIcon, TicketIcon } from '../common/Icons';

const FALLBACK_FORMATS = ['IMAX', 'Dolby Cinema', '4DX', 'ScreenX'];

export default function Footer() {
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api.get('/meta'), staleTime: Infinity });
  const formats = (meta.data?.data.formats || FALLBACK_FORMATS).filter((f) => f !== 'Standard').slice(0, 5);
  return (
    <footer className="footer">
      <div className="footer-cta">
        <div className="footer-cta-inner">
          <div>
            <span className="section-eyebrow">Tonight’s the night</span>
            <h2>The lights are dimming. Your seat is waiting.</h2>
          </div>
          <Link to="/showtimes" className="btn btn-glow btn-lg">
            <TicketIcon size={18} /> Book tickets
          </Link>
        </div>
      </div>
      <div className="footer-inner">
        <div className="footer-brand">
          <Link to="/" className="brand" aria-label="PopcornPulse home">
            <span className="brand-mark">
              <PopcornIcon size={20} />
            </span>
            <span className="brand-text">
              <span className="brand-name">
                Popcorn<span>Pulse</span>
              </span>
              <span className="brand-sub">Cinema experience</span>
            </span>
          </Link>
          <p>Premium formats, reserved seating, watch parties and reviews from fellow film fans.</p>
        </div>
        <nav className="footer-cols" aria-label="Footer">
          <div>
            <h4>Auditorium formats</h4>
            {formats.map((f) => (
              <Link key={f} to={`/movies?format=${encodeURIComponent(f)}`}>
                {f}
              </Link>
            ))}
          </div>
          <div>
            <h4>Explore</h4>
            <Link to="/movies?status=now_showing">Now showing</Link>
            <Link to="/movies?status=coming_soon">Coming soon</Link>
            <Link to="/events">Watch parties</Link>
            <Link to="/reviews">Audience reviews</Link>
            <Link to="/concessions">Snack bar</Link>
          </div>
          <div>
            <h4>Your account</h4>
            <Link to="/account/bookings">Bookings & e-tickets</Link>
            <Link to="/account/watchlist">Watchlist</Link>
            <Link to="/account/reviews">Your reviews</Link>
            <Link to="/account/security">Privacy & security</Link>
          </div>
        </nav>
      </div>
      <div className="footer-legal">
        <span>© {new Date().getFullYear()} PopcornPulse Cinemas.</span>
        <span>Free cancellation up to 2 hours before showtime. Booking fees are non-refundable.</span>
      </div>
    </footer>
  );
}
