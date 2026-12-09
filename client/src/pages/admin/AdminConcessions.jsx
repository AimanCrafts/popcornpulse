import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { money } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { useUI } from '../../context/UIContext';
import { Alert, ConfirmDialog, EmptyState, ErrorState, Field, Modal, PageLoader, Spinner } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { EditIcon, PlusIcon, PopcornIcon, TrashIcon } from '../../components/common/Icons';

const CATEGORIES = ['Popcorn', 'Beverages', 'Snacks', 'Combos', 'Desserts'];

function ConcessionForm({ item, onClose }) {
  const { notify } = useUI();
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: item?.name || '', description: item?.description || '', category: item?.category || 'Popcorn',
    price: item ? (item.priceCents / 100).toFixed(2) : '', calories: item?.calories ?? '', dietary: (item?.dietary || []).join(', '),
    badge: item?.badge || '', imageUrl: item?.imageUrl || '', isAvailable: item?.isAvailable ?? true, sortOrder: item?.sortOrder ?? 0,
  });
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(), description: f.description.trim(), category: f.category, priceCents: Math.round(Number(f.price) * 100),
        calories: f.calories === '' ? null : Number(f.calories), dietary: f.dietary.split(',').map((s) => s.trim()).filter(Boolean),
        badge: f.badge.trim() || null, imageUrl: f.imageUrl.trim() || null, isAvailable: f.isAvailable, sortOrder: Number(f.sortOrder) || 0,
      };
      return item ? api.patch(`/admin/concessions/${item.id}`, body) : api.post('/admin/concessions', body);
    },
    onSuccess: () => {
      notify(item ? 'Item updated.' : 'Item added to the menu.');
      qc.invalidateQueries({ queryKey: ['admin', 'concessions'] });
      qc.invalidateQueries({ queryKey: ['concessions'] });
      onClose();
    },
  });
  const fe = save.error?.fieldErrors || {};
  return (
    <Modal title={item ? `Edit ${item.name}` : 'Add a menu item'} onClose={onClose} footer={
      <>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button type="submit" form="conc-form" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? <Spinner size="sm" /> : 'Save'}</button>
      </>
    }>
      <form id="conc-form" className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="form-row">
          <Field label="Name" error={fe.name}>{(a) => <input {...a} className="input" required maxLength={100} value={f.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label="Category" error={fe.category}>{(a) => <select {...a} className="input" value={f.category} onChange={(e) => set({ category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
        </div>
        <Field label="Description" error={fe.description}>{(a) => <textarea {...a} className="input" rows={2} maxLength={500} value={f.description} onChange={(e) => set({ description: e.target.value })} />}</Field>
        <div className="form-row three">
          <Field label="Price" error={fe.priceCents}>{(a) => <input {...a} className="input" type="number" min="0" max="1000" step="0.01" required value={f.price} onChange={(e) => set({ price: e.target.value })} />}</Field>
          <Field label="Calories" error={fe.calories}>{(a) => <input {...a} className="input" type="number" min="0" max="10000" value={f.calories} onChange={(e) => set({ calories: e.target.value })} />}</Field>
          <Field label="Sort order" error={fe.sortOrder}>{(a) => <input {...a} className="input" type="number" min="0" max="10000" value={f.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />}</Field>
        </div>
        <div className="form-row">
          <Field label="Dietary tags" hint="Comma separated, e.g. Vegan, Gluten-free" error={fe.dietary}>{(a) => <input {...a} className="input" value={f.dietary} onChange={(e) => set({ dietary: e.target.value })} />}</Field>
          <Field label="Badge" hint="Optional, e.g. Best seller" error={fe.badge}>{(a) => <input {...a} className="input" maxLength={40} value={f.badge} onChange={(e) => set({ badge: e.target.value })} />}</Field>
        </div>
        <Field label="Image URL (https)" error={fe.imageUrl}>{(a) => <input {...a} className="input" type="url" pattern="https://.*" value={f.imageUrl} onChange={(e) => set({ imageUrl: e.target.value })} />}</Field>
        <label className="checkbox"><input type="checkbox" checked={f.isAvailable} onChange={(e) => set({ isAvailable: e.target.checked })} /><span>Available to order</span></label>
        {save.isError && <Alert type="error">{errorMessage(save.error)}</Alert>}
      </form>
    </Modal>
  );
}

export default function AdminConcessions() {
  useDocumentTitle('Concessions · Back office');
  const { notify } = useUI();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(undefined);
  const [deleting, setDeleting] = useState(null);
  const q = useQuery({ queryKey: ['admin', 'concessions'], queryFn: () => api.get('/admin/concessions').then((r) => r.data) });
  const toggle = useMutation({
    mutationFn: (item) => api.patch(`/admin/concessions/${item.id}`, { isAvailable: !item.isAvailable }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'concessions'] }),
    onError: (e) => notify(errorMessage(e), { type: 'error' }),
  });
  const remove = useMutation({
    mutationFn: (id) => api.del(`/admin/concessions/${id}`),
    onSuccess: () => { notify('Item deleted.'); setDeleting(null); qc.invalidateQueries({ queryKey: ['admin', 'concessions'] }); },
    onError: (e) => { notify(errorMessage(e), { type: 'error' }); setDeleting(null); },
  });

  return (
    <>
      <AdminHeader title="Concessions" subtitle="Menu items offered at checkout. Prices are snapshotted on each order." actions={
        <button type="button" className="btn btn-primary" onClick={() => setEditing(null)}><PlusIcon size={16} /> Add item</button>
      } />
      {q.isLoading ? <PageLoader /> : q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.data.length === 0 ? (
        <EmptyState icon={PopcornIcon} title="The menu is empty" />
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th scope="col">Item</th><th scope="col">Category</th><th scope="col" className="num">Price</th><th scope="col">Available</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {q.data.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div className="cell-media">
                      {c.imageUrl ? <img src={c.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="poster-ph"><PopcornIcon size={16} /></span>}
                      <div><strong>{c.name}</strong>{c.badge && <span className="tag">{c.badge}</span>}<div className="muted small">{c.description}</div></div>
                    </div>
                  </td>
                  <td>{c.category}</td>
                  <td className="num">{money(c.priceCents)}</td>
                  <td>
                    <label className="switch">
                      <input type="checkbox" role="switch" checked={c.isAvailable} onChange={() => toggle.mutate(c)} aria-label={`${c.name} available`} />
                      <span />
                    </label>
                  </td>
                  <td className="row-actions">
                    <button type="button" className="icon-btn" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><EditIcon size={16} /></button>
                    <button type="button" className="icon-btn danger" aria-label={`Delete ${c.name}`} onClick={() => setDeleting(c)}><TrashIcon size={16} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing !== undefined && <ConcessionForm item={editing} onClose={() => setEditing(undefined)} />}
      {deleting && (
        <ConfirmDialog title={`Delete ${deleting.name}?`} danger confirmLabel="Delete" busy={remove.isPending} onConfirm={() => remove.mutate(deleting.id)} onClose={() => setDeleting(null)}>
          <p>Items that appear on past orders cannot be deleted. Mark them unavailable instead.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
