import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { api, apiUrl, errorMessage } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { DownloadIcon, ShieldIcon, TrashIcon } from '../../components/common/Icons';
import { Alert, ErrorState, Field, Modal, PageLoader, Spinner } from '../../components/common/ui';

function describeAgent(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS';
  return `${browser} on ${os}`;
}

export default function AccountSecurity() {
  useDocumentTitle('Privacy & security');
  const { setUser } = useAuth();
  const { notify } = useUI();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [deleteError, setDeleteError] = useState(null);
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api.get('/account/sessions') });

  const revoke = useMutation({
    mutationFn: (id) => api.del(`/account/sessions/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sessions'] });
      notify('Device signed out.');
    },
    onError: (err) => notify(errorMessage(err), { type: 'error' }),
  });
  const revokeOthers = useMutation({
    mutationFn: () => api.post('/account/sessions/revoke-others'),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['sessions'] });
      notify(`Signed out ${res.data.revoked} other device${res.data.revoked === 1 ? '' : 's'}.`);
    },
  });
  const deleteAccount = useMutation({
    mutationFn: () => api.del('/account', { password }),
    onSuccess: () => {
      setUser(null);
      notify('Your account has been deleted. We’re sorry to see you go.', { type: 'info' });
      navigate('/', { replace: true });
    },
    onError: (err) => setDeleteError(errorMessage(err)),
  });

  return (
    <div className="settings-grid">
      <section className="card span-2">
        <div className="card-head">
          <h2><ShieldIcon size={18} /> Signed-in devices</h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => revokeOthers.mutate()} disabled={revokeOthers.isPending}>Sign out all other devices</button>
        </div>
        {sessions.isLoading ? <PageLoader /> : sessions.isError ? <ErrorState error={sessions.error} onRetry={sessions.refetch} /> : (
          <ul className="session-list">
            {sessions.data.data.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{describeAgent(s.userAgent)}</strong> {s.current && <span className="pill pill-confirmed">This device</span>}
                  <span className="muted small">IP {s.ip || 'unknown'} · signed in {formatDateTime(s.createdAt)} · last active {formatDateTime(s.lastSeenAt)}</span>
                </div>
                {!s.current && <button type="button" className="btn btn-ghost btn-sm" onClick={() => revoke.mutate(s.id)}>Sign out</button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2><DownloadIcon size={18} /> Download your data</h2>
        <p className="muted">Get a copy of your profile, bookings, reviews, watchlist and RSVPs as a JSON file.</p>
        <a className="btn btn-secondary" href={apiUrl('/account/export')} download>Download my data</a>
      </section>

      <section className="card danger-zone">
        <h2><TrashIcon size={18} /> Delete account</h2>
        <p className="muted">Permanently delete your account, reviews, watchlist and RSVPs. Completed purchase records are retained for accounting but detached from you.</p>
        <button type="button" className="btn btn-danger-outline" onClick={() => setDeleteOpen(true)}>Delete my account</button>
      </section>

      {deleteOpen && (
        <Modal
          title="Delete your account?"
          size="sm"
          onClose={() => setDeleteOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setDeleteOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-danger" disabled={!password || deleteAccount.isPending} onClick={() => deleteAccount.mutate()}>
                {deleteAccount.isPending ? <Spinner size="sm" /> : 'Delete permanently'}
              </button>
            </>
          }
        >
          <p>This cannot be undone. Enter your password to confirm.</p>
          {deleteError && <Alert type="error">{deleteError}</Alert>}
          <Field label="Password">{(p) => <input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        </Modal>
      )}
    </div>
  );
}
