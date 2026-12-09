import { Link } from 'react-router';
import { formatTime, money } from '../../lib/format';
import { MapPinIcon } from '../common/Icons';

function availability(st) {
  if (!st.seatsTotal) return { cls: '', label: '' };
  const ratio = st.seatsAvailable / st.seatsTotal;
  if (st.seatsAvailable === 0) return { cls: 'sold-out', label: 'Sold out' };
  if (ratio < 0.15) return { cls: 'almost', label: `${st.seatsAvailable} left` };
  if (ratio < 0.4) return { cls: 'filling', label: 'Filling up' };
  return { cls: 'open', label: 'Available' };
}

export function ShowtimeChip({ st }) {
  const a = availability(st);
  const soldOut = st.seatsAvailable === 0;
  const content = (
    <>
      <strong>{formatTime(st.startsAt, st.cinema.timezone)}</strong>
      <span className="chip-format">{st.format}</span>
      <span className={`chip-avail ${a.cls}`}>{a.label}</span>
    </>
  );
  return soldOut ? (
    <span className="showtime-chip disabled" aria-disabled="true">
      {content}
    </span>
  ) : (
    <Link className="showtime-chip" to={`/book/${st.id}`} aria-label={`${formatTime(st.startsAt, st.cinema.timezone)} ${st.format} at ${st.cinema.name}, from ${money(st.prices.standard)}`}>
      {content}
    </Link>
  );
}

/** Showtimes grouped by cinema → time chips. */
export default function ShowtimeChips({ showtimes }) {
  const byCinema = new Map();
  for (const st of showtimes) {
    if (!byCinema.has(st.cinema.id)) byCinema.set(st.cinema.id, { cinema: st.cinema, items: [] });
    byCinema.get(st.cinema.id).items.push(st);
  }
  return (
    <div className="cinema-groups">
      {[...byCinema.values()].map(({ cinema, items }) => (
        <div key={cinema.id} className="cinema-group">
          <div className="cinema-group-head">
            <h4>{cinema.name}</h4>
            <span className="muted">
              <MapPinIcon size={13} /> {cinema.addressLine}, {cinema.city}
            </span>
          </div>
          <div className="chip-row">
            {items.map((st) => (
              <ShowtimeChip key={st.id} st={st} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
