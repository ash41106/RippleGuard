import { useEffect, useState } from 'react';

export const BAND_COLORS = { low: '#22A06B', medium: '#E2B203', high: '#F38A3F', critical: '#C9372C' };
export function bandOf(score) {
  if (score == null) return null;
  return score < 25 ? 'low' : score < 50 ? 'medium' : score < 75 ? 'high' : 'critical';
}
export function bandColor(band) {
  return BAND_COLORS[band] || '#8590A2';
}

/** Animate a number from 0 to `value` (respects reduced motion). */
export function useCountUp(value, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (value == null) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setV(value);
      return undefined;
    }
    let raf;
    const start = performance.now();
    const tick = (t) => {
      const p = Math.max(0, Math.min(1, (t - start) / ms));
      const eased = 1 - Math.pow(1 - p, 3);
      setV(Math.round(value * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // rAF can be throttled (hidden iframes): guarantee the final value.
    const done = setTimeout(() => setV(value), ms + 150);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(done);
    };
  }, [value, ms]);
  return v;
}

/** Circular risk score ring. */
export function ProgressRing({ value, band, size = 56, stroke = 6, caption = 'risk', label }) {
  const b = band || bandOf(value);
  const color = bandColor(b);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setShown(value ?? 0), 30);
    return () => clearTimeout(t);
  }, [value]);
  const n = useCountUp(value ?? 0);
  const empty = value == null;
  return (
    <div
      className="rg-ring"
      style={{ width: size, height: size }}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={empty ? undefined : value}
      aria-label={label || (empty ? 'Risk score not available' : `Risk score ${value} of 100, ${b}`)}
    >
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--rg-bg-neutral-hover)" strokeWidth={stroke} />
        {!empty ? (
          <circle
            className="rg-ring-arc"
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - shown / 100)}
          />
        ) : null}
      </svg>
      <div className="rg-ring-label">
        <span className="rg-ring-value" style={{ fontSize: size * 0.3, color: empty ? 'var(--rg-text-subtlest)' : color }}>
          {empty ? '–' : n}
        </span>
        {size >= 48 ? <span className="rg-ring-caption">{caption}</span> : null}
      </div>
    </div>
  );
}

/** Semicircle gauge with coloured bands and animated needle (simulator hero). */
export function RiskGauge({ value = 0, band, width = 240 }) {
  const b = band || bandOf(value);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    const t = setTimeout(() => setShown(value), 60);
    return () => clearTimeout(t);
  }, [value]);
  const n = useCountUp(value, 1200);
  const R = 80;
  const len = Math.PI * R;
  const arc = (from, to) => {
    const a0 = Math.PI * (1 - from / 100);
    const a1 = Math.PI * (1 - to / 100);
    const p = (a) => [100 + R * Math.cos(a), 100 - R * Math.sin(a)];
    const [x0, y0] = p(a0);
    const [x1, y1] = p(a1);
    return `M${x0},${y0} A${R},${R} 0 0 1 ${x1},${y1}`;
  };
  const bands = [
    [0, 25, BAND_COLORS.low],
    [25, 50, BAND_COLORS.medium],
    [50, 75, BAND_COLORS.high],
    [75, 100, BAND_COLORS.critical],
  ];
  const angle = -90 + (shown / 100) * 180;
  return (
    <div className="rg-gauge" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={`Risk score ${value} of 100, ${b}`}>
      <svg width={width} height={width * 0.62} viewBox="0 0 200 124">
        {bands.map(([f, t, c]) => (
          <path key={f} d={arc(f + 0.8, t - 0.8)} stroke={c} strokeOpacity=".22" strokeWidth="14" fill="none" />
        ))}
        <path
          className="rg-gauge-arc"
          d={arc(0, 100)}
          stroke={bandColor(b)}
          strokeWidth="14"
          strokeLinecap="round"
          fill="none"
          strokeDasharray={len}
          strokeDashoffset={len * (1 - shown / 100)}
        />
        <g className="rg-gauge-needle" style={{ transform: `rotate(${angle}deg)` }}>
          <line x1="100" y1="100" x2="100" y2="34" stroke="var(--rg-text)" strokeWidth="3" strokeLinecap="round" />
        </g>
        <circle cx="100" cy="100" r="7" fill="var(--rg-text)" />
        <text x="22" y="120" fontSize="9" fill="var(--rg-text-subtlest)" textAnchor="middle">0</text>
        <text x="178" y="120" fontSize="9" fill="var(--rg-text-subtlest)" textAnchor="middle">100</text>
      </svg>
      <div style={{ marginTop: -6, textAlign: 'center' }}>
        <div style={{ fontSize: 40, lineHeight: '44px', fontWeight: 800, color: bandColor(b), fontVariantNumeric: 'tabular-nums' }}>{n}</div>
        <div className="rg-small rg-strong" style={{ textTransform: 'uppercase', letterSpacing: '.06em', color: bandColor(b) }}>
          {b} risk
        </div>
      </div>
    </div>
  );
}
