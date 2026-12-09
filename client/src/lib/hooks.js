import { useEffect, useState } from 'react';

export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · PopcornPulse` : 'PopcornPulse — Movies, showtimes & seat reservations';
  }, [title]);
}

export function useDebounced(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

/** Seconds remaining until `isoDeadline` (updates every second). */
export function useCountdown(isoDeadline) {
  const calc = () => (isoDeadline ? Math.max(0, Math.floor((new Date(isoDeadline).getTime() - Date.now()) / 1000)) : 0);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    if (!isoDeadline) return undefined;
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(isoDeadline).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [isoDeadline]);
  return left;
}
