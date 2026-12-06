// Signature visual: the ECO "blast radius" as a force-directed graph with ripple rings.
// Custom SVG + d3-force (bundled, no network). Zoom/pan, node drag, hover tooltips,
// click-to-open via router.open, legend with counts + per-type filters, fit-to-view,
// reduced-motion support, dark mode via CSS variables. Handles 0–80+ nodes.
//
// Labels: each node's label is placed outward from the ECO (beside the node when the
// container is wide, above / below it when narrow), and a rectangular collision force keeps
// node + label boxes apart. Once the layout settles, any label that would still overlap another
// label or node is hidden and revealed on hover / focus. Long labels are truncated; the full
// text is in the tooltip and the node's accessible name.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceRadial, forceX, forceY } from 'd3-force';
import Icon from './Icon.jsx';
import { Badge, Button } from './ui.jsx';
import { COLOR_HEX, NODE_TYPES, NodeGlyph, NodeShape } from './domain.jsx';
import { openUrl } from '../api.js';

const RING = { part: 90, approver: 155, conflict: 150, document: 215, ticket: 215 };
// Each type gravitates to its own sector so groups read as clusters (angles in degrees, 0 = right, 90 = down).
const SECTOR = { document: -40, ticket: 200, approver: 95, conflict: 145, part: -150 };
const sectorPos = (type, r) => {
  const a = ((SECTOR[type] ?? 0) * Math.PI) / 180;
  return [Math.cos(a) * r, Math.sin(a) * r];
};
const TYPE_ORDER = ['eco', 'part', 'document', 'ticket', 'approver', 'conflict'];
// Which labels win when two would overlap (lower = more important).
const LABEL_PRIORITY = { eco: 0, document: 1, conflict: 2, ticket: 3, part: 4, approver: 5 };
const LABEL_MAX = 16; // characters before truncation
const LABEL_FONT = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", Ubuntu, "Helvetica Neue", Arial, sans-serif';
const COMPACT_BELOW = 560; // container width (px): tighter rings, labels above / below instead of beside
const LABELS_IN_LAYOUT_MAX = 40; // larger graphs show labels on hover / zoom only
// Largest distance from the centre of each shape, as a multiple of r (see NodeShape).
const SHAPE_EXTENT = { circle: 1, square: 1.26, diamond: 1.27, hexagon: 1.1, triangle: 1.45 };

const radiusOf = (n) => (n.type === 'eco' ? 22 : 8 + Math.max(0, Math.min(1, n.severity ?? 0.4)) * 10);
const colorOf = (n) => COLOR_HEX[n.color] || NODE_TYPES[n.type]?.color || '#8590A2';
const idOf = (v) => (v && typeof v === 'object' ? v.id : v);
const trunc = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');
const initialsOf = (s = '') =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

/** Deterministic 0..1 value per string: the same graph always starts from the same layout. */
function hash01(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

let measureCtx = null;
function textWidth(text) {
  try {
    if (!measureCtx && typeof document !== 'undefined') measureCtx = document.createElement('canvas').getContext('2d');
    if (measureCtx) {
      measureCtx.font = LABEL_FONT;
      return Math.ceil(measureCtx.measureText(text).width);
    }
  } catch {
    /* no canvas: estimate */
  }
  return Math.ceil(text.length * 6.4);
}

/** Label side for a node: outward from the ECO, with hysteresis so labels don't flip while settling. */
function placementOf(n, cx, cy, side, prev) {
  if (n.type === 'eco') return 'below';
  const dx = n.x - cx;
  const dy = n.y - cy;
  const c = Math.abs(dx) / (Math.hypot(dx, dy) || 1);
  if (side) {
    const wasSide = prev === 'left' || prev === 'right';
    if (c > (wasSide ? 0.5 : 0.62)) return dx > 0 ? 'right' : 'left';
  }
  return dy < 0 ? 'above' : 'below';
}

/** Text anchor and bounding box of a node's label, relative to the node centre. */
function labelGeom(n, placement) {
  const e = n.ext;
  const w = n.lw;
  switch (placement) {
    case 'above':
      return { tx: 0, ty: -e - 5, anchor: 'middle', x0: -w / 2, x1: w / 2, y0: -e - 15, y1: -e - 2 };
    case 'right':
      return { tx: e + 5, ty: 4, anchor: 'start', x0: e + 3, x1: e + 6 + w, y0: -6, y1: 7 };
    case 'left':
      return { tx: -e - 5, ty: 4, anchor: 'end', x0: -e - 6 - w, x1: -e - 3, y0: -6, y1: 7 };
    default:
      return { tx: 0, ty: e + 12, anchor: 'middle', x0: -w / 2, x1: w / 2, y0: e + 2, y1: e + 15 };
  }
}

function boxOf(n, withLabel) {
  const e = n.ext;
  let x0 = n.x - e;
  let x1 = n.x + e;
  let y0 = n.y - e;
  let y1 = n.y + e;
  if (withLabel) {
    const g = labelGeom(n, n.lp);
    x0 = Math.min(x0, n.x + g.x0);
    x1 = Math.max(x1, n.x + g.x1);
    y0 = Math.min(y0, n.y + g.y0);
    y1 = Math.max(y1, n.y + g.y1);
  }
  return { x0, x1, y0, y1 };
}
const overlaps = (a, b, pad = 0) => a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad;

/**
 * Rectangular collision of node + label boxes (d3-force custom force). Overlapping pairs are pushed
 * apart along the axis of least overlap; fixed nodes (the ECO, dragged nodes) don't move.
 */
function forceLabelCollide({ side, withLabels, padding = 4, strength = 0.7 }) {
  let nodes = [];
  let eco = null;
  function force() {
    const cx = eco ? eco.x : 0;
    const cy = eco ? eco.y : 0;
    const boxes = nodes.map((n) => {
      n.lp = placementOf(n, cx, cy, side, n.lp);
      return boxOf(n, withLabels);
    });
    for (let i = 0; i < nodes.length; i++) {
      const a = boxes[i];
      const ni = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = boxes[j];
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + padding;
        if (ox <= 0) continue;
        const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + padding;
        if (oy <= 0) continue;
        const nj = nodes[j];
        const fi = ni.fx == null ? 1 : 0;
        const fj = nj.fx == null ? 1 : 0;
        if (!fi && !fj) continue;
        const share = strength / (fi + fj);
        if (ox < oy) {
          const dir = (a.x0 + a.x1 < b.x0 + b.x1 ? -1 : 1) || -1;
          ni.vx += dir * ox * share * fi;
          nj.vx -= dir * ox * share * fj;
        } else {
          const dir = (a.y0 + a.y1 < b.y0 + b.y1 ? -1 : 1) || -1;
          ni.vy += dir * oy * share * fi;
          nj.vy -= dir * oy * share * fj;
        }
      }
    }
  }
  force.initialize = (ns) => {
    nodes = ns;
    eco = ns.find((n) => n.type === 'eco') || null;
  };
  return force;
}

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
  const autoFit = useRef(true); // fit the view when a fresh layout settles, until the user zooms / pans / drags
  const [width, setWidth] = useState(640);
  const [measured, setMeasured] = useState(false);
  const [, setFrame] = useState(0);
  const [settled, setSettled] = useState(false);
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
  const compact = width < COMPACT_BELOW;
  const labelsInLayout = rawNodes.length <= LABELS_IN_LAYOUT_MAX;

  // Container width (responsive). Measured before the first layout so the right mode is used.
  useLayoutEffect(() => {
    const w = wrapRef.current?.clientWidth;
    if (w) setWidth(w);
    setMeasured(true);
  }, []);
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
        const b = boxOf(n, labelsInLayout);
        x0 = Math.min(x0, b.x0);
        x1 = Math.max(x1, b.x1);
        y0 = Math.min(y0, b.y0);
        y1 = Math.max(y1, b.y1);
      });
      const pad = 14;
      const top = 28; // keep clear of the hint text
      const k = Math.max(0.25, Math.min(1.5, (width - pad * 2) / (x1 - x0), (height - pad - top) / (y1 - y0)));
      setView({ k, x: width / 2 - k * ((x0 + x1) / 2), y: top + (height - pad - top) / 2 - k * ((y0 + y1) / 2), animate: animate && !reduced });
    },
    [hidden, width, height, reduced, labelsInLayout]
  );
  const fitRef = useRef(fit);
  fitRef.current = fit;

  // (Re)build the simulation when the graph or the layout mode changes.
  useEffect(() => {
    if (!measured) return undefined;
    const prev = new Map(nodesRef.current.map((n) => [n.id, n]));
    const ringScale = Math.max(1, Math.sqrt(rawNodes.length / 22)) * (compact ? 0.86 : 1);
    const side = !compact;
    const nodes = rawNodes.map((n) => {
      const p = prev.get(n.id);
      const a = (((SECTOR[n.type] ?? 0) + (hash01(`${n.id}:a`) - 0.5) * 60) * Math.PI) / 180;
      const d = n.type === 'eco' ? 0 : 6 + hash01(`${n.id}:d`) * 14; // start near the centre: nodes "ripple" outwards
      const r = radiusOf(n);
      const body = r * (SHAPE_EXTENT[NODE_TYPES[n.type]?.shape] || 1);
      const ring = n.type === 'conflict' || ((n.severity ?? 0) >= 0.8 && n.type !== 'eco') ? body + 4 : 0;
      const lt = trunc(n.label, n.type === 'eco' ? 24 : LABEL_MAX);
      const node = { ...n, r, body, ring, ext: Math.max(body, ring ? ring + 1 : 0), lt, lw: textWidth(lt), x: p?.x ?? Math.cos(a) * d, y: p?.y ?? Math.sin(a) * d, lp: p?.lp };
      if (n.type === 'eco') {
        node.fx = p?.fx ?? 0;
        node.fy = p?.fy ?? 0;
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
    if (!prev.size) {
      const outer = (215 * ringScale + 70) * 2;
      setView({ k: Math.min(1, Math.max(0.3, Math.min(width, height) / outer)), x: width / 2, y: height / 2, animate: false });
    }

    const sim = forceSimulation(nodes)
      .force(
        'link',
        forceLink(links)
          .id((d) => d.id)
          .distance((l) => (idOf(l.target) && String(idOf(l.target)).startsWith('part:') ? 80 : 110) * Math.min(ringScale, 1.6))
          .strength(0.18)
      )
      .force('charge', forceManyBody().strength((n) => (n.type === 'eco' ? -500 : -210)))
      .force('collide', forceCollide((n) => n.ext + 8).iterations(2))
      .force('labels', forceLabelCollide({ side, withLabels: labelsInLayout }))
      .force('radial', forceRadial((n) => (RING[n.type] || 180) * ringScale, 0, 0).strength((n) => (n.type === 'eco' ? 0 : 0.45)))
      .force('sx', forceX((n) => sectorPos(n.type, (RING[n.type] || 180) * ringScale)[0]).strength((n) => (n.type === 'eco' ? 0 : 0.045)))
      .force('sy', forceY((n) => sectorPos(n.type, (RING[n.type] || 180) * ringScale)[1]).strength((n) => (n.type === 'eco' ? 0 : 0.045)));
    simRef.current = sim;
    setSettled(false);
    autoFit.current = true;

    let raf = 0;
    let fitTimer = 0;
    if (reduced) {
      sim.stop();
      for (let i = 0; i < 320; i++) sim.tick();
      setFrame((f) => f + 1);
      setSettled(true);
      fitTimer = setTimeout(() => fitRef.current(false), 0);
    } else {
      sim.alpha(prev.size ? 0.6 : 1).alphaDecay(0.035);
      sim.on('tick', () => {
        if (!raf)
          raf = requestAnimationFrame(() => {
            raf = 0;
            setFrame((f) => f + 1);
          });
      });
      sim.on('end', () => {
        setSettled(true);
        setFrame((f) => f + 1);
        if (autoFit.current) {
          autoFit.current = false;
          fitRef.current(true);
        }
      });
      fitTimer = setTimeout(() => autoFit.current && fitRef.current(true), 1100);
    }
    return () => {
      sim.stop();
      cancelAnimationFrame(raf);
      clearTimeout(fitTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, reduced, compact, measured]);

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
    autoFit.current = false;
    const v = viewRef.current;
    const k = Math.max(0.2, Math.min(4, v.k * factor));
    const gx = (px - v.x) / v.k;
    const gy = (py - v.y) / v.k;
    setView({ k, x: px - gx * k, y: py - gy * k, animate: false });
  }
  const zoomButton = (f) => zoomAt(width / 2, height / 2, f);
  const onKeyDown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === '+' || e.key === '=') zoomButton(1.25);
    else if (e.key === '-' || e.key === '_') zoomButton(0.8);
    else if (e.key === '0') fit(true);
    else return;
    e.preventDefault();
  };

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
    if (g.moved) autoFit.current = false;
    if (g.kind === 'pan') {
      if (g.moved) {
        svgRef.current.classList.add('rg-panning');
        setView((v) => ({ ...v, x: g.ox + (e.clientX - g.sx), y: g.oy + (e.clientY - g.sy), animate: false }));
      }
    } else if (g.moved) {
      const [x, y] = toGraph(e);
      g.node.fx = x;
      g.node.fy = y;
      if (settled) setSettled(false);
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
      if (reduced) setSettled(true);
      else simRef.current?.alphaTarget(0);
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
  const labelsOn = visible.length <= LABELS_IN_LAYOUT_MAX || view.k >= 1.1;
  const eco = nodes.find((n) => n.type === 'eco');
  const ringScale = Math.max(1, Math.sqrt(rawNodes.length / 22)) * (compact ? 0.86 : 1);
  const hovered = hoverId ? byId.get(hoverId) : null;

  // Which labels to draw: all while the layout is moving; once settled, greedily by priority so that
  // no label overlaps another label or a node (hidden ones appear on hover / focus).
  const shownLabels = new Set();
  if (labelsOn) {
    if (!settled) visible.forEach((n) => shownLabels.add(n.id));
    else {
      const order = [...visible].sort((a, b) => (LABEL_PRIORITY[a.type] ?? 9) - (LABEL_PRIORITY[b.type] ?? 9) || (b.severity ?? 0) - (a.severity ?? 0));
      const placed = [];
      for (const n of order) {
        const g = labelGeom(n, n.lp);
        const box = { x0: n.x + g.x0, x1: n.x + g.x1, y0: n.y + g.y0, y1: n.y + g.y1 };
        const clash = placed.some((p) => overlaps(p, box, 1)) || visible.some((m) => m !== n && overlaps(boxOf(m, false), box, -1));
        if (!clash || n.type === 'eco') {
          shownLabels.add(n.id);
          placed.push(box);
        }
      }
    }
  }
  if (hoverId) shownLabels.add(hoverId);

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
          left: right ? Math.max(8, Math.min(sx + hovered.ext * view.k + 10, width - 290)) : undefined,
          right: right ? undefined : Math.max(8, width - sx + hovered.ext * view.k + 10),
          top: Math.max(8, Math.min(sy - 24, height - 170)),
        }}
        role="tooltip"
      >
        <div className="rg-graph-tip-title">
          <NodeGlyph type={hovered.type} color={colorOf(hovered)} size={12} />
          <span className="rg-break">{hovered.label}</span>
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
          {hovered.url ? ' · click or press Enter to open ↗' : ''}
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
        aria-label={`${title}: ${rawNodes.length} nodes. Use Tab to move between nodes and Enter to open one. Press plus or minus to zoom and 0 to fit.`}
        onPointerDown={onBgPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <g style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transition: view.animate ? 'transform .6s cubic-bezier(.2,0,0,1)' : 'none' }}>
          {/* radar guide rings */}
          {[RING.part, RING.approver, RING.document].map((r) => (
            <circle key={r} cx={0} cy={0} r={r * ringScale} fill="none" stroke="var(--rg-border)" strokeDasharray="3 5" strokeWidth={1 / view.k} />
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
            const g = shownLabels.has(n.id) ? labelGeom(n, n.lp) : null;
            return (
              <g
                key={n.id}
                className={`rg-graph-node${dim ? ' rg-dim' : ''}`}
                transform={`translate(${n.x} ${n.y})`}
                tabIndex={0}
                role={n.url ? 'link' : 'img'}
                aria-label={`${NODE_TYPES[n.type]?.label?.replace(/s$/, '') || n.type}: ${n.label}${n.sublabel && n.sublabel !== n.label ? `, ${n.sublabel}` : ''}${n.url ? '. Press Enter to open.' : ''}`}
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
                <circle className="rg-node-focus" r={n.ext + 5} fill="none" />
                {n.ring && n.type !== 'conflict' ? <circle r={n.ring} fill="none" stroke={c} strokeOpacity=".35" strokeWidth={2} /> : null}
                {n.type === 'conflict' ? <circle r={n.ring} fill="none" stroke={c} strokeDasharray="3 3" strokeWidth={1.5} /> : null}
                <NodeShape type={n.type} r={n.r} className="rg-node-body" fill={c} stroke="var(--rg-surface-raised)" strokeWidth={2} />
                {n.type === 'eco' ? (
                  <text y={4} textAnchor="middle" className="rg-node-glyph" style={{ fontSize: 10 }}>
                    ECO
                  </text>
                ) : n.type === 'approver' && n.r >= 11 ? (
                  <text y={3.5} textAnchor="middle" className="rg-node-glyph" style={{ fontSize: 9 }}>
                    {initialsOf(n.label)}
                  </text>
                ) : null}
                {g ? (
                  <text x={g.tx} y={g.ty} textAnchor={g.anchor}>
                    {n.lt}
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
              <NodeGlyph type={t} size={12} />
              {meta.label}
              <Badge>{counts[t]}</Badge>
            </button>
          );
        })}
        <span className="rg-spacer" />
        <span className="rg-small rg-muted rg-row" style={{ gap: 4, whiteSpace: 'nowrap' }}>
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
