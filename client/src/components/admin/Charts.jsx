import { useCallback, useId, useMemo, useRef, useState } from 'react';

// Lightweight, dependency-free SVG charts for the admin dashboard.
// Colors are validated against the dark card surface (see styles/admin.css --viz-*):
// one hue per single-series chart, thin marks, recessive grid, hover tooltip on
// every chart, and a table view so values are never conveyed by shape alone.

const niceMax = (v) => {
  if (v <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(v));
  const n = v / exp;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * exp;
};

const ticks = (max, count = 4) => Array.from({ length: count + 1 }, (_, i) => (max / count) * i);

function useWidth(initial = 640) {
  const [width, setWidth] = useState(initial);
  const ro = useRef(null);
  const ref = useCallback((node) => {
    ro.current?.disconnect();
    if (!node) return;
    ro.current = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.floor(entry.contentRect.width))));
    ro.current.observe(node);
  }, []);
  return [ref, width];
}

function Tooltip({ x, y, width, children }) {
  const left = Math.min(Math.max(x, 70), width - 70);
  return (
    <div className="viz-tooltip" style={{ left, top: y }} role="presentation">
      {children}
    </div>
  );
}

function TableView({ caption, columns, rows }) {
  return (
    <details className="viz-table">
      <summary>Show as table</summary>
      <div className="table-scroll">
        <table className="data-table compact">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>{columns.map((c) => <th key={c.key} scope="col" className={c.numeric ? 'num' : ''}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>{columns.map((c) => <td key={c.key} className={c.numeric ? 'num' : ''}>{c.format ? c.format(r[c.key]) : r[c.key]}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/**
 * Time series as a 2px line over a faint area, with a crosshair + tooltip.
 * `data`: [{ label, value }], `format`: value formatter, `tone`: 'amber' | 'blue'.
 */
export function AreaChart({ data, format = String, title, tone = 'amber', height = 220, xLabel = (d) => d.label }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const gradId = useId();
  const pad = { top: 16, right: 16, bottom: 28, left: 56 };
  const w = width - pad.left - pad.right;
  const h = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const min = Math.min(0, ...data.map((d) => d.value));
  const span = max - min || 1;
  const x = (i) => pad.left + (data.length <= 1 ? w / 2 : (i / (data.length - 1)) * w);
  const y = (v) => pad.top + h - ((v - min) / span) * h;
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join('');
  const area = data.length ? `${line}L${x(data.length - 1)},${y(Math.max(min, 0))}L${x(0)},${y(Math.max(min, 0))}Z` : '';
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(w / 72))));

  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = Math.round(((px - pad.left) / w) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };

  return (
    <figure className={`viz viz-${tone}`}>
      <div className="viz-plot" ref={ref}>
        <svg width={width} height={height} role="img" aria-label={title} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <defs>
            <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--viz-series)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--viz-series)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks(max).map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="viz-grid" />
              <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="viz-axis">{format(t)}</text>
            </g>
          ))}
          {data.map((d, i) =>
            i % labelEvery === 0 ? (
              <text key={d.label} x={x(i)} y={height - 8} textAnchor="middle" className="viz-axis">{xLabel(d)}</text>
            ) : null,
          )}
          <path d={area} fill={`url(#${gradId})`} />
          <path d={line} className="viz-line" />
          {hover !== null && data[hover] && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + h} className="viz-crosshair" />
              <circle cx={x(hover)} cy={y(data[hover].value)} r={5} className="viz-dot" />
            </g>
          )}
        </svg>
        {hover !== null && data[hover] && (
          <Tooltip x={x(hover)} y={y(data[hover].value) - 12} width={width}>
            <strong>{format(data[hover].value)}</strong>
            <span>{xLabel(data[hover], true)}</span>
          </Tooltip>
        )}
      </div>
      <TableView
        caption={title}
        columns={[{ key: 'label', label: 'Date', format: (v) => v }, { key: 'value', label: title, numeric: true, format }]}
        rows={data.map((d) => ({ label: xLabel(d, true), value: d.value }))}
      />
    </figure>
  );
}

/** Vertical bars for a daily count series, with a per-bar hover tooltip. */
export function ColumnChart({ data, format = String, title, tone = 'blue', height = 200, xLabel = (d) => d.label }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const pad = { top: 16, right: 16, bottom: 28, left: 48 };
  const w = width - pad.left - pad.right;
  const h = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const slot = w / Math.max(1, data.length);
  const gap = 2;
  const barW = Math.max(2, Math.min(28, slot - gap));
  const y = (v) => pad.top + h - (v / max) * h;
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(w / 72))));
  const r = Math.min(4, barW / 2);

  return (
    <figure className={`viz viz-${tone}`}>
      <div className="viz-plot" ref={ref}>
        <svg width={width} height={height} role="img" aria-label={title} onMouseLeave={() => setHover(null)}>
          {ticks(max).map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="viz-grid" />
              <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="viz-axis">{format(t)}</text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = pad.left + slot * i + slot / 2;
            const top = y(d.value);
            const bh = pad.top + h - top;
            // Rounded data-end, square baseline.
            const path = bh <= 0
              ? ''
              : `M${cx - barW / 2},${pad.top + h}V${top + Math.min(r, bh)}Q${cx - barW / 2},${top} ${cx - barW / 2 + Math.min(r, bh)},${top}` +
                `H${cx + barW / 2 - Math.min(r, bh)}Q${cx + barW / 2},${top} ${cx + barW / 2},${top + Math.min(r, bh)}V${pad.top + h}Z`;
            return (
              <g key={d.label} onMouseEnter={() => setHover(i)}>
                <rect x={pad.left + slot * i} y={pad.top} width={slot} height={h} fill="transparent" />
                {path && <path d={path} className={`viz-bar ${hover === i ? 'is-hover' : ''}`} />}
                {i % labelEvery === 0 && (
                  <text x={cx} y={height - 8} textAnchor="middle" className="viz-axis">{xLabel(d)}</text>
                )}
              </g>
            );
          })}
          <line x1={pad.left} x2={width - pad.right} y1={pad.top + h} y2={pad.top + h} className="viz-baseline" />
        </svg>
        {hover !== null && data[hover] && (
          <Tooltip x={pad.left + slot * hover + slot / 2} y={y(data[hover].value) - 12} width={width}>
            <strong>{format(data[hover].value)}</strong>
            <span>{xLabel(data[hover], true)}</span>
          </Tooltip>
        )}
      </div>
      <TableView
        caption={title}
        columns={[{ key: 'label', label: 'Date' }, { key: 'value', label: title, numeric: true, format }]}
        rows={data.map((d) => ({ label: xLabel(d, true), value: d.value }))}
      />
    </figure>
  );
}

/** Ranked horizontal bars with the category and value labelled directly. */
export function BarList({ data, format = String, title, tone = 'blue', valueLabel = 'Value' }) {
  const max = useMemo(() => Math.max(1, ...data.map((d) => d.value)), [data]);
  return (
    <figure className={`viz viz-${tone}`}>
      <ul className="barlist" aria-label={title}>
        {data.map((d) => (
          <li key={d.label} title={`${d.label}: ${format(d.value)}`}>
            <div className="barlist-text">
              <span className="barlist-label">{d.label}</span>
              <span className="barlist-value">{format(d.value)}</span>
            </div>
            <div className="barlist-track" aria-hidden="true">
              <div className="barlist-fill" style={{ width: `${(d.value / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <TableView
        caption={title}
        columns={[{ key: 'label', label: 'Name' }, { key: 'value', label: valueLabel, numeric: true, format }]}
        rows={data}
      />
    </figure>
  );
}

/** Proportion meter (0-100%) for occupancy-style KPIs. */
export function Meter({ value, label }) {
  const pct = value === null || value === undefined ? null : Math.max(0, Math.min(100, value));
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0}>
      <div className="meter-fill" style={{ width: `${pct ?? 0}%` }} />
    </div>
  );
}
