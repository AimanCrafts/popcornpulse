import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useDebounced, useDocumentTitle } from '../../lib/hooks';
import { EmptyState, ErrorState, PageLoader, Pagination } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { ListIcon } from '../../components/common/Icons';

const PREFIXES = [
  ['', 'All actions'],
  ['auth.', 'Authentication'],
  ['booking.', 'Bookings'],
  ['staff.', 'Check-in'],
  ['admin.', 'Admin changes'],
  ['account.', 'Account changes'],
  ['review.', 'Reviews'],
];

const tone = (action) => (/(fail|forged|locked|denied)/.test(action) ? 'bad' : /(cancel|delete|deactivat|revok)/.test(action) ? 'warn' : '');

export default function AdminAudit() {
  useDocumentTitle('Audit log · Back office');
  const [prefix, setPrefix] = useState('');
  const [custom, setCustom] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const action = useDebounced(custom.trim() || prefix, 300);
  const list = useQuery({
    queryKey: ['admin', 'audit', { action, page }],
    queryFn: () => api.get('/admin/audit-logs', { action, page }),
    placeholderData: (prev) => prev,
  });

  return (
    <>
      <AdminHeader title="Audit log" subtitle="Append-only: the application's database role cannot modify or delete these records." />
      <div className="toolbar">
        <label>
          <span className="sr-only">Category</span>
          <select className="input" value={prefix} onChange={(e) => { setPrefix(e.target.value); setCustom(''); setPage(1); }}>
            {PREFIXES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">Action starts with</span>
          <input className="input mono" placeholder="action prefix, e.g. auth.login" maxLength={80} value={custom} onChange={(e) => { setCustom(e.target.value); setPage(1); }} />
        </label>
      </div>
      {list.isLoading ? <PageLoader /> : list.isError ? <ErrorState error={list.error} onRetry={list.refetch} /> : list.data.data.length === 0 ? (
        <EmptyState icon={ListIcon} title="No entries" />
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table compact">
              <thead><tr><th scope="col">When</th><th scope="col">Action</th><th scope="col">Actor</th><th scope="col">Target</th><th scope="col">IP</th></tr></thead>
              <tbody>
                {list.data.data.map((l) => (
                  <Fragment key={l.id}>
                    <tr>
                      <td className="nowrap">{formatDateTime(l.createdAt)}</td>
                      <td>
                        <button type="button" className={`link-btn mono audit-${tone(l.action)}`} aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>
                          {l.action}
                        </button>
                      </td>
                      <td>{l.actorEmail || <span className="muted">anonymous</span>}</td>
                      <td className="mono small">{l.entityType ? `${l.entityType}:${(l.entityId || '').slice(0, 8)}` : '—'}</td>
                      <td className="mono small">{l.ip || '—'}</td>
                    </tr>
                    {open === l.id && (
                      <tr className="audit-detail">
                        <td colSpan={5}>
                          <pre>{JSON.stringify({ entityId: l.entityId, metadata: l.metadata, userAgent: l.userAgent }, null, 2)}</pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={list.data.meta.totalPages} onChange={setPage} />
        </>
      )}
    </>
  );
}
