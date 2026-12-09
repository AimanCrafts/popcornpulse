import { dateTabLabel } from '../../lib/format';

export default function DateTabs({ dates, value, onChange, timeZone }) {
  if (!dates?.length) return null;
  return (
    <div className="date-tabs" role="tablist" aria-label="Choose a date">
      {dates.map((d) => {
        const l = dateTabLabel(d, timeZone);
        return (
          <button key={d} type="button" role="tab" aria-selected={d === value} onClick={() => onChange(d)}>
            <span>{l.top}</span>
            <small>{l.bottom}</small>
          </button>
        );
      })}
    </div>
  );
}
