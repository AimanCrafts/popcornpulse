import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useDebounced, useDocumentTitle } from '../../lib/hooks';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { EmptyState, ErrorState, PageLoader, Pagination, ScoreBadge, StatusPill } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { EyeIcon, EyeOffIcon, SearchIcon, StarIcon } from '../../components/common/Icons';

export default function AdminReviews() {
  useDocumentTitle('Reviews · Back office');
  const { isAdmin } = useAuth();
  const { notify } = useUI();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const search = useDebounced(q.trim(), 300);
  const list = useQuery({
    queryKey: ['admin', 'reviews', { search, status, page }],
    queryFn: () => api.get('/admin/reviews', { q: search, status, page }),
    placeholderData: (prev) => prev,
  });
  const moderate = useMutation({
    mutationFn: ({ id, status: s }) => api.patch(`/admin/reviews/${id}`, { status: s }),
    onSuccess: (res) => {
      notify(res.data.status === 'hidden' ? 'Review hidden from the public.' : 'Review published again.');
      qc.invalidateQueries({ queryKey: ['admin', 'reviews'] });
      qc.invalidateQueries({ queryKey: ['reviews'] });
    },
    onError: (e) => notify(errorMessage(e), { type: 'error' }),
  });

  return (
    <>
      <AdminHeader title="Review moderation" subtitle="Hidden reviews disappear from public pages and scores but are kept for the record." />
      <div className="toolbar">
        <label className="search-input">
          <SearchIcon size={18} /><span className="sr-only">Search reviews</span>
          <input className="input" type="search" placeholder="Text, movie or author" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </label>
        <label>
          <span className="sr-only">Status</span>
          <select className="input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All</option><option value="published">Published</option><option value="hidden">Hidden</option>
          </select>
        </label>
      </div>
      {list.isLoading ? <PageLoader /> : list.isError ? <ErrorState error={list.error} onRetry={list.refetch} /> : list.data.data.length === 0 ? (
        <EmptyState icon={StarIcon} title="No reviews match" />
      ) : (
        <>
          <ul className="mod-list">
            {list.data.data.map((r) => (
              <li key={r.id} className={`panel mod-item ${r.status === 'hidden' ? 'is-hidden' : ''}`}>
                <div className="mod-head">
                  <ScoreBadge score={r.pulseScore} label="Pulse Score" size="sm" />
                  <div>
                    <strong>{r.headline}</strong>
                    <div className="muted small">
                      <Link to={`/movies/${r.movie.slug}`}>{r.movie.title}</Link> · {r.author.name} ({r.authorEmail}) · {timeAgo(r.createdAt)}
                      {r.verifiedViewer && ' · verified viewer'}{r.containsSpoilers && ' · spoilers'} · {r.helpfulCount} helpful
                    </div>
                  </div>
                  <StatusPill status={r.status} />
                </div>
                <p className="mod-body">{r.body}</p>
                <div className="mod-foot">
                  <span className="muted small">
                    Story {r.ratings.story} · Visuals {r.ratings.visuals} · Sound {r.ratings.sound} · Entertainment {r.ratings.entertainment}
                    {r.tags.length > 0 && ` · ${r.tags.join(', ')}`}
                  </span>
                  {isAdmin && (
                    r.status === 'published' ? (
                      <button type="button" className="btn btn-ghost btn-sm danger-text" disabled={moderate.isPending} onClick={() => moderate.mutate({ id: r.id, status: 'hidden' })}>
                        <EyeOffIcon size={14} /> Hide
                      </button>
                    ) : (
                      <button type="button" className="btn btn-ghost btn-sm" disabled={moderate.isPending} onClick={() => moderate.mutate({ id: r.id, status: 'published' })}>
                        <EyeIcon size={14} /> Publish
                      </button>
                    )
                  )}
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={page} totalPages={list.data.meta.totalPages} onChange={setPage} />
        </>
      )}
    </>
  );
}
