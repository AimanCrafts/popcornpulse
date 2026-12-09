import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { api, errorMessage } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { Alert, Field, Spinner } from '../../components/common/ui';
import AuthCard from './AuthCard';

export default function LoginPage() {
  useDocumentTitle('Sign in');
  const { user, login } = useAuth();
  const { notify } = useUI();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from;
  const target = from ? `${from.pathname}${from.search || ''}${from.hash || ''}` : '/';
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [unverified, setUnverified] = useState(false);

  if (user && !busy) return <Navigate to={target} replace />;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setUnverified(false);
    try {
      const u = await login(form.email, form.password);
      notify(`Welcome back, ${u.fullName.split(' ')[0]}!`);
      navigate(target, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setUnverified(err.code === 'EMAIL_NOT_VERIFIED');
      setBusy(false);
    }
  };

  const resend = async () => {
    try {
      const res = await api.post('/auth/resend-verification', { email: form.email });
      notify(res.data.message, { type: 'info' });
    } catch (err) {
      notify(errorMessage(err), { type: 'error' });
    }
  };

  return (
    <AuthCard title="Welcome back" subtitle="Sign in to book seats, manage tickets and review films." footer={<>New to PopcornPulse? <Link to="/register">Create an account</Link></>}>
      <form onSubmit={submit} className="auth-form" noValidate>
        {error && (
          <Alert type="error">
            {error}
            {unverified && <> <button type="button" className="link-btn" onClick={resend}>Resend confirmation email</button></>}
          </Alert>
        )}
        <Field label="Email">{(p) => <input {...p} type="email" autoComplete="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
        <Field label="Password">{(p) => <input {...p} type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}</Field>
        <div className="form-row-end"><Link to="/forgot-password">Forgot password?</Link></div>
        <button className="btn btn-primary btn-block btn-lg" disabled={busy || !form.email || !form.password}>{busy ? <Spinner size="sm" /> : 'Sign in'}</button>
      </form>
    </AuthCard>
  );
}
