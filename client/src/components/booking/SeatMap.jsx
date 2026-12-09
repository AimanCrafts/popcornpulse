import { SEAT_TYPE_LABELS } from '../../lib/format';
import { ArmchairIcon } from '../common/Icons';

/**
 * Auditorium seat grid. Seats are real <button>s (keyboard and screen-reader
 * accessible); position comes from the server-side grid coordinates.
 */
export default function SeatMap({ seats, gridCols, selected, onToggle, readOnly = false, editable = false, renderLabel, screenLabel }) {
  const rows = [...new Set(seats.map((s) => s.gridRow))].sort((a, b) => a - b);
  const rowLabel = Object.fromEntries(seats.map((s) => [s.gridRow, s.row]));
  return (
    <div className="seatmap-wrap">
      <div className="screen" aria-hidden="true">
        <span className="screen-arc" />
        <span className="screen-beam" />
        <span className="screen-label">{screenLabel ? `All eyes on screen · ${screenLabel}` : 'Screen'}</span>
      </div>
      <div className="seatmap" role="group" aria-label="Seat map. Row A is closest to the screen.">
        {rows.map((r) => (
          <div key={r} className="seat-row" style={{ gridTemplateColumns: `2rem repeat(${gridCols}, var(--seat-size)) 2rem` }}>
            <span className="row-label" aria-hidden="true">{rowLabel[r]}</span>
            {seats
              .filter((s) => s.gridRow === r)
              .map((s) => {
                const isSelected = selected?.has(s.id);
                const disabled = !editable && (readOnly || s.status === 'taken' || s.isActive === false);
                const state = isSelected ? 'selected' : s.status === 'taken' ? 'taken' : s.isActive === false ? 'inactive' : 'free';
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`seat seat-${s.type} seat-${state}`}
                    style={{ gridColumn: s.gridCol + 1 }}
                    disabled={disabled}
                    aria-pressed={isSelected}
                    aria-label={`Seat ${s.label}, ${SEAT_TYPE_LABELS[s.type]}${state === 'taken' ? ', unavailable' : ''}${renderLabel ? `, ${renderLabel(s)}` : ''}`}
                    onClick={() => onToggle?.(s)}
                  >
                    {s.type !== 'accessible' && <ArmchairIcon size={12} className="seat-icon" />}
                    <span aria-hidden="true">{s.number}</span>
                  </button>
                );
              })}
            <span className="row-label" aria-hidden="true">{rowLabel[r]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
