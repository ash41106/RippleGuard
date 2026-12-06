import { useEffect, useId, useLayoutEffect, useRef, useState, createContext, useCallback, useContext, cloneElement, isValidElement } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import { openUrl } from '../api.js';

const cx = (...c) => c.filter(Boolean).join(' ');
export { cx };

/* ───────────── Button ───────────── */
export function Button({ variant = 'default', size = 'md', icon, iconAfter, loading, children, className, type = 'button', iconOnly, label, ...rest }) {
  return (
    <button
      type={type}
      className={cx('rg-btn', `rg-btn--${variant}`, size !== 'md' && `rg-btn--${size}`, iconOnly && 'rg-btn--icon', className)}
      aria-busy={loading || undefined}
      aria-label={iconOnly ? label : rest['aria-label']}
      title={iconOnly ? label : rest.title}
      {...rest}
      disabled={rest.disabled || loading}
    >
      {loading ? <Spinner size={14} /> : icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} /> : null}
      {!iconOnly && children}
      {iconAfter && !loading ? <Icon name={iconAfter} size={14} /> : null}
    </button>
  );
}

/* ───────────── Lozenge / Badge / Chip ───────────── */
export function Lozenge({ tone = 'neutral', bold, size, children, className, icon, title, style }) {
  const text = typeof children === 'string' ? children : undefined;
  return (
    <span className={cx('rg-lozenge', `rg-lozenge--${tone}`, bold && 'rg-lozenge--bold', size === 'lg' && 'rg-lozenge--lg', className)} title={title ?? (text && text.length > 18 ? text : undefined)} style={style}>
      {icon ? <Icon name={icon} size={12} strokeWidth={2.5} /> : null}
      <span className="rg-lozenge-text">{children}</span>
    </span>
  );
}
export function Badge({ children, tone, className }) {
  return <span className={cx('rg-badge', tone && `rg-badge--${tone}`, className)}>{children}</span>;
}
export function Chip({ children, color, onRemove, outline, removeLabel = 'Remove', className, style }) {
  return (
    <span className={cx('rg-chip', outline && 'rg-chip--outline', className)} style={style}>
      {color ? <span className="rg-chip-dot" style={{ background: color }} aria-hidden /> : null}
      {children}
      {onRemove ? (
        <button type="button" onClick={onRemove} aria-label={`${removeLabel} ${typeof children === 'string' ? children : ''}`.trim()}>
          <Icon name="x" size={12} />
        </button>
      ) : null}
    </span>
  );
}

/* ───────────── Card ───────────── */
export function Card({ title, subtitle, icon, actions, children, className, accent, flat, sunken, style, as: Tag = 'section', ...rest }) {
  return (
    <Tag className={cx('rg-card', accent && `rg-card--accent-${accent}`, flat && 'rg-card--flat', sunken && 'rg-card--sunken', className)} style={style} {...rest}>
      {title || actions ? (
        <div className="rg-card-header">
          <div className="rg-card-heading">
            {title ? (
              <h3 className="rg-card-title">
                {icon ? <Icon name={icon} size={16} /> : null}
                {title}
              </h3>
            ) : null}
            {subtitle ? <div className="rg-card-subtitle">{subtitle}</div> : null}
          </div>
          {actions ? <div className="rg-card-actions">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </Tag>
  );
}

/* ───────────── Tabs (WAI-ARIA tabs pattern with arrow-key navigation) ───────────── */
export function Tabs({ tabs, active, onChange, label = 'Sections', idPrefix = 'rg' }) {
  const refs = useRef({});
  const onKey = (e, i) => {
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabs.length - 1;
    if (next != null) {
      e.preventDefault();
      onChange(tabs[next].id);
      refs.current[tabs[next].id]?.focus();
    }
  };
  return (
    <div className="rg-tabs" role="tablist" aria-label={label}>
      {tabs.map((t, i) => (
        <button
          key={t.id}
          ref={(el) => (refs.current[t.id] = el)}
          role="tab"
          id={`${idPrefix}-tab-${t.id}`}
          aria-selected={active === t.id}
          aria-controls={`${idPrefix}-panel-${t.id}`}
          tabIndex={active === t.id ? 0 : -1}
          className="rg-tab"
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {t.icon ? <Icon name={t.icon} size={14} /> : null}
          {t.label}
          {t.badge != null && t.badge !== false ? <Badge tone={t.badgeTone}>{t.badge}</Badge> : null}
        </button>
      ))}
    </div>
  );
}
export function TabPanel({ id, idPrefix = 'rg', children }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel-${id}`} aria-labelledby={`${idPrefix}-tab-${id}`} className="rg-tabpanel" tabIndex={0}>
      {children}
    </div>
  );
}

/* ───────────── Spinner / Skeleton ───────────── */
export function Spinner({ size = 16, label }) {
  return (
    <span role={label ? 'status' : undefined} aria-label={label} style={{ display: 'inline-flex' }}>
      <span className="rg-spinner" style={{ width: size, height: size }} />
    </span>
  );
}
export function Skeleton({ w = '100%', h = 14, r, style }) {
  return <span className="rg-skel" style={{ width: w, height: h, borderRadius: r, ...style }} aria-hidden />;
}

/* ───────────── Empty / Error / Banner ───────────── */
export function EmptyState({ art, icon = 'radar', title, description, actions, compact, children }) {
  return (
    <div className={cx('rg-empty', compact && 'rg-empty--compact')}>
      {art || (
        <div className="rg-empty-art" aria-hidden>
          <RippleArt size={compact ? 56 : 96} icon={icon} />
        </div>
      )}
      {title ? <h3>{title}</h3> : null}
      {description ? <p>{description}</p> : null}
      {children}
      {actions ? <div className="rg-row-wrap" style={{ justifyContent: 'center' }}>{actions}</div> : null}
    </div>
  );
}
export function RippleArt({ size = 96, icon = 'radar', color = 'var(--rg-brand)' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" aria-hidden>
      <circle cx="48" cy="48" r="44" fill="none" stroke={color} strokeOpacity=".12" strokeWidth="2" />
      <circle cx="48" cy="48" r="32" fill="none" stroke={color} strokeOpacity=".22" strokeWidth="2" />
      <circle cx="48" cy="48" r="20" fill={color} fillOpacity=".1" stroke={color} strokeOpacity=".4" strokeWidth="2" />
      <g transform="translate(36 36)" stroke={color}>
        <Icon name={icon} size={24} color={color} />
      </g>
      <circle cx="80" cy="26" r="4" fill="#C9372C" />
      <circle cx="18" cy="66" r="3.5" fill="#E2B203" />
      <circle cx="74" cy="74" r="3" fill="#1D7AFC" />
    </svg>
  );
}
export function ErrorState({ error, title = 'Something went wrong', onRetry, compact }) {
  const msg = typeof error === 'string' ? error : error?.message;
  return (
    <div className={cx('rg-empty', compact && 'rg-empty--compact')} role="alert">
      <div aria-hidden>
        <RippleArt size={compact ? 56 : 88} icon="alert" color="var(--rg-danger-bold)" />
      </div>
      <h3>{title}</h3>
      {msg ? <p>{msg}</p> : null}
      {error?.code ? <span className="rg-code">{error.code}</span> : null}
      {onRetry ? (
        <Button icon="refresh" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
export function Banner({ tone = 'info', icon, title, children, actions }) {
  const defaultIcon = { danger: 'alert', warning: 'alert', success: 'check', info: 'info', discovery: 'conflict' }[tone];
  const color = { danger: 'var(--rg-danger)', warning: 'var(--rg-warning)', success: 'var(--rg-success)', info: 'var(--rg-info)', discovery: 'var(--rg-discovery)' }[tone];
  return (
    <div className={cx('rg-banner', `rg-banner--${tone}`)} role={tone === 'danger' ? 'alert' : 'status'}>
      <span className="rg-banner-icon">
        <Icon name={icon || defaultIcon} size={18} color={color} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        {title ? <div className="rg-banner-title">{title}</div> : null}
        {children ? <div className="rg-small" style={{ marginTop: title ? 2 : 0 }}>{children}</div> : null}
      </div>
      {actions ? <div className="rg-row">{actions}</div> : null}
    </div>
  );
}

/* ───────────── Tooltip ─────────────
 * The bubble is only rendered while the trigger is hovered or focused, in a portal with
 * position: fixed, clamped to the viewport. A hidden tooltip therefore takes no layout space
 * and can never widen the page (the old always-rendered, opacity-0 bubbles did).
 * `focusable` makes the trigger itself a tab stop: use it when the wrapped content is not
 * interactive, so keyboard users can reach the explanation too. The text is always exposed to
 * assistive technology through aria-describedby. */
export function Tooltip({ content, children, focusable = false }) {
  const id = useId();
  const ref = useRef(null);
  const [anchor, setAnchor] = useState(null);
  useEffect(() => {
    if (!anchor) return undefined;
    const hide = () => setAnchor(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [anchor]);
  if (!content) return children;
  const show = () => ref.current && setAnchor(ref.current.getBoundingClientRect());
  const hide = () => setAnchor(null);
  return (
    <>
      <span
        ref={ref}
        className={cx('rg-tip-wrap', focusable && 'rg-tip-wrap--focusable')}
        tabIndex={focusable ? 0 : undefined}
        aria-describedby={id}
        onPointerEnter={show}
        onPointerLeave={hide}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(e) => e.key === 'Escape' && hide()}
      >
        {children}
      </span>
      <span id={id} hidden>
        {content}
      </span>
      {anchor ? <TipBubble anchor={anchor}>{content}</TipBubble> : null}
    </>
  );
}
function TipBubble({ anchor, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(anchor.left + anchor.width / 2 - w / 2, vw - w - 8));
    let top = anchor.top - h - 6;
    if (top < 8) top = anchor.bottom + 6;
    top = Math.max(8, Math.min(top, vh - h - 8));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.classList.add('rg-tip--shown');
  });
  if (typeof document === 'undefined') return null;
  return createPortal(
    <span ref={ref} className="rg-tip" aria-hidden="true">
      {children}
    </span>,
    document.body
  );
}

/* ───────────── Modal ───────────── */
export function Modal({ open, title, onClose, children, footer, wide, icon, iconColor, labelledBy }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const el = ref.current;
    const focusables = () => el?.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') || [];
    setTimeout(() => {
      const f = focusables();
      (f[1] || f[0])?.focus(); // skip the close "x" when possible
    }, 20);
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
      if (e.key === 'Tab') {
        const f = Array.from(focusables());
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="rg-blanket" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div ref={ref} className={cx('rg-modal', wide && 'rg-modal--wide')} role="dialog" aria-modal="true" aria-labelledby={labelledBy || titleId}>
        <div className="rg-modal-header">
          {icon ? <Icon name={icon} size={20} color={iconColor} /> : null}
          <h2 id={titleId}>{title}</h2>
          <Button variant="subtle" iconOnly icon="x" label="Close" onClick={onClose} />
        </div>
        <div className="rg-modal-body">{children}</div>
        {footer ? <div className="rg-modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}

/* ───────────── Form controls ───────────── */
export function Field({ label, help, error, required, children, htmlFor, className }) {
  const auto = useId();
  const msgId = error || help ? `${htmlFor || auto}-msg` : undefined;
  // Wire the help / error text to the control so screen readers announce it with the field.
  let control = children;
  if (msgId && htmlFor && isValidElement(children)) {
    const prev = children.props['aria-describedby'];
    control = cloneElement(children, {
      'aria-describedby': prev ? `${prev} ${msgId}` : msgId,
      'aria-invalid': error ? true : children.props['aria-invalid'],
    });
  }
  return (
    <div className={cx('rg-field', className)}>
      {label ? (
        <label className="rg-label" htmlFor={htmlFor}>
          {label}
          {required ? <span className="rg-req" aria-hidden>*</span> : null}
        </label>
      ) : null}
      {control}
      {error ? (
        <span id={msgId} className="rg-error-text">
          <Icon name="alert" size={12} /> {error}
        </span>
      ) : help ? (
        <span id={msgId} className="rg-help">
          {help}
        </span>
      ) : null}
    </div>
  );
}
export function TextInput({ mono, className, ...rest }) {
  return <input className={cx('rg-input', mono && 'rg-input--mono', className)} {...rest} />;
}
export function TextArea({ className, ...rest }) {
  return <textarea className={cx('rg-textarea', className)} {...rest} />;
}
export function Select({ options = [], className, placeholder, ...rest }) {
  return (
    <select className={cx('rg-select', className)} {...rest}>
      {placeholder ? (
        <option value="" disabled>
          {placeholder}
        </option>
      ) : null}
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
export function Checkbox({ checked, onChange, label, help, plain, disabled, id }) {
  const auto = useId();
  const cid = id || auto;
  return (
    <label className={cx('rg-check', checked && 'rg-check--on', plain && 'rg-check--plain')} htmlFor={cid} style={disabled ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}>
      <input id={cid} type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} />
      <span>
        <span className="rg-check-label">{label}</span>
        {help ? <span className="rg-check-help" style={{ display: 'block' }}>{help}</span> : null}
      </span>
    </label>
  );
}
export function Toggle({ checked, onChange, label, description, disabled }) {
  const id = useId();
  const descId = `${id}-desc`;
  return (
    <div className="rg-row rg-toggle-row" style={{ alignItems: 'flex-start', gap: 12 }}>
      <button
        type="button"
        role="switch"
        id={id}
        aria-checked={!!checked}
        aria-describedby={description ? descId : undefined}
        className="rg-toggle-track"
        disabled={disabled}
        onClick={() => onChange?.(!checked)}
      >
        <span className="rg-sr-only">{label}</span>
      </button>
      <label htmlFor={id} style={{ cursor: disabled ? 'not-allowed' : 'pointer', minWidth: 0 }}>
        <span className="rg-strong" style={{ fontSize: 13 }}>{label}</span>
        {description ? (
          <span id={descId} className="rg-help" style={{ display: 'block' }}>
            {description}
          </span>
        ) : null}
      </label>
    </div>
  );
}
/** Segmented single-choice control; options [{value,label}] (value may be null/boolean). */
export function Segmented({ options, value, onChange, label, disabled }) {
  return (
    <div className="rg-segment" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={value === o.value} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
/** Free-text chips editor (press Enter or comma to add). */
export function ChipsInput({ values = [], onChange, placeholder = 'Type and press Enter', transform = (v) => v, disabled, ariaLabel, mono }) {
  const [text, setText] = useState('');
  const add = () => {
    const v = transform(text.trim());
    if (v && !values.includes(v)) onChange([...values, v]);
    setText('');
  };
  return (
    <div className="rg-chips-input" style={disabled ? { opacity: 0.7 } : undefined}>
      {values.map((v) => (
        <Chip key={v} onRemove={disabled ? undefined : () => onChange(values.filter((x) => x !== v))} className={mono ? 'rg-mono' : undefined}>
          {v}
        </Chip>
      ))}
      {!disabled ? (
        <input
          aria-label={ariaLabel || placeholder}
          value={text}
          placeholder={values.length ? '' : placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add();
            } else if (e.key === 'Backspace' && !text && values.length) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => text.trim() && add()}
        />
      ) : null}
    </div>
  );
}
/** Toggle-button multi-select. options [{value,label}] */
export function MultiSelect({ options, values = [], onChange, disabled, label }) {
  return (
    <div className="rg-multi" role="group" aria-label={label}>
      {options.map((o) => {
        const on = values.includes(o.value);
        return (
          <button key={o.value} type="button" aria-pressed={on} disabled={disabled} onClick={() => onChange(on ? values.filter((v) => v !== o.value) : [...values, o.value])}>
            {on ? <Icon name="check" size={12} strokeWidth={3} /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ───────────── Table ───────────── */
export function Table({ columns, rows, rowKey = (r, i) => r.id ?? r.key ?? i, empty, caption, dense }) {
  return (
    <div className="rg-table-wrap">
      <table className="rg-table" style={dense ? { fontSize: 12 } : undefined}>
        {caption ? <caption className="rg-sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={c.align === 'right' ? 'rg-num' : undefined} style={{ width: c.width }}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length}>{empty || <span className="rg-muted">Nothing to show</span>}</td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={rowKey(r, i)}>
                {columns.map((c) => (
                  <td key={c.key} className={c.align === 'right' ? 'rg-num' : undefined}>
                    {c.render ? c.render(r, i) : r[c.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ───────────── Stat tile ───────────── */
export function Stat({ label, value, unit, hint, tone, icon, delay = 0 }) {
  return (
    <div className={cx('rg-stat', tone && `rg-stat--${tone}`)} style={{ animationDelay: `${delay}ms` }}>
      <span className="rg-stat-label">
        {icon ? <Icon name={icon} size={14} /> : null}
        {label}
      </span>
      <span className="rg-stat-value">
        {value}
        {unit ? <small>{unit}</small> : null}
      </span>
      {hint ? <span className="rg-stat-hint">{hint}</span> : null}
    </div>
  );
}

/* ───────────── Avatar ───────────── */
const AVATAR_COLORS = ['#1D7AFC', '#22A06B', '#8270DB', '#C9372C', '#B38600', '#0B7A8A', '#AE4787', '#5E4DB2'];
export function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
export function Avatar({ name, size = 24, title }) {
  let h = 0;
  for (const ch of name || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span className="rg-avatar" style={{ width: size, height: size, background: name ? AVATAR_COLORS[h % AVATAR_COLORS.length] : 'var(--rg-text-subtlest)', fontSize: size <= 24 ? 10 : 12 }} title={title || name} aria-label={title || name || 'Unassigned'} role="img">
      {name ? initials(name) : '?'}
    </span>
  );
}

/* ───────────── External link ───────────── */
export function ExtLink({ href, children, className, title }) {
  if (!href) return <span className={className}>{children}</span>;
  return (
    <a
      href={href}
      className={className}
      title={title}
      onClick={(e) => {
        e.preventDefault();
        openUrl(href);
      }}
    >
      {children}
    </a>
  );
}

/* ───────────── Toasts ───────────── */
const ToastCtx = createContext({ push: () => {} });
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t) => {
      const id = Math.random().toString(36).slice(2);
      setToasts((list) => [...list.slice(-3), { id, tone: 'success', ...t }]);
      setTimeout(() => dismiss(id), t.duration || (t.tone === 'error' ? 9000 : 6500));
    },
    [dismiss]
  );
  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      <div className="rg-toasts" aria-live="polite" aria-relevant="additions">
        {toasts.map((t) => (
          <div key={t.id} className={cx('rg-toast', `rg-toast--${t.tone}`)} role={t.tone === 'error' ? 'alert' : 'status'}>
            <Icon name={t.tone === 'error' ? 'alert' : t.tone === 'warning' ? 'info' : 'check'} size={18} color={t.tone === 'error' ? 'var(--rg-danger)' : t.tone === 'warning' ? 'var(--rg-warning)' : 'var(--rg-success)'} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="rg-toast-title">{t.title}</div>
              {t.body ? <div className="rg-toast-body">{t.body}</div> : null}
              {t.links?.length ? (
                <div className="rg-toast-links">
                  {t.links.map((l) => (
                    <ExtLink key={l.url + l.label} href={l.url}>
                      {l.label} ↗
                    </ExtLink>
                  ))}
                </div>
              ) : null}
            </div>
            <Button variant="subtle" size="sm" iconOnly icon="x" label="Dismiss notification" onClick={() => dismiss(t.id)} />
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ───────────── Misc ───────────── */
export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
export function formatDate(iso, withTime) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, withTime ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { year: 'numeric', month: 'short', day: 'numeric' });
}
export function timeAgo(iso) {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(s)) return iso;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return formatDate(iso);
}
