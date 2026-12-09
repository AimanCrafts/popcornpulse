import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useUI } from '../../context/UIContext';
import { api, ApiError, errorMessage } from '../../lib/api';
import { StarIcon } from '../common/Icons';
import { Alert, Field, ScoreBadge, Spinner } from '../common/ui';

const AXES = [
  ['story', 'Story & screenplay', 0.3],
  ['visuals', 'Visuals & scale', 0.25],
  ['sound', 'Sound & score', 0.2],
  ['entertainment', 'Popcorn fun', 0.25],
];

function StarInput({ label, value, onChange }) {
  return (
    <fieldset className="star-input">
      <legend>{label}</legend>
      {[1, 2, 3, 4, 5].map((n) => (
        <label key={n} className={n <= value ? 'on' : ''}>
          <input type="radio" name={label} value={n} checked={value === n} onChange={() => onChange(n)} />
          <StarIcon size={20} />
          <span className="sr-only">{n} star{n > 1 ? 's' : ''}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Create (movieId) or edit (existing) a review. */
export default function ReviewForm({ movieId, existing, onDone, onCancel }) {
  const { notify } = useUI();
  const queryClient = useQueryClient();
  const tags = useQuery({ queryKey: ['review-tags'], queryFn: () => api.get('/reviews/tags'), staleTime: Infinity });
  const [form, setForm] = useState(() => ({
    ratings: existing?.ratings || { story: 4, visuals: 4, sound: 4, entertainment: 4 },
    headline: existing?.headline || '',
    body: existing?.body || '',
    containsSpoilers: existing?.containsSpoilers || false,
    tags: existing?.tags || [],
  }));
  const [errors, setErrors] = useState({});

  const score = Math.round(AXES.reduce((s, [k, , w]) => s + form.ratings[k] * w, 0) * 20);

  const save = useMutation({
    mutationFn: () => (existing ? api.patch(`/reviews/${existing.id}`, form) : api.post('/reviews', { ...form, movieId })),
    onSuccess: () => {
      notify(existing ? 'Your review was updated.' : 'Thanks! Your review is live.');
      queryClient.invalidateQueries({ queryKey: ['reviews'] });
      queryClient.invalidateQueries({ queryKey: ['movie'] });
      queryClient.invalidateQueries({ queryKey: ['my-reviews'] });
      onDone?.();
    },
    onError: (err) => setErrors(err instanceof ApiError ? { ...err.fieldErrors, _form: err.message } : { _form: errorMessage(err) }),
  });

  const toggleTag = (t) =>
    setForm((f) => ({ ...f, tags: f.tags.includes(t) ? f.tags.filter((x) => x !== t) : f.tags.length >= 5 ? f.tags : [...f.tags, t] }));

  return (
    <form
      className="review-form"
      onSubmit={(e) => {
        e.preventDefault();
        setErrors({});
        save.mutate();
      }}
    >
      {errors._form && <Alert type="error">{errors._form}</Alert>}
      <div className="review-form-grid">
        <div className="star-grid">
          {AXES.map(([k, label]) => (
            <StarInput key={k} label={label} value={form.ratings[k]} onChange={(n) => setForm((f) => ({ ...f, ratings: { ...f.ratings, [k]: n } }))} />
          ))}
          <div className="live-score">
            <ScoreBadge score={score} size="lg" />
            <span>Your Pulse score</span>
          </div>
        </div>
        <div>
          <Field label="Headline" error={errors.headline}>
            {(p) => <input {...p} value={form.headline} maxLength={120} required minLength={3} onChange={(e) => setForm({ ...form, headline: e.target.value })} />}
          </Field>
          <Field label="Your review" error={errors.body} hint={`${form.body.length}/4000 · at least 20 characters`}>
            {(p) => <textarea {...p} rows={5} value={form.body} maxLength={4000} required minLength={20} onChange={(e) => setForm({ ...form, body: e.target.value })} />}
          </Field>
          <label className="checkbox">
            <input type="checkbox" checked={form.containsSpoilers} onChange={(e) => setForm({ ...form, containsSpoilers: e.target.checked })} />
            Contains spoilers (readers must click to reveal)
          </label>
        </div>
      </div>
      {tags.data && (
        <fieldset className="tag-picker">
          <legend>Tags (up to 5)</legend>
          {tags.data.data.map((t) => (
            <button key={t} type="button" aria-pressed={form.tags.includes(t)} onClick={() => toggleTag(t)}>
              {t}
            </button>
          ))}
        </fieldset>
      )}
      <div className="form-actions">
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={save.isPending}>
          {save.isPending ? <Spinner size="sm" /> : existing ? 'Save changes' : 'Publish review'}
        </button>
      </div>
    </form>
  );
}
