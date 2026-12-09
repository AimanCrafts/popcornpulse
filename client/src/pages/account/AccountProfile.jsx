import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { api, ApiError, errorMessage } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { Alert, Field, Spinner } from '../../components/common/ui';

export default function AccountProfile() {
  useDocumentTitle('Profile');
  const { user, setUser } = useAuth();
  const { notify } = useUI();
  const [profile, setProfile] = useState({ fullName: user.fullName, phone: user.phone || '' });
  const [pErrors, setPErrors] = useState({});
  const [pBusy, setPBusy] = useState(false);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [pwErrors, setPwErrors] = useState({});
  const [pwBusy, setPwBusy] = useState(false);

  const saveProfile = async (e) => {
    e.preventDefault();
    setPBusy(true);
    setPErrors({});
    try {
      const res = await api.patch('/account/profile', { fullName: profile.fullName, phone: profile.phone });
      setUser(res.data);
      notify('Profile saved.');
    } catch (err) {
      setPErrors(err instanceof ApiError ? { ...err.fieldErrors, _form: err.message } : { _form: errorMessage(err) });
    } finally {
      setPBusy(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    if (pw.newPassword !== pw.confirm) return setPwErrors({ confirm: 'Passwords do not match.' });
    setPwBusy(true);
    setPwErrors({});
    try {
      await api.post('/account/password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword });
      setPw({ currentPassword: '', newPassword: '', confirm: '' });
      notify('Password changed. Your other devices were signed out.');
    } catch (err) {
      setPwErrors(err instanceof ApiError ? { ...err.fieldErrors, _form: err.message } : { _form: errorMessage(err) });
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <div className="settings-grid">
      <form className="card" onSubmit={saveProfile}>
        <h2>Personal details</h2>
        {pErrors._form && <Alert type="error">{pErrors._form}</Alert>}
        <Field label="Full name" error={pErrors.fullName}>{(p) => <input {...p} required maxLength={80} autoComplete="name" value={profile.fullName} onChange={(e) => setProfile({ ...profile, fullName: e.target.value })} />}</Field>
        <Field label="Email" hint="Contact support to change the email on your account."><input value={user.email} disabled /></Field>
        <Field label="Phone (optional)" error={pErrors.phone} hint="Used to prefill checkout and for showtime changes.">{(p) => <input {...p} type="tel" maxLength={20} autoComplete="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} />}</Field>
        <button className="btn btn-primary" disabled={pBusy}>{pBusy ? <Spinner size="sm" /> : 'Save profile'}</button>
      </form>

      <form className="card" onSubmit={changePassword}>
        <h2>Change password</h2>
        {pwErrors._form && <Alert type="error">{pwErrors._form}</Alert>}
        <Field label="Current password" error={pwErrors.currentPassword}>{(p) => <input {...p} type="password" required autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />}</Field>
        <Field label="New password" error={pwErrors.newPassword} hint="At least 10 characters.">{(p) => <input {...p} type="password" required minLength={10} maxLength={128} autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />}</Field>
        <Field label="Confirm new password" error={pwErrors.confirm}>{(p) => <input {...p} type="password" required autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />}</Field>
        <button className="btn btn-primary" disabled={pwBusy}>{pwBusy ? <Spinner size="sm" /> : 'Update password'}</button>
      </form>
    </div>
  );
}
