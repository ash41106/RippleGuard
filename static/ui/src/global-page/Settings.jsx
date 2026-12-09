import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, errorMessage } from '../shared/api.js';
import Icon from '../shared/components/Icon.jsx';
import { Avatar, Banner, Button, Card, Chip, ChipsInput, ErrorState, Field, formatDate, Lozenge, MultiSelect, Select, Skeleton, Spinner, TextArea, TextInput, Toggle, useDebounced, useToast } from '../shared/components/ui.jsx';
import { FRAMEWORKS } from '../shared/components/ecoFields.jsx';
import { PageHead } from './common.jsx';

const MODELS = [
  { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku (fast, low cost)' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet (richer narratives)' },
];
// Mirrors src/domain/config.js DEFAULT_REJECTION_PATTERN (read-only here: the backend owns it).
const DEFAULT_REJECTION_PATTERN =
  "\\b(?:reject\\w*|declin\\w*|denied|deny|refus\\w*|won['’]?t\\s*(?:do|fix)|cancel+\\w*|abandon\\w*|invalid|duplicate|not\\s+approved|disapprov\\w*|fail\\w*|obsolete|withdrawn)\\b";
const DEFAULT_POLICY = { independentApprover: true, assigneeMustSign: true, requireHuman: true, rejectionPattern: DEFAULT_REJECTION_PATTERN };
const STATUS_SAMPLES = ['Done', 'Approved', "Won't Do", 'Rejected', 'Declined', 'Cancelled', 'Duplicate', 'Not approved'];

/** Fill v2 fields an older backend (or a fresh install) has not stored yet. */
function withDefaults(cfg) {
  if (!cfg) return cfg;
  return {
    ...cfg,
    gateDoneCategory: cfg.gateDoneCategory ?? true,
    approvalPolicy: { ...DEFAULT_POLICY, ...(cfg.approvalPolicy || {}) },
  };
}

const SAMPLE_TEXT = 'Replace BC-X200 with BC-Y350 on the ES-300 pack (see ENG-42). Also re-crimp TRM-08A in HSG-220 per ISO 9001 8.5.6.';

const CHANGE_TYPES = [
  ['design', 'Design'],
  ['material', 'Material'],
  ['supplier', 'Supplier / source'],
  ['process', 'Process'],
  ['documentation', 'Documentation only'],
  ['labeling', 'Labeling'],
  ['software', 'Firmware / software'],
];

export default function Settings() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, config: null, isAdmin: false });
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await invoke('page.getConfig');
      const config = withDefaults(res.config);
      setState({ loading: false, error: null, config, isAdmin: !!res.isAdmin });
      setForm(structuredCloneSafe(config));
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

  let rejectionError = null;
  if (form) {
    const rp = form.approvalPolicy?.rejectionPattern ?? '';
    if (!String(rp).trim()) rejectionError = 'Enter a pattern: an empty pattern would treat every resolution as an approval.';
    else
      try {
        new RegExp(rp, 'i');
      } catch (e) {
        rejectionError = `Invalid regular expression: ${e.message}`;
      }
  }
  const blocker = regexError ? 'Fix the part number pattern before saving.' : rejectionError ? 'Fix the rejection pattern before saving.' : null;

  const save = async () => {
    if (blocker) return;
    setSaving(true);
    try {
      const res = await invoke('page.saveConfig', { config: form });
      const config = withDefaults(res.config);
      setState((s) => ({ ...s, config }));
      setForm(structuredCloneSafe(config));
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
            <Toggle
              checked={!!form.gateDoneCategory}
              disabled={ro}
              onChange={(v) => set(['gateDoneCategory'], v)}
              label="Gate every transition into a Done-category status"
              description="On: any status in Jira's Done category is gated, even if it is not listed above. Off: only the gated statuses listed above."
            />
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

      <Card title="Approval policy" icon="approvals" subtitle="Which sign-offs count towards the release gate. An approval that breaks a rule is shown as Not valid and does not count.">
        <div className="rg-grid-2 rg-policy">
          <div className="rg-col" style={{ gap: 16 }}>
            <Toggle
              checked={!!form.approvalPolicy?.independentApprover}
              disabled={ro}
              onChange={(v) => set(['approvalPolicy', 'independentApprover'], v)}
              label="ECO author cannot sign its own approvals"
              description="The person who raised the ECO needs an independent approver for every department."
            />
            <Toggle
              checked={!!form.approvalPolicy?.assigneeMustSign}
              disabled={ro}
              onChange={(v) => set(['approvalPolicy', 'assigneeMustSign'], v)}
              label="Only the assigned approver or a configured department approver can sign"
              description="Stops anyone else from closing an approval sub-task on the approver's behalf."
            />
            <Toggle
              checked={!!form.approvalPolicy?.requireHuman}
              disabled={ro}
              onChange={(v) => set(['approvalPolicy', 'requireHuman'], v)}
              label="Automation and app accounts cannot sign"
              description="Approvals closed by automation rules or apps don't count."
            />
          </div>
          <RejectionTester
            pattern={form.approvalPolicy?.rejectionPattern ?? ''}
            error={rejectionError}
            disabled={ro}
            onChange={(v) => set(['approvalPolicy', 'rejectionPattern'], v)}
            onReset={() => set(['approvalPolicy', 'rejectionPattern'], DEFAULT_REJECTION_PATTERN)}
          />
        </div>
      </Card>

      <Card title="Part number pattern" icon="part" subtitle="Regular expression used to find part numbers in issues, pages and tickets">
        <RegexTester pattern={form.partNumberPattern} error={regexError} disabled={ro} onChange={(v) => set(['partNumberPattern'], v)} />
      </Card>

      <Card title="Always-required approvals" icon="approvals" subtitle="Departments that must sign every change of a type, even if the person running the analysis can’t see the documents that would call for them.">
        <div className="rg-col" style={{ gap: 12 }}>
          {CHANGE_TYPES.map(([type, label]) => (
            <Field key={type} label={label}>
              <MultiSelect
                label={`Always required for ${label} changes`}
                options={depts.map(([id, d]) => ({ value: id, label: d.label }))}
                values={form.requiredByChangeType?.[type] || []}
                disabled={ro}
                onChange={(v) => set(['requiredByChangeType', type], v)}
              />
            </Field>
          ))}
        </div>
      </Card>

      <BomImport disabled={ro} />

      <div className="rg-grid-2">
        <Card title="Compliance frameworks" icon="shield" subtitle="Clauses mapped in the Compliance tab and audit report">
          <MultiSelect label="Compliance frameworks" options={FRAMEWORKS} values={form.frameworks || []} disabled={ro} onChange={(v) => set(['frameworks'], v)} />
        </Card>
        <Card title="AI narratives" icon="sparkle" subtitle="Forge LLM writes the plain-language summary; scores are always deterministic">
          <div className="rg-col" style={{ gap: 16 }}>
            <Toggle checked={form.ai?.narratives} disabled={ro} onChange={(v) => set(['ai', 'narratives'], v)} label="Generate AI narratives" description="Off: a deterministic template is used instead. Runs on Forge LLM; no data leaves Atlassian." />
            <Field label="Model" htmlFor="ai-model">
              <Select id="ai-model" value={form.ai?.model || 'claude-haiku-4-5-20251001'} disabled={ro || !form.ai?.narratives} onChange={(e) => set(['ai', 'model'], e.target.value)} options={MODELS} />
            </Field>
          </div>
        </Card>
      </div>

      {!ro ? (
        <div className="rg-row" style={{ position: 'sticky', bottom: 0, padding: '12px 0', background: 'var(--rg-surface)', borderTop: '1px solid var(--rg-border)', gap: 8, zIndex: 5 }}>
          <span className="rg-small rg-muted" style={{ flex: 1 }}>
            {blocker ? (
              <span className="rg-row" style={{ color: 'var(--rg-danger)', gap: 4 }} role="status">
                <Icon name="alert" size={12} /> {blocker}
              </span>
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
          <Button variant="primary" icon="check" loading={saving} disabled={!dirty || !!blocker} title={blocker || undefined} onClick={save}>
            Save settings
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** CSV bill of materials: saved immediately, separately from the other settings. */
function BomImport({ disabled }) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    invoke('page.getBom').then(setStatus).catch(() => setStatus(null));
  }, []);

  const run = async (name, payload, title) => {
    setBusy(true);
    try {
      const res = await invoke(name, payload);
      setStatus(res);
      setCsv('');
      toast.push({ title, body: res.skippedCount ? `${res.rows} rows saved; ${res.skippedCount} line(s) skipped (first: line ${res.skipped[0]}).` : `${res.rows} rows.` });
    } catch (e) {
      toast.push({ tone: 'error', title: 'Bill of materials not changed', body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Bill of materials" icon="part" subtitle="Lets RippleGuard trace which higher assemblies contain a changed part. BOM tables on Confluence pages are read automatically; import a CSV for BOMs kept elsewhere.">
      <div className="rg-col" style={{ gap: 12 }}>
        <span className="rg-small rg-muted">{status?.rows ? `${status.rows} parent–child rows imported ${formatDate(status.updatedAt)}.` : 'No CSV imported.'}</span>
        {!disabled ? (
          <>
            <input type="file" accept=".csv,.txt,.tsv" aria-label="Choose a CSV file" onChange={async (e) => setCsv((await e.target.files?.[0]?.text()) || '')} />
            <TextArea mono rows={5} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'parent,child\nPCA-100,BC-X200\nES-300,PCA-100'} aria-label="BOM rows" />
            <div className="rg-row-wrap" style={{ gap: 8 }}>
              <Button variant="primary" loading={busy} disabled={!csv.trim()} onClick={() => run('page.importBom', { csv }, 'Bill of materials imported')}>
                Import (replaces the previous one)
              </Button>
              {status?.rows ? (
                <Button variant="subtle" disabled={busy} onClick={() => run('page.clearBom', {}, 'Imported bill of materials removed')}>
                  Remove
                </Button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </Card>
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

/** Live rejection-pattern check: is a closed approval with this status / resolution a rejection? */
function RejectionTester({ pattern, error, disabled, onChange, onReset }) {
  const [sample, setSample] = useState("Won't Do");
  let verdict = null;
  if (!error && sample.trim()) {
    try {
      verdict = new RegExp(pattern, 'i').test(sample) ? 'rejection' : 'approval';
    } catch {
      verdict = null;
    }
  }
  return (
    <div className="rg-col" style={{ gap: 12, minWidth: 0 }}>
      <Field
        label="Rejection pattern"
        htmlFor="rej-re"
        error={error}
        help="Case-insensitive JavaScript regular expression. A closed approval whose status or resolution matches counts as a rejection, never as an approval."
      >
        <TextInput id="rej-re" mono value={pattern} disabled={disabled} onChange={(e) => onChange(e.target.value)} spellCheck={false} autoComplete="off" />
      </Field>
      {!disabled && pattern !== DEFAULT_REJECTION_PATTERN ? (
        <div>
          <Button size="sm" variant="subtle" icon="refresh" onClick={onReset}>
            Restore default pattern
          </Button>
        </div>
      ) : null}
      <Field label="Test a status or resolution" htmlFor="rej-sample" help="Type a status such as Won't Do, or pick one below.">
        <TextInput id="rej-sample" value={sample} onChange={(e) => setSample(e.target.value)} autoComplete="off" />
      </Field>
      <div className="rg-samples" role="group" aria-label="Example statuses">
        {STATUS_SAMPLES.map((x) => (
          <button key={x} type="button" aria-pressed={sample === x} onClick={() => setSample(x)}>
            {x}
          </button>
        ))}
      </div>
      <div className="rg-verdict" aria-live="polite">
        {verdict === 'rejection' ? (
          <Lozenge tone="danger" bold icon="xCircle">
            Rejection
          </Lozenge>
        ) : verdict === 'approval' ? (
          <Lozenge tone="success" bold icon="checkCircle">
            Approval
          </Lozenge>
        ) : (
          <Lozenge icon="info">{error ? 'Fix the pattern to test' : 'Type a status'}</Lozenge>
        )}
        <span className="rg-small rg-subtle rg-break">
          {verdict === 'rejection'
            ? `A done approval with "${sample}" blocks the gate as Rejected.`
            : verdict === 'approval'
              ? `A done approval with "${sample}" counts as approved (if the other rules pass).`
              : null}
        </span>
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
