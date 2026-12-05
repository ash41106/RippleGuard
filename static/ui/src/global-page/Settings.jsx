import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, errorMessage } from '../shared/api.js';
import Icon from '../shared/components/Icon.jsx';
import { Avatar, Banner, Button, Card, Chip, ChipsInput, ErrorState, Field, MultiSelect, Select, Skeleton, Spinner, TextArea, TextInput, Toggle, useDebounced, useToast } from '../shared/components/ui.jsx';
import { FRAMEWORKS } from '../shared/components/ecoFields.jsx';
import { PageHead } from './common.jsx';

const MODELS = [
  { value: 'claude-haiku-5-5', label: 'Claude Haiku (fast, low cost)' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet (richer narratives)' },
];
const SAMPLE_TEXT = 'Replace BC-X200 with BC-Y350 on the ES-300 pack (see ENG-42). Also re-crimp TRM-08A in HSG-220 per ISO 9001 8.5.6.';

export default function Settings() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, config: null, isAdmin: false });
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await invoke('page.getConfig');
      setState({ loading: false, error: null, config: res.config, isAdmin: !!res.isAdmin });
      setForm(structuredCloneSafe(res.config));
    } catch (error) {
      setState((s) => ({ ...s, loading: false, error }));
    }
  };
  useEffect(() => {
    load();
  }, []);

  const dirty = useMemo(() => form && state.config && JSON.stringify(form) !== JSON.stringify(state.config), [form, state.config]);
  const ro = !state.isAdmin;
  const set = (path, value) =>
    setForm((f) => {
      const next = structuredCloneSafe(f);
      let o = next;
      for (let i = 0; i < path.length - 1; i++) o = o[path[i]] = o[path[i]] || {};
      o[path[path.length - 1]] = value;
      return next;
    });

  let regexError = null;
  try {
    if (form) new RegExp(form.partNumberPattern, 'g');
  } catch (e) {
    regexError = e.message;
  }

  const save = async () => {
    if (regexError) return;
    setSaving(true);
    try {
      const res = await invoke('page.saveConfig', { config: form });
      setState((s) => ({ ...s, config: res.config }));
      setForm(structuredCloneSafe(res.config));
      toast.push({ title: 'Settings saved', body: 'New analyses and gate checks use these settings immediately.' });
    } catch (e) {
      toast.push({ tone: 'error', title: 'Could not save settings', body: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  const head = <PageHead title="Settings" description="Configure approvers, the release gate, ECO detection, part numbers, compliance frameworks and AI narratives for this site." />;
  if (state.loading && !form)
    return (
      <>
        {head}
        <div className="rg-stack-16">
          {[200, 160, 180].map((h, i) => (
            <Skeleton key={i} h={h} r={12} />
          ))}
        </div>
      </>
    );
  if (state.error)
    return (
      <>
        {head}
        <Card>
          <ErrorState title="Could not load settings" error={state.error} onRetry={load} />
        </Card>
      </>
    );
  if (!form) return null;

  const depts = Object.entries(form.departments || {});

  return (
    <div className="rg-stack-24">
      {head}
      {ro ? (
        <Banner tone="warning" icon="lock" title="Read-only">
          Only Jira administrators can change RippleGuard settings. You can review the current configuration below.
        </Banner>
      ) : null}

      <Card title="Departments & approvers" icon="users" subtitle="Who approves each department’s sign-off and how long it usually takes. RippleGuard picks the configured approver with the lowest open workload.">
        <div>
          {depts.map(([id, d]) => (
            <div className="rg-dept-row" key={id}>
              <Field label="Department" htmlFor={`dept-${id}`}>
                <TextInput id={`dept-${id}`} value={d.label} disabled={ro} onChange={(e) => set(['departments', id, 'label'], e.target.value)} />
              </Field>
              <Field label="Approvers">
                <ApproverEditor value={d.approvers || []} disabled={ro} onChange={(v) => set(['departments', id, 'approvers'], v)} label={d.label} />
              </Field>
              <Field label="Lead days" htmlFor={`lead-${id}`}>
                <TextInput id={`lead-${id}`} type="number" min={0} max={90} value={d.leadDays} disabled={ro} onChange={(e) => set(['departments', id, 'leadDays'], Math.max(0, Number(e.target.value) || 0))} />
              </Field>
            </div>
          ))}
        </div>
      </Card>

      <div className="rg-grid-2">
        <Card title="Release gate" icon="lock" subtitle="Enforced by the RippleGuard workflow validator">
          <div className="rg-col" style={{ gap: 16 }}>
            <Field label="Gated statuses" help="Transitions into these statuses are blocked until approvals are done (case-insensitive).">
              <ChipsInput values={form.gatedStatuses || []} disabled={ro} onChange={(v) => set(['gatedStatuses'], v)} placeholder="Add status and press Enter" ariaLabel="Add gated status" />
            </Field>
            <Toggle checked={form.requireAnalysisBeforeRelease} disabled={ro} onChange={(v) => set(['requireAnalysisBeforeRelease'], v)} label="Require an impact analysis before release" description="Blocks release of ECOs that were never analyzed." />
            <Field label="Approval sub-task label" htmlFor="appr-label">
              <TextInput id="appr-label" mono value={form.approvalLabel || ''} disabled={ro} onChange={(e) => set(['approvalLabel'], e.target.value)} />
            </Field>
          </div>
        </Card>

        <Card title="ECO detection" icon="radar" subtitle="An issue is treated as an ECO when any rule matches">
          <div className="rg-col" style={{ gap: 16 }}>
            <Field label="Labels">
              <ChipsInput values={form.ecoDetection?.labels || []} disabled={ro} onChange={(v) => set(['ecoDetection', 'labels'], v)} transform={(s) => s.toLowerCase()} ariaLabel="Add ECO label" />
            </Field>
            <Field label="Issue type names">
              <ChipsInput values={form.ecoDetection?.issueTypeNames || []} disabled={ro} onChange={(v) => set(['ecoDetection', 'issueTypeNames'], v)} ariaLabel="Add issue type" />
            </Field>
            <Field label="Summary prefixes">
              <ChipsInput values={form.ecoDetection?.summaryPrefixes || []} disabled={ro} onChange={(v) => set(['ecoDetection', 'summaryPrefixes'], v)} ariaLabel="Add summary prefix" />
            </Field>
            <Field label="Autopilot label" htmlFor="auto-label" help="Adding this label to an ECO runs analysis, approvals and redlines automatically.">
              <TextInput id="auto-label" mono value={form.autopilotLabel || ''} disabled={ro} onChange={(e) => set(['autopilotLabel'], e.target.value)} />
            </Field>
          </div>
        </Card>
      </div>

      <Card title="Part number pattern" icon="part" subtitle="Regular expression used to find part numbers in issues, pages and tickets">
        <RegexTester pattern={form.partNumberPattern} error={regexError} disabled={ro} onChange={(v) => set(['partNumberPattern'], v)} />
      </Card>

      <div className="rg-grid-2">
        <Card title="Compliance frameworks" icon="shield" subtitle="Clauses mapped in the Compliance tab and audit report">
          <MultiSelect label="Compliance frameworks" options={FRAMEWORKS} values={form.frameworks || []} disabled={ro} onChange={(v) => set(['frameworks'], v)} />
        </Card>
        <Card title="AI narratives" icon="sparkle" subtitle="Forge LLM writes the plain-language summary; scores are always deterministic">
          <div className="rg-col" style={{ gap: 16 }}>
            <Toggle checked={form.ai?.narratives} disabled={ro} onChange={(v) => set(['ai', 'narratives'], v)} label="Generate AI narratives" description="Off: a deterministic template is used instead. Runs on Forge LLM; no data leaves Atlassian." />
            <Field label="Model" htmlFor="ai-model">
              <Select id="ai-model" value={form.ai?.model || 'claude-haiku-5-5'} disabled={ro || !form.ai?.narratives} onChange={(e) => set(['ai', 'model'], e.target.value)} options={MODELS} />
            </Field>
          </div>
        </Card>
      </div>

      {!ro ? (
        <div className="rg-row" style={{ position: 'sticky', bottom: 0, padding: '12px 0', background: 'var(--rg-surface)', borderTop: '1px solid var(--rg-border)', gap: 8, zIndex: 5 }}>
          <span className="rg-small rg-muted" style={{ flex: 1 }}>
            {regexError ? (
              <span style={{ color: 'var(--rg-danger)' }}>Fix the part number pattern before saving.</span>
            ) : dirty ? (
              <>
                <Icon name="edit" size={12} /> Unsaved changes
              </>
            ) : (
              'All changes saved'
            )}
          </span>
          <Button variant="subtle" disabled={!dirty || saving} onClick={() => setForm(structuredCloneSafe(state.config))}>
            Discard
          </Button>
          <Button variant="primary" icon="check" loading={saving} disabled={!dirty || !!regexError} onClick={save}>
            Save settings
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function structuredCloneSafe(v) {
  return v == null ? v : JSON.parse(JSON.stringify(v));
}

function RegexTester({ pattern, error, disabled, onChange }) {
  const [sample, setSample] = useState(SAMPLE_TEXT);
  const pieces = useMemo(() => {
    if (error) return null;
    let re;
    try {
      re = new RegExp(pattern, 'g');
    } catch {
      return null;
    }
    const out = [];
    let last = 0;
    let m;
    let guard = 0;
    while ((m = re.exec(sample)) && guard++ < 500) {
      if (m[0] === '') {
        re.lastIndex++;
        continue;
      }
      if (m.index > last) out.push({ t: sample.slice(last, m.index) });
      out.push({ t: m[0], hit: true });
      last = m.index + m[0].length;
    }
    if (last < sample.length) out.push({ t: sample.slice(last) });
    return out;
  }, [pattern, sample, error]);
  const hits = pieces ? pieces.filter((p) => p.hit) : [];
  return (
    <div className="rg-col" style={{ gap: 12 }}>
      <Field label="Pattern" htmlFor="pn-re" error={error ? `Invalid regular expression: ${error}` : null} help="JavaScript regular expression syntax. Issue keys and standards (ISO, IEC, UL…) are excluded automatically by the backend.">
        <TextInput id="pn-re" mono value={pattern} disabled={disabled} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      </Field>
      <Field label="Try it" htmlFor="pn-sample" help="Type any text: matches are highlighted live in your browser.">
        <TextArea id="pn-sample" rows={2} value={sample} onChange={(e) => setSample(e.target.value)} />
      </Field>
      <div className="rg-regex-preview" aria-live="polite">
        {pieces ? pieces.map((p, i) => (p.hit ? <mark key={i} className="rg-hl">{p.t}</mark> : <span key={i}>{p.t}</span>)) : <span className="rg-muted">Fix the pattern to see matches.</span>}
      </div>
      <div className="rg-row-wrap" style={{ gap: 6 }}>
        <span className="rg-small rg-muted">
          {hits.length} match{hits.length === 1 ? '' : 'es'}
          {hits.length ? ':' : ''}
        </span>
        {[...new Set(hits.map((h) => h.t))].map((h) => (
          <span key={h} className="rg-code">
            {h}
          </span>
        ))}
      </div>
    </div>
  );
}

function ApproverEditor({ value, onChange, disabled, label }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [idx, setIdx] = useState(0);
  const debounced = useDebounced(q, 300);
  const boxRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    if (!debounced.trim()) {
      setResults([]);
      return undefined;
    }
    setLoading(true);
    invoke('page.searchUsers', { query: debounced.trim() })
      .then((r) => !cancelled && setResults((r || []).filter((u) => !value.some((v) => v.accountId === u.accountId))))
      .catch(() => !cancelled && setResults([]))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [debounced, value]);

  useEffect(() => {
    const onDoc = (e) => boxRef.current && !boxRef.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const add = (u) => {
    onChange([...value, { accountId: u.accountId, displayName: u.displayName }]);
    setQ('');
    setResults([]);
    setIdx(0);
  };

  return (
    <div className="rg-col" style={{ gap: 6 }}>
      {value.length ? (
        <div className="rg-row-wrap" style={{ gap: 6 }}>
          {value.map((u) => (
            <Chip key={u.accountId} onRemove={disabled ? undefined : () => onChange(value.filter((v) => v.accountId !== u.accountId))} removeLabel="Remove approver">
              <Avatar name={u.displayName} size={18} />
              {u.displayName}
            </Chip>
          ))}
        </div>
      ) : (
        <span className="rg-small rg-muted">No approver: RippleGuard falls back to document owners and ticket assignees.</span>
      )}
      {!disabled ? (
        <div className="rg-typeahead" ref={boxRef}>
          <TextInput
            value={q}
            placeholder="Search people…"
            aria-label={`Add approver for ${label}`}
            role="combobox"
            aria-expanded={open && results.length > 0}
            aria-autocomplete="list"
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
              setIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIdx((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && results[idx]) {
                e.preventDefault();
                add(results[idx]);
              } else if (e.key === 'Escape') setOpen(false);
            }}
          />
          {open && q.trim() ? (
            <div className="rg-typeahead-menu" role="listbox">
              {loading ? (
                <div className="rg-row rg-small rg-muted" style={{ padding: '8px 12px', gap: 8 }}>
                  <Spinner size={12} /> Searching…
                </div>
              ) : results.length ? (
                results.map((u, i) => (
                  <button key={u.accountId} type="button" role="option" aria-selected={i === idx} onMouseEnter={() => setIdx(i)} onClick={() => add(u)}>
                    <Avatar name={u.displayName} size={22} />
                    {u.displayName}
                  </button>
                ))
              ) : (
                <div className="rg-small rg-muted" style={{ padding: '8px 12px' }}>
                  No people found
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
