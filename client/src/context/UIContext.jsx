import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertIcon, CheckIcon, InfoIcon, XIcon } from '../components/common/Icons';

const UIContext = createContext(null);
let nextId = 1;

export function UIProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());
  const [dimmed, setDimmed] = useState(() => localStorage.getItem('pp_dim') === '1');

  useEffect(() => {
    document.documentElement.classList.toggle('lights-dimmed', dimmed);
    localStorage.setItem('pp_dim', dimmed ? '1' : '0');
  }, [dimmed]);

  // Snack tray: concessions picked on the menu page before a booking exists.
  // Stored locally (ids + quantities only) and offered at checkout.
  const [tray, setTray] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('pp_tray') || '{}');
      return Object.fromEntries(Object.entries(raw).filter(([k, v]) => /^[0-9a-f-]{36}$/i.test(k) && Number.isInteger(v) && v > 0 && v <= 20));
    } catch {
      return {};
    }
  });
  useEffect(() => {
    localStorage.setItem('pp_tray', JSON.stringify(tray));
  }, [tray]);
  const setTrayQty = useCallback((id, n) => {
    setTray((t) => {
      const next = { ...t };
      const q = Math.max(0, Math.min(20, n));
      if (q) next[id] = q;
      else delete next[id];
      return next;
    });
  }, []);
  const clearTray = useCallback(() => setTray({}), []);

  const dismiss = useCallback((id) => {
    setToasts((t) => t.filter((x) => x.id !== id));
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);

  const notify = useCallback(
    (message, { type = 'success', title } = {}) => {
      const id = nextId++;
      setToasts((t) => [...t.slice(-3), { id, message, type, title }]);
      timers.current.set(id, setTimeout(() => dismiss(id), type === 'error' ? 7000 : 4500));
    },
    [dismiss],
  );

  const trayCount = Object.values(tray).reduce((a, b) => a + b, 0);
  const value = useMemo(
    () => ({ notify, dimmed, toggleDim: () => setDimmed((d) => !d), tray, trayCount, setTrayQty, clearTray }),
    [notify, dimmed, tray, trayCount, setTrayQty, clearTray],
  );
  const icons = { success: CheckIcon, error: AlertIcon, info: InfoIcon };

  return (
    <UIContext.Provider value={value}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => {
          const Icon = icons[t.type] || InfoIcon;
          return (
            <div key={t.id} className={`toast toast-${t.type}`}>
              <Icon size={18} />
              <div className="toast-body">
                {t.title && <strong>{t.title}</strong>}
                <span>{t.message}</span>
              </div>
              <button type="button" className="icon-btn" onClick={() => dismiss(t.id)} aria-label="Dismiss notification">
                <XIcon size={16} />
              </button>
            </div>
          );
        })}
      </div>
    </UIContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUI() {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error('useUI must be used inside UIProvider');
  return ctx;
}
