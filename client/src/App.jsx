import { lazy } from 'react';
import { Route, Routes } from 'react-router';
import Layout from './components/layout/Layout';
import RequireAuth from './components/layout/RequireAuth';
import HomePage from './pages/HomePage';

const MoviesPage = lazy(() => import('./pages/MoviesPage'));
const MovieDetailPage = lazy(() => import('./pages/MovieDetailPage'));
const ShowtimesPage = lazy(() => import('./pages/ShowtimesPage'));
const SeatSelectionPage = lazy(() => import('./pages/SeatSelectionPage'));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage'));
const BookingPage = lazy(() => import('./pages/BookingPage'));
const ConcessionsPage = lazy(() => import('./pages/ConcessionsPage'));
const EventsPage = lazy(() => import('./pages/EventsPage'));
const EventDetailPage = lazy(() => import('./pages/EventDetailPage'));
const ReviewsPage = lazy(() => import('./pages/ReviewsPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('./pages/auth/VerifyEmailPage'));

const AccountLayout = lazy(() => import('./pages/account/AccountLayout'));
const AccountBookings = lazy(() => import('./pages/account/AccountBookings'));
const AccountWatchlist = lazy(() => import('./pages/account/AccountWatchlist'));
const AccountReviews = lazy(() => import('./pages/account/AccountReviews'));
const AccountEvents = lazy(() => import('./pages/account/AccountEvents'));
const AccountProfile = lazy(() => import('./pages/account/AccountProfile'));
const AccountSecurity = lazy(() => import('./pages/account/AccountSecurity'));

const AdminLayout = lazy(() => import('./pages/admin/AdminLayout'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const AdminCheckIn = lazy(() => import('./pages/admin/AdminCheckIn'));
const AdminBookings = lazy(() => import('./pages/admin/AdminBookings'));
const AdminShowtimes = lazy(() => import('./pages/admin/AdminShowtimes'));
const AdminMovies = lazy(() => import('./pages/admin/AdminMovies'));
const AdminCinemas = lazy(() => import('./pages/admin/AdminCinemas'));
const AdminConcessions = lazy(() => import('./pages/admin/AdminConcessions'));
const AdminEvents = lazy(() => import('./pages/admin/AdminEvents'));
const AdminReviews = lazy(() => import('./pages/admin/AdminReviews'));
const AdminUsers = lazy(() => import('./pages/admin/AdminUsers'));
const AdminAudit = lazy(() => import('./pages/admin/AdminAudit'));

const authed = (el, role) => <RequireAuth role={role}>{el}</RequireAuth>;

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="movies" element={<MoviesPage />} />
        <Route path="movies/:slug" element={<MovieDetailPage />} />
        <Route path="showtimes" element={<ShowtimesPage />} />
        <Route path="book/:showtimeId" element={<SeatSelectionPage />} />
        <Route path="checkout/:bookingId" element={authed(<CheckoutPage />)} />
        <Route path="bookings/:bookingId" element={authed(<BookingPage />)} />
        <Route path="concessions" element={<ConcessionsPage />} />
        <Route path="events" element={<EventsPage />} />
        <Route path="events/:slug" element={<EventDetailPage />} />
        <Route path="reviews" element={<ReviewsPage />} />

        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="forgot-password" element={<ForgotPasswordPage />} />
        <Route path="reset-password" element={<ResetPasswordPage />} />
        <Route path="verify-email" element={<VerifyEmailPage />} />

        <Route path="account" element={authed(<AccountLayout />)}>
          <Route index element={<AccountBookings />} />
          <Route path="bookings" element={<AccountBookings />} />
          <Route path="watchlist" element={<AccountWatchlist />} />
          <Route path="reviews" element={<AccountReviews />} />
          <Route path="events" element={<AccountEvents />} />
          <Route path="profile" element={<AccountProfile />} />
          <Route path="security" element={<AccountSecurity />} />
        </Route>

        <Route path="admin" element={authed(<AdminLayout />, 'staff')}>
          <Route index element={<AdminDashboard />} />
          <Route path="check-in" element={<AdminCheckIn />} />
          <Route path="bookings" element={<AdminBookings />} />
          <Route path="showtimes" element={<AdminShowtimes />} />
          <Route path="movies" element={authed(<AdminMovies />, 'admin')} />
          <Route path="cinemas" element={authed(<AdminCinemas />, 'admin')} />
          <Route path="concessions" element={authed(<AdminConcessions />, 'admin')} />
          <Route path="events" element={authed(<AdminEvents />, 'admin')} />
          <Route path="reviews" element={<AdminReviews />} />
          <Route path="users" element={authed(<AdminUsers />, 'admin')} />
          <Route path="audit" element={authed(<AdminAudit />, 'admin')} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
