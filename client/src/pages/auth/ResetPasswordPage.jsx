import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError, errorMessage } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { Alert, Field, Spinner } from '../../components/common/ui';
import AuthCard from './AuthCard';

export default function ResetPasswordPage() {
  useDocumentTitle('Choose a new password');
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) return setErrors({ confirm: 'Passwords do not match.' });
    setBusy(true);
    setErrors({});
    try {
      setDone((await api.post('/auth/reset-password', { token, password: form.password })).data.message);
    } catch (err) {
      setErrors(err instanceof ApiError ? { ...err.fieldErrors, _form: err.fieldErrors.token || err.message } : { _form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return <AuthCard title="Invalid link" footer={<Link to="/forgot-password">Request a new link</Link>}><Alert type="error">This reset link is incomplete.</Alert></AuthCard>;
  }
  return (
    <AuthCard title="Choose a new password" subtitle="For your security, all devices will be signed out." footer={<Link to="/login">Back to sign in</Link>}>
      {done ? (
        <><Alert type="success">{done}</Alert><Link to="/login" className="btn btn-primary btn-block">Sign in</Link></>
      ) : (
        <form onSubmit={submit} className="auth-form">
          {errors._form && <Alert type="error">{errors._form} <Link to="/forgot-password">Request a new link</Link></Alert>}
          <Field label="New password" error={errors.password} hint="At least 10 characters.">{(p) => <input {...p} type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}</Field>
          <Field label="Confirm new password" error={errors.confirm}>{(p) => <input {...p} type="password" autoComplete="new-password" required value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />}</Field>
          <button className="btn btn-primary btn-block btn-lg" disabled={busy}>{busy ? <Spinner size="sm" /> : 'Update password'}</button>
        </form>
      )}
    </AuthCard>
  );
}
