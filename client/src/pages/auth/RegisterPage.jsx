import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError, errorMessage } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { MailIcon } from '../../components/common/Icons';
import { Alert, Field, Spinner } from '../../components/common/ui';
import AuthCard from './AuthCard';

function strength(pw) {
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(4, s);
}
const LABELS = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];

export default function RegisterPage() {
  useDocumentTitle('Create account');
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const s = strength(form.password);

  const submit = async (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) {
      setErrors({ confirm: 'Passwords do not match.' });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const res = await api.post('/auth/register', { fullName: form.fullName, email: form.email, password: form.password });
      setDone(res.data.message);
    } catch (err) {
      setErrors(err instanceof ApiError ? { ...err.fieldErrors, _form: err.message } : { _form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthCard title="Check your inbox" footer={<Link to="/login">Back to sign in</Link>}>
        <div className="auth-success">
          <MailIcon size={36} />
          <p>{done}</p>
          <p className="muted small">Didn’t get it? Check spam, or request a new link from the sign-in page.</p>
          {import.meta.env.DEV && <Alert type="info">Development mode: without SMTP configured, the confirmation link is printed in the API server console.</Alert>}
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Create your account" subtitle="Reserve seats, keep a watchlist and join community screenings." footer={<>Already a member? <Link to="/login">Sign in</Link></>}>
      <form onSubmit={submit} className="auth-form" noValidate>
        {errors._form && <Alert type="error">{errors._form}</Alert>}
        <Field label="Full name" error={errors.fullName}>{(p) => <input {...p} autoComplete="name" required maxLength={80} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />}</Field>
        <Field label="Email" error={errors.email}>{(p) => <input {...p} type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
        <Field label="Password" error={errors.password} hint="At least 10 characters. A passphrase of a few random words works great.">
          {(p) => <input {...p} type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}
        </Field>
        {form.password && (
          <div className={`strength strength-${s}`} aria-live="polite">
            <div className="strength-bar"><div /></div>
            <span>{form.password.length < 10 ? LABELS[0] : LABELS[s]}</span>
          </div>
        )}
        <Field label="Confirm password" error={errors.confirm}>{(p) => <input {...p} type="password" autoComplete="new-password" required value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />}</Field>
        <button className="btn btn-primary btn-block btn-lg" disabled={busy}>{busy ? <Spinner size="sm" /> : 'Create account'}</button>
      </form>
    </AuthCard>
  );
}
