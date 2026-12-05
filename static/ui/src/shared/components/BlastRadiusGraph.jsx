// Signature visual: the ECO "blast radius" as a force-directed graph with ripple rings.
// Custom SVG + d3-force (bundled, no network). Zoom/pan, node drag, hover tooltips,
// click-to-open via router.open, legend with counts + per-type filters, fit-to-view,
// reduced-motion support, dark mode via CSS variables. Handles 0–80+ nodes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceRadial, forceX, forceY } from 'd3-force';
import Icon from './Icon.jsx';
import { Badge, Button } from './ui.jsx';
import { COLOR_HEX, NODE_TYPES } from './domain.jsx';
import { openUrl } from '../api.js';

const RING = { part: 90, approver: 155, conflict: 150, document: 215, ticket: 215 };
// Each type gravitates to its own sector so groups read as clusters (angles in degrees, 0 = right, 90 = down).
const SECTOR = { document: -40, ticket: 200, approver: 95, conflict: 145, part: -150 };
const sectorPos = (type, r) => {
  const a = ((SECTOR[type] ?? 0) * Math.PI) / 180;
  return [Math.cos(a) * r, Math.sin(a) * r];
};
const TYPE_ORDER = ['eco', 'part', 'document', 'ticket', 'approver', 'conflict'];
const radiusOf = (n) => (n.type === 'eco' ? 22 : 8 + Math.max(0, Math.min(1, n.severity ?? 0.4)) * 10);
const colorOf = (n) => COLOR_HEX[n.color] || NODE_TYPES[n.type]?.color || '#8590A2';
const idOf = (v) => (v && typeof v === 'object' ? v.id : v);
const trunc = (s, n = 18) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');
const initialsOf = (s = '') =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

function prefersReducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function formatMeta(v) {
  if (v == null || v === '') return null;
  if (Array.isArray(v)) return v.length ? v.join(', ') : null;
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export default function BlastRadiusGraph({ graph, height = 420, title = 'Blast radius graph' }) {
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const simRef = useRef(null);
  const nodesRef = useRef([]);
  const linksRef = useRef([]);
  const gesture = useRef(null);
  const [width, setWidth] = useState(640);
  const [, setFrame] = useState(0);
  const [view, setView] = useState({ x: 320, y: height / 2, k: 1, animate: false });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [hidden, setHidden] = useState(() => new Set());
  const [hoverId, setHoverId] = useState(null);
  const [active, setActive] = useState(false);
  const reduced = useMemo(prefersReducedMotion, []);

  const rawNodes = graph?.nodes || [];
  const rawEdges = graph?.edges || [];
  const signature = rawNodes.map((n) => n.id).join('|') + '#' + rawEdges.length;

  // Container width (responsive).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(
    (animate = true) => {
      const nodes = nodesRef.current.filter((n) => !hidden.has(n.type));
      if (!nodes.length) return;
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      nodes.forEach((n) => {
        x0 = Math.min(x0, n.x - n.r - 40);
        x1 = Math.max(x1, n.x + n.r + 40);
        y0 = Math.min(y0, n.y - n.r - 12);
        y1 = Math.max(y1, n.y + n.r + 24);
      });
      const pad = 16;
      const k = Math.max(0.25, Math.min(1.5, (width - pad * 2) / (x1 - x0), (height - pad * 2) / (y1 - y0)));
      setView({ k, x: width / 2 - k * ((x0 + x1) / 2), y: height / 2 - k * ((y0 + y1) / 2), animate: animate && !reduced });
    },
    [hidden, width, height, reduced]
  );
  const fitRef = useRef(fit);
  fitRef.current = fit;

  // (Re)build the simulation when the graph changes.
  useEffect(() => {
    const prev = new Map(nodesRef.current.map((n) => [n.id, n]));
    const scale = Math.max(1, Math.sqrt(rawNodes.length / 22));
    const nodes = rawNodes.map((n) => {
      const p = prev.get(n.id);
      const a = (((SECTOR[n.type] ?? 0) + (Math.random() - 0.5) * 60) * Math.PI) / 180;
      const d = n.type === 'eco' ? 0 : 6 + Math.random() * 14; // start near the centre: nodes "ripple" outwards
      const node = { ...n, r: radiusOf(n), x: p?.x ?? Math.cos(a) * d, y: p?.y ?? Math.sin(a) * d };
      if (n.type === 'eco') {
        node.fx = 0;
        node.fy = 0;
      }
      return node;
    });
    const ids = new Set(nodes.map((n) => n.id));
    const links = rawEdges
      .map((e) => ({ ...e, source: idOf(e.source), target: idOf(e.target) }))
      .filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target);
    nodesRef.current = nodes;
    linksRef.current = links;

    // Rough initial zoom so the first frames fit before the final "fit to view".
    const outer = (215 * scale + 60) * 2;
    setView({ k: Math.min(1, Math.max(0.3, Math.min(width, height) / outer)), x: width / 2, y: height / 2, animate: false });

    const sim = forceSimulation(nodes)
      .force(
        'link',
        forceLink(links)
          .id((d) => d.id)
          .distance((l) => (idOf(l.target) && String(idOf(l.target)).startsWith('part:') ? 80 : 110) * Math.min(scale, 1.6))
          .strength(0.18)
      )
      .force('charge', forceManyBody().strength((n) => (n.type === 'eco' ? -500 : -210)))
      .force('collide', forceCollide((n) => n.r + 16).iterations(2))
      .force('radial', forceRadial((n) => (RING[n.type] || 180) * scale, 0, 0).strength((n) => (n.type === 'eco' ? 0 : 0.45)))
      .force('sx', forceX((n) => sectorPos(n.type, (RING[n.type] || 180) * scale)[0]).strength((n) => (n.type === 'eco' ? 0 : 0.045)))
      .force('sy', forceY((n) => sectorPos(n.type, (RING[n.type] || 180) * scale)[1]).strength((n) => (n.type === 'eco' ? 0 : 0.045)));
    simRef.current = sim;

    let raf = 0;
    let fitTimer = 0;
    if (reduced) {
      sim.stop();
      for (let i = 0; i < 300; i++) sim.tick();
      setFrame((f) => f + 1);
      fitTimer = setTimeout(() => fitRef.current(false), 0);
    } else {
      sim.alpha(1).alphaDecay(0.035);
      sim.on('tick', () => {
        if (!raf)
          raf = requestAnimationFrame(() => {
            raf = 0;
            setFrame((f) => f + 1);
          });
      });
      fitTimer = setTimeout(() => fitRef.current(true), 1100);
    }
    return () => {
      sim.stop();
      cancelAnimationFrame(raf);
      clearTimeout(fitTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, reduced]);

  // Refit when the container size or filters change (after layout exists).
  const firstSize = useRef(true);
  useEffect(() => {
    if (firstSize.current) {
      firstSize.current = false;
      return;
    }
    fitRef.current(false);
  }, [width, height, hidden]);

  // Wheel zoom: only once the user has clicked into the graph (so page scroll is not hijacked) or with Ctrl/⌘.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const onWheel = (e) => {
      if (!active && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  });

  function zoomAt(px, py, factor) {
    const v = viewRef.current;
    const k = Math.max(0.2, Math.min(4, v.k * factor));
    const gx = (px - v.x) / v.k;
    const gy = (py - v.y) / v.k;
    setView({ k, x: px - gx * k, y: py - gy * k, animate: false });
  }
  const zoomButton = (f) => zoomAt(width / 2, height / 2, f);

  const toGraph = (e) => {
    const rect = svgRef.current.getBoundingClientRect();
    const v = viewRef.current;
    return [(e.clientX - rect.left - v.x) / v.k, (e.clientY - rect.top - v.y) / v.k];
  };

  const onNodePointerDown = (e, n) => {
    e.stopPropagation();
    setActive(true);
    svgRef.current.setPointerCapture?.(e.pointerId);
    gesture.current = { kind: 'node', node: n, sx: e.clientX, sy: e.clientY, moved: false };
  };
  const onBgPointerDown = (e) => {
    setActive(true);
    svgRef.current.setPointerCapture?.(e.pointerId);
    const v = viewRef.current;
    gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: v.x, oy: v.y, moved: false };
  };
  const onPointerMove = (e) => {
    const g = gesture.current;
    if (!g) return;
    const dist = Math.hypot(e.clientX - g.sx, e.clientY - g.sy);
    if (dist > 3) g.moved = true;
    if (g.kind === 'pan') {
      if (g.moved) {
        svgRef.current.classList.add('rg-panning');
        setView((v) => ({ ...v, x: g.ox + (e.clientX - g.sx), y: g.oy + (e.clientY - g.sy), animate: false }));
      }
    } else if (g.moved) {
      const [x, y] = toGraph(e);
      g.node.fx = x;
      g.node.fy = y;
      if (reduced) {
        g.node.x = x;
        g.node.y = y;
        setFrame((f) => f + 1);
      } else simRef.current?.alphaTarget(0.25).restart();
    }
  };
  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    svgRef.current?.classList.remove('rg-panning');
    if (!g) return;
    if (g.kind === 'node') {
      if (!g.moved) {
        if (g.node.url) openUrl(g.node.url);
      } else if (g.node.type !== 'eco') {
        g.node.fx = null;
        g.node.fy = null;
      } else {
        g.node.fx = g.node.x;
        g.node.fy = g.node.y;
      }
      simRef.current?.alphaTarget(0);
    }
  };

  const toggleType = (t) =>
    setHidden((h) => {
      const next = new Set(h);
      next.has(t) ? next.delete(t) : next.add(t);
      return next;
    });

  // Derived render data.
  const nodes = nodesRef.current;
  const visible = nodes.filter((n) => !hidden.has(n.type));
  const visibleIds = new Set(visible.map((n) => n.id));
  const links = linksRef.current.filter((l) => visibleIds.has(idOf(l.source)) && visibleIds.has(idOf(l.target)));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const neighbours = useMemo(() => {
    if (!hoverId) return null;
    const s = new Set([hoverId]);
    linksRef.current.forEach((l) => {
      const a = idOf(l.source);
      const b = idOf(l.target);
      if (a === hoverId) s.add(b);
      if (b === hoverId) s.add(a);
    });
    return s;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverId, signature]);
  const counts = TYPE_ORDER.reduce((acc, t) => ({ ...acc, [t]: rawNodes.filter((n) => n.type === t).length }), {});
  const showAllLabels = visible.length <= 40 || view.k >= 1.1;
  const eco = nodes.find((n) => n.type === 'eco');
  const scale = Math.max(1, Math.sqrt(rawNodes.length / 22));
  const hovered = hoverId ? byId.get(hoverId) : null;

  // Tooltip position in container pixels.
  let tip = null;
  if (hovered && !hidden.has(hovered.type) && !gesture.current?.moved) {
    const sx = view.x + hovered.x * view.k;
    const sy = view.y + hovered.y * view.k;
    const right = sx < width * 0.6;
    const meta = Object.entries(hovered.meta || {})
      .map(([k, v]) => [k, formatMeta(v)])
      .filter(([, v]) => v != null)
      .slice(0, 7);
    tip = (
      <div
        className="rg-graph-tip"
        style={{
          left: right ? Math.min(sx + hovered.r * view.k + 10, width - 290) : undefined,
          right: right ? undefined : Math.max(8, width - sx + hovered.r * view.k + 10),
          top: Math.max(8, Math.min(sy - 24, height - 170)),
        }}
        role="tooltip"
      >
        <div className="rg-graph-tip-title">
          <span style={{ width: 10, height: 10, borderRadius: '50%', background: colorOf(hovered), flex: 'none' }} aria-hidden />
          {hovered.label}
        </div>
        {hovered.sublabel && hovered.sublabel !== hovered.label ? <div className="rg-subtle">{hovered.sublabel}</div> : null}
        {meta.length ? (
          <dl>
            {meta.map(([k, v]) => (
              <FragmentRow key={k} k={k} v={v} />
            ))}
          </dl>
        ) : null}
        <div className="rg-muted" style={{ marginTop: 6, fontSize: 11 }}>
          {NODE_TYPES[hovered.type]?.label?.replace(/s$/, '') || hovered.type}
          {hovered.url ? ' · click to open ↗' : ''}
        </div>
      </div>
    );
  }

  const isEmpty = rawNodes.filter((n) => n.type !== 'eco').length === 0;

  return (
    <div className="rg-graph" ref={wrapRef} onPointerLeave={() => setActive(false)}>
      <svg
        ref={svgRef}
        height={height}
        role="group"
        aria-label={`${title}: ${rawNodes.length} nodes. Use Tab to move between nodes and Enter to open one.`}
        onPointerDown={onBgPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <g style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transition: view.animate ? 'transform .6s cubic-bezier(.2,0,0,1)' : 'none' }}>
          {/* radar guide rings */}
          {[RING.part, RING.approver, RING.document].map((r) => (
            <circle key={r} cx={0} cy={0} r={r * scale} fill="none" stroke="var(--rg-border)" strokeDasharray="3 5" strokeWidth={1 / view.k} />
          ))}
          {/* ripple rings (CSS-animated; hidden for reduced motion) */}
          {eco && !reduced ? (
            <g transform={`translate(${eco.x} ${eco.y})`} aria-hidden>
              <circle className="rg-graph-ripple" r={eco.r} />
              <circle className="rg-graph-ripple" r={eco.r} />
              <circle className="rg-graph-ripple" r={eco.r} />
            </g>
          ) : null}
          {links.map((l, i) => {
            const s = byId.get(idOf(l.source));
            const t = byId.get(idOf(l.target));
            if (!s || !t) return null;
            const hl = neighbours && (s.id === hoverId || t.id === hoverId);
            return (
              <g key={`${s.id}>${t.id}>${i}`}>
                <line className={`rg-graph-edge${hl ? ' rg-hl' : neighbours ? ' rg-dim' : ''}`} x1={s.x} y1={s.y} x2={t.x} y2={t.y} strokeWidth={hl ? 2 : 1.2} />
                {hl && l.label ? (
                  <text x={(s.x + t.x) / 2} y={(s.y + t.y) / 2 - 3} textAnchor="middle" fontSize={10} fill="var(--rg-text-subtle)" style={{ paintOrder: 'stroke', stroke: 'var(--rg-surface-raised)', strokeWidth: 3 }}>
                    {l.label}
                  </text>
                ) : null}
              </g>
            );
          })}
          {visible.map((n) => {
            const c = colorOf(n);
            const dim = neighbours && !neighbours.has(n.id);
            const showLabel = showAllLabels || n.type === 'eco' || n.id === hoverId;
            return (
              <g
                key={n.id}
                className={`rg-graph-node${dim ? ' rg-dim' : ''}`}
                transform={`translate(${n.x} ${n.y})`}
                tabIndex={0}
                role={n.url ? 'link' : 'img'}
                aria-label={`${NODE_TYPES[n.type]?.label || n.type}: ${n.label}${n.sublabel ? `, ${n.sublabel}` : ''}${n.url ? '. Press Enter to open.' : ''}`}
                onPointerDown={(e) => onNodePointerDown(e, n)}
                onPointerEnter={() => setHoverId(n.id)}
                onPointerLeave={() => setHoverId((h) => (h === n.id ? null : h))}
                onFocus={() => setHoverId(n.id)}
                onBlur={() => setHoverId((h) => (h === n.id ? null : h))}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && n.url) {
                    e.preventDefault();
                    openUrl(n.url);
                  }
                }}
              >
                <circle className="rg-node-focus" r={n.r + 5} fill="none" />
                {(n.severity ?? 0) >= 0.8 && n.type !== 'eco' ? <circle r={n.r + 4} fill="none" stroke={c} strokeOpacity=".35" strokeWidth={2} /> : null}
                {n.type === 'conflict' ? <circle r={n.r + 4} fill="none" stroke={c} strokeDasharray="3 3" strokeWidth={1.5} /> : null}
                <circle className="rg-node-body" r={n.r} fill={c} stroke="var(--rg-surface-raised)" strokeWidth={2} />
                {n.type === 'eco' ? (
                  <text y={4} textAnchor="middle" style={{ fill: '#fff', stroke: 'none', fontSize: 10, fontWeight: 800 }}>
                    ECO
                  </text>
                ) : n.type === 'approver' && n.r >= 11 ? (
                  <text y={3.5} textAnchor="middle" style={{ fill: '#fff', stroke: 'none', fontSize: 9, fontWeight: 700 }}>
                    {initialsOf(n.label)}
                  </text>
                ) : null}
                {showLabel ? (
                  <text y={n.r + 13} textAnchor="middle">
                    {trunc(n.label, n.type === 'eco' ? 24 : 18)}
                  </text>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>

      {isEmpty ? (
        <div className="rg-graph-empty">
          <div className="rg-empty rg-empty--compact" style={{ background: 'var(--rg-surface-overlay)', borderRadius: 12, boxShadow: 'var(--rg-shadow-raised)', maxWidth: 300, marginTop: 120 }}>
            <h3>No downstream impact found</h3>
            <p className="rg-small">No documents, tickets or conflicting ECOs reference these parts. Check the part numbers in the ECO profile.</p>
          </div>
        </div>
      ) : null}

      {tip}

      <div className="rg-graph-controls">
        <Button size="sm" iconOnly icon="fit" label="Fit to view" onClick={() => fit(true)} />
        <Button size="sm" iconOnly icon="zoomIn" label="Zoom in" onClick={() => zoomButton(1.25)} />
        <Button size="sm" iconOnly icon="zoomOut" label="Zoom out" onClick={() => zoomButton(0.8)} />
      </div>
      <div className="rg-graph-hint" aria-hidden>
        {active ? 'Scroll to zoom · drag to pan · drag nodes' : 'Click to interact · Ctrl + scroll to zoom'}
      </div>

      <div className="rg-graph-legend" role="group" aria-label="Filter node types">
        {TYPE_ORDER.filter((t) => counts[t] > 0 || t !== 'conflict').map((t) => {
          const on = !hidden.has(t);
          const meta = NODE_TYPES[t];
          return (
            <button
              key={t}
              type="button"
              className="rg-legend-item"
              aria-pressed={on}
              disabled={t === 'eco'}
              title={t === 'eco' ? 'The ECO is always shown' : `${on ? 'Hide' : 'Show'} ${meta.label.toLowerCase()}`}
              onClick={() => toggleType(t)}
            >
              <span className="rg-chip-dot" style={{ background: meta.color, width: 10, height: 10 }} aria-hidden />
              {meta.label}
              <Badge>{counts[t]}</Badge>
            </button>
          );
        })}
        <span className="rg-spacer" />
        <span className="rg-small rg-muted rg-row" style={{ gap: 4, whiteSpace: "nowrap" }}>
          <Icon name="info" size={12} /> Size = severity
        </span>
      </div>
    </div>
  );
}

function FragmentRow({ k, v }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );
}
