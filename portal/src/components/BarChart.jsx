import { useState } from 'react';
import { niceMax } from '../lib/insights.js';

/**
 * Bars over time, one colour (one series, so no legend). Point at a bar or
 * reach it with Tab to read its exact value; the page also offers the same
 * numbers as a table.
 * @param bars [{ key, label, short, value }]
 */
export function BarChart({ bars, format, axisFormat = format, label, height = 190 }) {
  const [active, setActive] = useState(null);
  const top = niceMax(Math.max(0, ...bars.map((b) => b.value)));
  // At most about 8 dates under the bars, so they never run together.
  const step = Math.max(1, Math.ceil(bars.length / 8));
  const shown = active == null ? null : bars[active];
  return (
    <figure className="bar-chart" aria-label={label}>
      <div className="bar-plot" style={{ height }}>
        {[1, 0.5, 0].map((p) => (
          <div className="bar-grid" key={p} style={{ bottom: `${p * 100}%` }}>
            <span>{axisFormat(top * p)}</span>
          </div>
        ))}
        <div className="bar-row" onMouseLeave={() => setActive(null)}>
          {bars.map((b, i) => (
            <div
              key={b.key}
              className={`bar-slot${active === i ? ' bar-slot-on' : ''}`}
              tabIndex={0}
              role="img"
              aria-label={`${b.label}: ${format(b.value)}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            >
              <span className="bar" style={{ height: `${(b.value / top) * 100}%` }} />
            </div>
          ))}
          {shown && (
            <div
              className="bar-tip"
              aria-hidden="true"
              style={{ left: `clamp(70px, ${((active + 0.5) / bars.length) * 100}%, calc(100% - 70px))` }}
            >
              <b>{format(shown.value)}</b>
              <span>{shown.label}</span>
            </div>
          )}
        </div>
      </div>
      <div className="bar-labels" aria-hidden="true">
        {bars.map((b, i) => (
          <span key={b.key}>{i % step === 0 ? b.short : ''}</span>
        ))}
      </div>
    </figure>
  );
}
