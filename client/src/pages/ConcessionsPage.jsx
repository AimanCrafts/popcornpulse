import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useUI } from '../context/UIContext';
import { api } from '../lib/api';
import { money } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { MinusIcon, PlusIcon, PopcornIcon, TicketIcon, TrashIcon } from '../components/common/Icons';
import { ErrorState, PageHero, PageLoader } from '../components/common/ui';

const ORDER = ['Combos', 'Popcorn', 'Beverages', 'Snacks', 'Desserts'];

function Stepper({ item, qty, onSet }) {
  return (
    <div className="stepper" role="group" aria-label={`${item.name} quantity`}>
      <button type="button" onClick={() => onSet(qty - 1)} aria-label={`One less ${item.name}`}>
        <MinusIcon size={14} />
      </button>
      <span aria-live="polite">{qty}</span>
      <button type="button" onClick={() => onSet(qty + 1)} disabled={qty >= 20} aria-label={`One more ${item.name}`}>
        <PlusIcon size={14} />
      </button>
    </div>
  );
}

function TrayPanel({ items, tray, setTrayQty, clearTray }) {
  const lines = items.filter((c) => tray[c.id]);
  const total = lines.reduce((sum, c) => sum + c.priceCents * tray[c.id], 0);
  return (
    <aside className="tray-panel" aria-labelledby="tray-title">
      <div className="tray-head">
        <h2 id="tray-title">
          <PopcornIcon size={18} /> Your snack tray
        </h2>
        {lines.length > 0 && (
          <button type="button" className="link-btn" onClick={clearTray}>
            <TrashIcon size={14} /> Clear
          </button>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="muted tray-empty">Add items from the menu and we’ll offer them at checkout.</p>
      ) : (
        <>
          <ul className="tray-lines">
            {lines.map((c) => (
              <li key={c.id}>
                <div>
                  <strong>{c.name}</strong>
                  <span className="muted">{money(c.priceCents)} each</span>
                </div>
                <Stepper item={c} qty={tray[c.id]} onSet={(n) => setTrayQty(c.id, n)} />
              </li>
            ))}
          </ul>
          <div className="tray-total">
            <span>Estimated total</span>
            <strong>{money(total)}</strong>
          </div>
        </>
      )}
      <Link to="/showtimes" className="btn btn-glow btn-block">
        <TicketIcon size={17} /> {lines.length ? 'Choose a showtime' : 'Find a showtime'}
      </Link>
      <p className="tray-note">Snacks are paid for with your tickets and collected at the express counter. Prices are confirmed at checkout.</p>
    </aside>
  );
}

export default function ConcessionsPage() {
  useDocumentTitle('Snack bar');
  const { tray, setTrayQty, clearTray, notify } = useUI();
  const [category, setCategory] = useState('All');
  const q = useQuery({ queryKey: ['concessions'], queryFn: () => api.get('/concessions'), staleTime: 300_000 });
  if (q.isLoading) return <PageLoader />;
  if (q.isError)
    return (
      <div className="container page">
        <ErrorState error={q.error} onRetry={q.refetch} />
      </div>
    );
  const items = q.data.data;
  const categories = ORDER.filter((c) => items.some((i) => i.category === c));
  const visible = items.filter((i) => category === 'All' || i.category === category);

  const add = (c) => {
    setTrayQty(c.id, (tray[c.id] || 0) + 1);
    notify(`${c.name} added to your snack tray.`);
  };

  return (
    <div className="container page">
      <PageHero icon={PopcornIcon} eyebrow="PopcornPulse concession bar" title="Gourmet cinema refreshments">
        Truffle-butter popcorn, craft sodas and sharing boards, made fresh in every cinema. Pre-order with your tickets and skip the queue.
      </PageHero>
      <div className="chip-row centered" role="group" aria-label="Menu category">
        {['All', ...categories].map((c) => (
          <button key={c} type="button" className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="menu-layout">
        <div className="menu-grid">
          {visible.map((c) => (
            <article key={c.id} className="menu-item">
              <div className="menu-item-media">
                {c.imageUrl ? <img src={c.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <PopcornIcon size={40} />}
                {c.badge && <span className="menu-ribbon">{c.badge}</span>}
              </div>
              <div className="menu-item-body">
                <div className="menu-item-kicker">
                  <span>{c.category}</span>
                  {c.calories ? <span>{c.calories} kcal</span> : null}
                </div>
                <h3>{c.name}</h3>
                <p>{c.description}</p>
                {c.dietary.length > 0 && (
                  <ul className="diet-chips" aria-label="Dietary information">
                    {c.dietary.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                )}
                <div className="menu-item-foot">
                  <span className="price">{money(c.priceCents)}</span>
                  {tray[c.id] ? (
                    <Stepper item={c} qty={tray[c.id]} onSet={(n) => setTrayQty(c.id, n)} />
                  ) : (
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => add(c)}>
                      <PlusIcon size={14} /> Quick add
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
        <TrayPanel items={items} tray={tray} setTrayQty={setTrayQty} clearTray={clearTray} />
      </div>
    </div>
  );
}
