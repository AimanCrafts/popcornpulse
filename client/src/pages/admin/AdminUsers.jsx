import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { formatDateOnly, timeAgo } from '../../lib/format';
import { useDebounced, useDocumentTitle } from '../../lib/hooks';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { Avatar, ConfirmDialog, EmptyState, ErrorState, PageLoader, Pagination } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { LockIcon, SearchIcon, UsersIcon } from '../../components/common/Icons';

export default function AdminUsers() {
  useDocumentTitle('Users · Back office');
  const { user: me } = useAuth();
  const { notify } = useUI();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(null); // { user, patch, title, body }
  const search = useDebounced(q.trim(), 300);
  const list = useQuery({
    queryKey: ['admin', 'users', { search, role, page }],
    queryFn: () => api.get('/admin/users', { q: search, role, page }),
    placeholderData: (prev) => prev,
  });
  const update = useMutation({
    mutationFn: ({ id, patch }) => api.patch(`/admin/users/${id}`, patch),
    onSuccess: () => {
      notify('User updated. Any open sessions were signed out where required.');
      qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      setPending(null);
    },
    onError: (e) => { notify(errorMessage(e), { type: 'error' }); setPending(null); },
  });

  const askRole = (u, newRole) =>
    setPending({ user: u, patch: { role: newRole }, title: `Make ${u.fullName} ${newRole === 'admin' ? 'an admin' : `a ${newRole}`}?`, body: 'Their current sessions are revoked so the new permissions apply immediately.' });
  const askActive = (u) =>
    setPending({
      user: u,
      patch: { isActive: !u.isActive },
      title: u.isActive ? `Deactivate ${u.fullName}?` : `Reactivate ${u.fullName}?`,
      body: u.isActive ? 'They are signed out everywhere and cannot sign in until reactivated. Their bookings remain valid.' : 'They will be able to sign in again.',
      danger: u.isActive,
    });

  return (
    <>
      <AdminHeader title="Users" subtitle="Roles: customer < staff (operations, check-in) < admin (everything)." />
      <div className="toolbar">
        <label className="search-input">
          <SearchIcon size={18} /><span className="sr-only">Search users</span>
          <input className="input" type="search" placeholder="Name or email" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </label>
        <label>
          <span className="sr-only">Role</span>
          <select className="input" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}>
            <option value="">All roles</option><option value="customer">Customers</option><option value="staff">Staff</option><option value="admin">Admins</option>
          </select>
        </label>
      </div>
      {list.isLoading ? <PageLoader /> : list.isError ? <ErrorState error={list.error} onRetry={list.refetch} /> : list.data.data.length === 0 ? (
        <EmptyState icon={UsersIcon} title="No users match" />
      ) : (
        <>
          <p className="muted small">{list.data.meta.total.toLocaleString()} users</p>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th scope="col">User</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col" className="num">Bookings</th><th scope="col">Last sign-in</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {list.data.data.map((u) => {
                  const self = u.id === me.id;
                  return (
                    <tr key={u.id} className={u.isActive ? '' : 'is-past'}>
                      <td>
                        <div className="cell-media">
                          <Avatar name={u.fullName} size={32} />
                          <div><strong>{u.fullName}</strong>{self && <span className="tag">You</span>}<div className="muted small">{u.email} · joined {formatDateOnly(u.createdAt)}</div></div>
                        </div>
                      </td>
                      <td>
                        <label>
                          <span className="sr-only">Role for {u.fullName}</span>
                          <select className="input input-sm" value={u.role} disabled={self || update.isPending} onChange={(e) => askRole(u, e.target.value)}>
                            <option value="customer">Customer</option><option value="staff">Staff</option><option value="admin">Admin</option>
                          </select>
                        </label>
                      </td>
                      <td className="nowrap">
                        {u.isActive ? <span className="pill pill-confirmed">Active</span> : <span className="pill pill-cancelled">Deactivated</span>}
                        {!u.emailVerified && <span className="tag">Unverified</span>}
                        {u.locked && <span className="tag tag-warn"><LockIcon size={12} /> Locked</span>}
                      </td>
                      <td className="num">{u.bookingCount}</td>
                      <td className="nowrap">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : <span className="muted">Never</span>}</td>
                      <td className="row-actions">
                        {u.locked && (
                          <button type="button" className="btn btn-ghost btn-sm" disabled={update.isPending} onClick={() => update.mutate({ id: u.id, patch: { unlock: true } })}>Unlock</button>
                        )}
                        {!self && (
                          <button type="button" className={`btn btn-ghost btn-sm ${u.isActive ? 'danger-text' : ''}`} onClick={() => askActive(u)}>
                            {u.isActive ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={list.data.meta.totalPages} onChange={setPage} />
        </>
      )}
      {pending && (
        <ConfirmDialog title={pending.title} danger={pending.danger} busy={update.isPending} onConfirm={() => update.mutate({ id: pending.user.id, patch: pending.patch })} onClose={() => setPending(null)}>
          <p>{pending.body}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
