import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { Alert, Field, Spinner } from '../../components/common/ui';
import AuthCard from './AuthCard';

export default function ForgotPasswordPage() {
  useDocumentTitle('Reset password');
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setMsg((await api.post('/auth/forgot-password', { email })).data.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Forgot your password?" subtitle="Enter your email and we’ll send a secure, single-use reset link." footer={<Link to="/login">Back to sign in</Link>}>
      {msg ? <Alert type="success">{msg}</Alert> : (
        <form onSubmit={submit} className="auth-form">
          {error && <Alert type="error">{error}</Alert>}
          <Field label="Email">{(p) => <input {...p} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <button className="btn btn-primary btn-block btn-lg" disabled={busy || !email}>{busy ? <Spinner size="sm" /> : 'Send reset link'}</button>
        </form>
      )}
    </AuthCard>
  );
}
