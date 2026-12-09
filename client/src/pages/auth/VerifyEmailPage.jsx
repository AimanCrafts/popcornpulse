import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../context/AuthContext';
import { api, errorMessage } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { CheckIcon } from '../../components/common/Icons';
import { Alert, Spinner } from '../../components/common/ui';
import AuthCard from './AuthCard';

export default function VerifyEmailPage() {
  useDocumentTitle('Confirm email');
  const [params] = useSearchParams();
  const { setUser } = useAuth();
  const token = params.get('token');
  const [state, setState] = useState(() => (token ? { status: 'pending' } : { status: 'error', message: 'This link is incomplete.' }));
  const started = useRef(false);

  useEffect(() => {
    // Verification is a POST triggered by this page, so link-scanning bots that
    // merely GET the URL cannot consume the token.
    if (started.current) return;
    started.current = true;
    if (!token) return;
    api
      .post('/auth/verify-email', { token })
      .then((res) => {
        setUser(res.data.user);
        setState({ status: 'ok', name: res.data.user.fullName });
      })
      .catch((err) => setState({ status: 'error', message: errorMessage(err) }));
  }, [token, setUser]);

  return (
    <AuthCard title={state.status === 'ok' ? 'Email confirmed' : 'Confirming your email'}>
      {state.status === 'pending' && <Spinner size="lg" />}
      {state.status === 'ok' && (
        <div className="auth-success">
          <CheckIcon size={36} />
          <p>Welcome aboard, {state.name.split(' ')[0]}! Your account is active and you’re signed in.</p>
          <Link className="btn btn-primary btn-block" to="/movies">Find a movie</Link>
        </div>
      )}
      {state.status === 'error' && (
        <>
          <Alert type="error">{state.message}</Alert>
          <Link className="btn btn-secondary btn-block" to="/login">Go to sign in</Link>
        </>
      )}
    </AuthCard>
  );
}
