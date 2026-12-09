import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useUI } from '../../context/UIContext';
import { api, errorMessage } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { EditIcon, SparklesIcon, TrashIcon } from '../../components/common/Icons';
import { ConfirmDialog, EmptyState, ErrorState, PageLoader, StatusPill } from '../../components/common/ui';
import ReviewCard from '../../components/reviews/ReviewCard';
import ReviewForm from '../../components/reviews/ReviewForm';

export default function AccountReviews() {
  useDocumentTitle('My reviews');
  const { notify } = useUI();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const q = useQuery({ queryKey: ['my-reviews'], queryFn: () => api.get('/account/reviews') });
  const del = useMutation({
    mutationFn: (id) => api.del(`/reviews/${id}`),
    onSuccess: () => {
      setDeleting(null);
      queryClient.invalidateQueries({ queryKey: ['my-reviews'] });
      queryClient.invalidateQueries({ queryKey: ['reviews'] });
      notify('Review deleted.');
    },
    onError: (err) => notify(errorMessage(err), { type: 'error' }),
  });
  if (q.isLoading) return <PageLoader />;
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} />;
  if (!q.data.data.length) return <EmptyState icon={SparklesIcon} title="No reviews yet" action={<Link to="/movies" className="btn btn-primary">Find a movie to review</Link>} />;
  return (
    <div className="review-list">
      {q.data.data.map((r) =>
        editing === r.id ? (
          <div key={r.id} className="card">
            <h3>Editing your review of {r.movie.title}</h3>
            <ReviewForm existing={r} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
          </div>
        ) : (
          <ReviewCard
            key={r.id}
            review={r}
            showMovie
            actions={
              <div className="row-actions">
                {r.status === 'hidden' && <StatusPill status="hidden" />}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(r.id)}><EditIcon size={14} /> Edit</button>
                <button type="button" className="btn btn-ghost btn-sm danger" onClick={() => setDeleting(r)}><TrashIcon size={14} /> Delete</button>
              </div>
            }
          />
        ),
      )}
      {deleting && (
        <ConfirmDialog title="Delete review?" danger confirmLabel="Delete" busy={del.isPending} onConfirm={() => del.mutate(deleting.id)} onClose={() => setDeleting(null)}>
          Your review of <strong>{deleting.movie.title}</strong> will be permanently removed.
        </ConfirmDialog>
      )}
    </div>
  );
}
