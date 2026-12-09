import { useEffect, useId, useRef } from 'react';
import { Link } from 'react-router';
import { initials } from '../../lib/format';
import { AlertIcon, ChevronLeftIcon, ChevronRightIcon, FilmIcon, XIcon } from './Icons';

export function Spinner({ label = 'Loading', size = 'md' }) {
  return (
    <span className={`spinner spinner-${size}`} role="status">
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function PageLoader({ label = 'Loading…' }) {
  return (
    <div className="page-loader">
      <Spinner size="lg" label={label} />
      <p>{label}</p>
    </div>
  );
}

export function EmptyState({ icon: Icon = FilmIcon, title, children, action }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Icon size={32} />
      </div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = 'We could not load this' }) {
  return (
    <div className="empty-state error-state" role="alert">
      <div className="empty-icon">
        <AlertIcon size={32} />
      </div>
      <h3>{error?.status === 404 ? 'Not found' : title}</h3>
      <p>{error?.message || 'Please try again.'}</p>
      {onRetry && error?.status !== 404 && (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      )}
      {error?.status === 404 && (
        <Link className="btn btn-secondary" to="/">
          Back to home
        </Link>
      )}
    </div>
  );
}

export function Alert({ type = 'info', children }) {
  return (
    <div className={`alert alert-${type}`} role={type === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function Pagination({ page, totalPages, onChange }) {
  if (!totalPages || totalPages <= 1) return null;
  return (
    <nav className="pagination" aria-label="Pagination">
      <button type="button" className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeftIcon size={16} /> Previous
      </button>
      <span className="pagination-status">
        Page {page} of {totalPages}
      </span>
      <button type="button" className="btn btn-ghost btn-sm" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        Next <ChevronRightIcon size={16} />
      </button>
    </nav>
  );
}

/** Accessible dialog: focus is trapped inside, Escape closes, focus returns to the opener. */
export function Modal({ title, onClose, children, footer, size = 'md' }) {
  const ref = useRef(null);
  const titleId = useId();
  // Keep the latest onClose without re-running the focus-trap effect (which would steal focus).
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const opener = document.activeElement;
    const node = ref.current;
    const focusables = () =>
      [...node.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])')];
    (focusables()[1] || focusables()[0] || node).focus();
    const onKey = (e) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab') {
        const items = focusables();
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('modal-open');
      opener?.focus?.();
    };
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal modal-${size}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1}>
        <header className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <XIcon size={20} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ title, children, confirmLabel = 'Confirm', danger, busy, onConfirm, onClose }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Keep it
          </button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>
            {busy ? <Spinner size="sm" /> : confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

/** Label + control + hint/error, wired up with ids for screen readers. */
export function Field({ label, error, hint, children, className = '' }) {
  const id = useId();
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  const control = typeof children === 'function' ? children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': describedBy }) : children;
  return (
    <div className={`field ${error ? 'field-error' : ''} ${className}`}>
      <label htmlFor={id}>{label}</label>
      {control}
      {error ? (
        <p className="field-msg error" id={`${id}-err`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="field-msg" id={`${id}-hint`}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export function Avatar({ name, size = 40 }) {
  // Deterministic hue from the name: no third-party avatar service, nothing leaks.
  let h = 0;
  for (const ch of name || '') h = (h * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span className="avatar" style={{ width: size, height: size, background: `hsl(${h} 55% 32%)`, fontSize: size * 0.38 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function ScoreBadge({ score, label, size = 'md' }) {
  if (score === null || score === undefined) return null;
  const tone = score >= 85 ? 'high' : score >= 65 ? 'mid' : 'low';
  return (
    <span className={`score-badge score-${tone} score-${size}`} title={label}>
      {score}
      <small>%</small>
    </span>
  );
}

export function StatusPill({ status }) {
  const labels = {
    confirmed: 'Confirmed', held: 'Awaiting payment', cancelled: 'Cancelled', expired: 'Expired', scheduled: 'Scheduled',
    published: 'Published', hidden: 'Hidden', now_showing: 'Now showing', coming_soon: 'Coming soon', archived: 'Archived',
  };
  return <span className={`pill pill-${status}`}>{labels[status] || status}</span>;
}

export function SectionHeader({ title, subtitle, action, eyebrow }) {
  return (
    <div className="section-header">
      <div>
        {eyebrow && <span className="section-eyebrow">{eyebrow}</span>}
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

/** Centred cinematic page header: icon eyebrow, display title, lede and optional controls. */
export function PageHero({ icon: Icon, eyebrow, title, children, actions }) {
  return (
    <header className="page-hero">
      {eyebrow && (
        <span className="page-hero-eyebrow">
          {Icon && <Icon size={16} />} {eyebrow}
        </span>
      )}
      <h1>{title}</h1>
      {children && <p>{children}</p>}
      {actions && <div className="page-hero-actions">{actions}</div>}
    </header>
  );
}
