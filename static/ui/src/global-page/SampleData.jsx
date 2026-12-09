import { useEffect, useRef, useState } from 'react';
import { invoke, errorMessage, navigateTo } from '../shared/api.js';
import Icon from '../shared/components/Icon.jsx';
import { Banner, Button, Card, ErrorState, ExtLink, Field, Lozenge, Modal, RippleArt, Select, Skeleton, Spinner, useToast, formatDate } from '../shared/components/ui.jsx';
import { StatusDot } from '../shared/components/domain.jsx';
import { PageHead } from './common.jsx';

const countOf = (v) => (Array.isArray(v) ? v.length : Number(v) || 0);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const NO_PERMISSION = 'Only Jira administrators (or the person who loaded the sample) can load or reset sample data';

/** A kept/deleted entry may be a key string, a { key | title | id, reason } object, or a count. */
function itemLabel(it) {
  if (it == null) return '';
  if (typeof it !== 'object') return String(it);
  return it.key || it.title || it.id || '';
}

const SEED_STEPS = [
  'Creating Confluence pages: SOP-ASM-014, WI-TST-022, BOM Rev C, SPEC-ELC-031',
  'Creating supplier ticket SUP-17 (PO-44817, Voltix Interconnect Ltd.)',
  'Creating the main ECO and a conflicting ECO on the same part',
  'Linking pages, tickets and parts',
  'Indexing for search',
];

const TRY_NEXT = (ecoKey) => [
  { title: `Open ${ecoKey}`, body: 'Find the RippleGuard Impact Radar panel on the issue.' },
  { title: 'Run impact analysis', body: 'Watch the blast radius ripple out to SOPs, the supplier PO, approvers and the conflicting ECO.' },
  { title: 'Try transitioning the ECO to Done', body: 'The production gate blocks it and lists exactly what is missing.' },
  { title: 'Create approvals', body: 'Quality, Procurement, Safety and Manufacturing sub-tasks are created and assigned.' },
  { title: 'Ask Rovo', body: '“@RippleGuard What breaks if we replace BC-X200?”' },
  { title: 'Publish the audit report', body: 'An ISO 9001 / IATF 16949 evidence page with the verified hash chain lands in Confluence.' },
];

const DIAG_LABELS = { jira: 'Jira', confluence: 'Confluence', jsm: 'Jira Service Management', teamworkGraph: 'Teamwork Graph', llm: 'Forge LLM', storage: 'Forge storage' };

export default function SampleData({ onChanged }) {
  const toast = useToast();
  const [opts, setOpts] = useState({ projects: null, spaces: null, desks: null, error: null });
  const [sel, setSel] = useState({ projectKey: '', spaceId: '', serviceDeskId: '' });
  const [status, setStatus] = useState({ loading: true, data: null });
  const [seeding, setSeeding] = useState(false);
  const [step, setStep] = useState(0);
  const [seeded, setSeeded] = useState(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetResult, setResetResult] = useState(null);
  const timer = useRef(null);

  const loadStatus = async () => {
    setStatus((s) => ({ ...s, loading: true }));
    try {
      setStatus({ loading: false, data: await invoke('page.getSampleStatus') });
    } catch (e) {
      setStatus({ loading: false, data: null, error: e });
    }
  };

  useEffect(() => {
    loadStatus();
    Promise.all([invoke('page.getProjects'), invoke('page.getSpaces'), invoke('page.getServiceDesks').catch(() => [])])
      .then(([projects, spaces, desks]) => {
        setOpts({ projects: projects || [], spaces: spaces || [], desks: desks || [], error: null });
        setSel({ projectKey: projects?.[0]?.key || '', spaceId: spaces?.[0]?.id || '', serviceDeskId: desks?.[0]?.id || '' });
      })
      .catch((error) => setOpts({ projects: [], spaces: [], desks: [], error }));
    return () => clearInterval(timer.current);
  }, []);

  const seed = async () => {
    setSeeding(true);
    setSeeded(null);
    setResetResult(null);
    setStep(0);
    timer.current = setInterval(() => setStep((s) => Math.min(SEED_STEPS.length - 1, s + 1)), 900);
    try {
      const res = await invoke('page.seedSample', { projectKey: sel.projectKey, spaceId: sel.spaceId, ...(sel.serviceDeskId ? { serviceDeskId: sel.serviceDeskId } : {}) });
      setStep(SEED_STEPS.length);
      setSeeded(res);
      loadStatus();
      onChanged?.();
    } catch (e) {
      toast.push({ tone: 'error', title: 'Could not load sample data', body: errorMessage(e) });
    } finally {
      clearInterval(timer.current);
      setSeeding(false);
    }
  };

  const reset = async () => {
    setResetting(true);
    try {
      const res = (await invoke('page.resetSample')) || {};
      const keptN = countOf(res.kept?.pages) + countOf(res.kept?.issues);
      const warnN = res.warnings?.length || 0;
      toast.push({
        tone: keptN || warnN ? 'warning' : undefined,
        title: keptN ? 'Sample data partly removed' : 'Sample data removed',
        body: `Deleted ${plural(countOf(res.deleted?.pages), 'page')} and ${plural(countOf(res.deleted?.issues), 'issue')}.${keptN ? ` Kept ${plural(keptN, 'item')}.` : ''}`,
      });
      setResetResult(res);
      setSeeded(null);
      setResetOpen(false);
      loadStatus();
      onChanged?.();
    } catch (e) {
      toast.push({ tone: 'error', title: 'Reset failed', body: errorMessage(e) });
    } finally {
      setResetting(false);
    }
  };

  const manifest = status.data?.manifest;
  const isSeeded = !!status.data?.seeded;
  // v2: canManage = Jira admin or the person who seeded; seeding itself is admin-only (§5).
  const canManage = status.data ? status.data.canManage !== false : true;
  const canSeed = canManage && status.data?.isAdmin !== false;
  const seedBlocked = !status.loading && status.data && !canSeed;
  const ecoKey = seeded?.ecoKey || manifest?.ecoKey || 'the sample ECO';
  const ecoUrl = seeded?.ecoUrl || manifest?.ecoUrl;
  const pct = seeding ? Math.round((Math.min(step + 1, SEED_STEPS.length) / (SEED_STEPS.length + 1)) * 100) : seeded ? 100 : 0;

  return (
    <div className="rg-stack-24">
      <PageHead title="Sample data & diagnostics" description="Explore RippleGuard with a realistic manufacturing scenario, and check that every integration is healthy." />

      {seeded ? (
        <Card accent="success" className="rg-slide-up">
          <div className="rg-row-wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
            <RippleArt size={72} icon="check" color="var(--rg-success-bold)" />
            <div style={{ flex: '1 1 300px', minWidth: 0 }}>
              <h2 style={{ fontSize: 20, lineHeight: '24px' }}>Your EV scooter scenario is ready</h2>
              <p className="rg-subtle" style={{ marginTop: 4 }}>
                Created {countOf(seeded.created?.pages)} Confluence pages, {countOf(seeded.created?.tickets)} supplier {countOf(seeded.created?.tickets) === 1 ? 'ticket' : 'tickets'} and {countOf(seeded.created?.ecos)} ECOs.
              </p>
              {seeded.warnings?.length ? (
                <div style={{ marginTop: 12 }}>
                  <Banner tone="warning" title={`Loaded with ${plural(seeded.warnings.length, 'warning')}`}>
                    <ul className="rg-warn-list">
                      {seeded.warnings.map((w, i) => (
                        <li key={i} className="rg-break">{w}</li>
                      ))}
                    </ul>
                  </Banner>
                </div>
              ) : null}
              <div className="rg-row-wrap" style={{ marginTop: 12 }}>
                <Button variant="primary" iconAfter="external" onClick={() => navigateTo(`/browse/${ecoKey}`)}>
                  Open {ecoKey}
                </Button>
                {ecoUrl ? <ExtLink href={ecoUrl}>Open in new tab ↗</ExtLink> : null}
              </div>
            </div>
          </div>
          <div className="rg-section-title" style={{ marginTop: 20 }}>Try this next</div>
          <ol className="rg-checklist">
            {TRY_NEXT(ecoKey).map((t, i) => (
              <li key={t.title} className="rg-fade-in" style={{ animationDelay: `${i * 70}ms` }}>
                <span className="rg-checklist-num">{i + 1}</span>
                <span>
                  <b>{t.title}</b>
                  <span className="rg-subtle"> · {t.body}</span>
                </span>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}

      {resetResult ? <ResetResult result={resetResult} onDismiss={() => setResetResult(null)} /> : null}

      <Card>
        <div className="rg-row-wrap" style={{ gap: 20, alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 320px', minWidth: 0 }}>
            <Lozenge tone="discovery" icon="sparkle">
              Onboarding
            </Lozenge>
            <h2 style={{ fontSize: 20, lineHeight: '26px', margin: '8px 0 4px' }}>Load a realistic EV scooter battery-pack scenario in 30 seconds</h2>
            <p className="rg-subtle">
              The main ECO replaces battery connector <span className="rg-code">BC-X200</span> with <span className="rg-code">BC-Y350</span> on the ES-300 pack. It ripples into SOP-ASM-014,
              WI-TST-022, the BOM, a connector spec, an open purchase order with Voltix Interconnect Ltd. and a conflicting plating ECO.
            </p>
            <ul className="rg-row-wrap" style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', gap: 8 }}>
              {['5 Confluence pages', '2 ECOs', '1 supplier ticket', 'JSM request (optional)'].map((x) => (
                <li key={x} className="rg-chip rg-chip--outline">
                  <Icon name="check" size={12} color="var(--rg-success)" /> {x}
                </li>
              ))}
            </ul>
          </div>
          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
            {opts.error ? (
              <ErrorState compact title="Could not load projects or spaces" error={opts.error} />
            ) : !opts.projects ? (
              <div className="rg-col" style={{ gap: 12 }}>
                <Skeleton h={36} />
                <Skeleton h={36} />
                <Skeleton h={36} />
              </div>
            ) : (
              <div className="rg-col" style={{ gap: 12 }}>
                <Field label="Jira project" htmlFor="sd-proj" help="ECOs and supplier tickets are created here">
                  <Select id="sd-proj" value={sel.projectKey} disabled={seeding} onChange={(e) => setSel((s) => ({ ...s, projectKey: e.target.value }))} options={opts.projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }))} placeholder={opts.projects.length ? undefined : 'No projects available'} />
                </Field>
                <Field label="Confluence space" htmlFor="sd-space" help="SOPs, work instructions, BOM and spec pages">
                  <Select id="sd-space" value={sel.spaceId} disabled={seeding} onChange={(e) => setSel((s) => ({ ...s, spaceId: e.target.value }))} options={opts.spaces.map((s) => ({ value: s.id, label: `${s.name} (${s.key})` }))} placeholder={opts.spaces.length ? undefined : 'Confluence not available'} />
                </Field>
                <Field label="JSM service desk (optional)" htmlFor="sd-desk">
                  <Select id="sd-desk" value={sel.serviceDeskId} disabled={seeding} onChange={(e) => setSel((s) => ({ ...s, serviceDeskId: e.target.value }))} options={[{ value: '', label: 'None: skip the supplier request' }, ...opts.desks.map((d) => ({ value: d.id, label: `${d.projectName} (${d.projectKey})` }))]} />
                </Field>
                <Button
                  variant="primary"
                  size="lg"
                  icon={seedBlocked ? 'lock' : 'database'}
                  loading={seeding}
                  disabled={!sel.projectKey || !sel.spaceId || seedBlocked}
                  aria-describedby={seedBlocked ? 'sd-perm' : undefined}
                  onClick={seed}
                >
                  {isSeeded ? 'Load sample data again' : 'Load sample data'}
                </Button>
                {seedBlocked ? (
                  <p id="sd-perm" className="rg-help rg-perm-note">
                    <Icon name="lock" size={12} /> {NO_PERMISSION}.
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>
        {seeding || (seeded && step >= SEED_STEPS.length) ? (
          <div style={{ marginTop: 20 }} aria-live="polite">
            <div className="rg-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Sample data progress">
              <span style={{ width: `${pct}%` }} />
            </div>
            <ul className="rg-progress-steps">
              {SEED_STEPS.map((s, i) => (
                <li key={s} className={i < step ? 'rg-done' : i === step ? 'rg-active' : undefined}>
                  {i < step ? <Icon name="check" size={14} /> : i === step && seeding ? <Spinner size={12} /> : <Icon name="clock" size={14} />}
                  {s}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>

      <div className="rg-grid-2">
        <Card
          title="Sample data status"
          icon="database"
          actions={
            isSeeded ? (
              <Button
                size="sm"
                variant="danger"
                icon={canManage ? 'trash' : 'lock'}
                disabled={!canManage}
                title={canManage ? undefined : NO_PERMISSION}
                aria-describedby={canManage ? undefined : 'sd-reset-perm'}
                onClick={() => setResetOpen(true)}
              >
                Reset sample data
              </Button>
            ) : null
          }
        >
          {status.loading ? (
            <Skeleton h={60} />
          ) : status.error ? (
            <ErrorState compact title="Could not read status" error={status.error} onRetry={loadStatus} />
          ) : isSeeded ? (
            <div className="rg-col" style={{ gap: 8 }}>
              <div className="rg-row" style={{ gap: 8 }}>
                <StatusDot status="ok" />
                <span>
                  Loaded{manifest?.createdAt ? ` on ${formatDate(manifest.createdAt, true)}` : ''}
                  {manifest?.projectKey ? ` into ${manifest.projectKey}` : ''}
                  {manifest?.spaceKey ? ` / ${manifest.spaceKey}` : ''}
                </span>
              </div>
              {manifest?.pages?.length ? (
                <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13 }}>
                  {manifest.pages.map((p) => (
                    <li key={p.id || p.title}>
                      <ExtLink href={p.url}>{p.title}</ExtLink>
                    </li>
                  ))}
                </ul>
              ) : null}
              {manifest?.issues?.length ? (
                <div className="rg-row-wrap" style={{ gap: 6 }}>
                  {manifest.issues.map((k) => (
                    <ExtLink key={typeof k === 'string' ? k : k.key} href={`/browse/${typeof k === 'string' ? k : k.key}`} className="rg-code">
                      {typeof k === 'string' ? k : k.key}
                    </ExtLink>
                  ))}
                </div>
              ) : null}
              {!canManage ? (
                <p id="sd-reset-perm" className="rg-help rg-perm-note">
                  <Icon name="lock" size={12} /> {NO_PERMISSION}.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="rg-row" style={{ gap: 8 }}>
              <StatusDot status="skipped" />
              <span className="rg-subtle">Not loaded. Nothing has been created on this site.</span>
            </div>
          )}
        </Card>
        <Diagnostics />
      </div>

      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Reset sample data?"
        icon="alert"
        iconColor="var(--rg-danger)"
        footer={
          <>
            <Button variant="subtle" onClick={() => setResetOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" icon="trash" loading={resetting} onClick={reset}>
              Delete sample data
            </Button>
          </>
        }
      >
        <p>
          This permanently deletes the Confluence pages and Jira issues that RippleGuard created for the sample scenario
          {manifest?.issues?.length ? ` (${manifest.issues.length} issues, ${manifest.pages?.length || 0} pages)` : ''}. Your own data is never touched: only items listed in the sample manifest are removed.
        </p>
        <div style={{ marginTop: 12 }}>
          <Banner tone="warning" title="This cannot be undone">
            Ledger entries for sample ECOs are deleted too.
          </Banner>
        </div>
      </Modal>
    </div>
  );
}

/** Outcome of a reset: what was deleted, what was kept (and why), and any warnings. */
function ResetResult({ result, onDismiss }) {
  const keptPages = result.kept?.pages;
  const keptIssues = result.kept?.issues;
  const keptN = countOf(keptPages) + countOf(keptIssues);
  const warnings = result.warnings || [];
  const list = (items, kind) =>
    Array.isArray(items)
      ? items.map((it, i) => {
          const label = itemLabel(it);
          const isIssue = kind === 'issue' && /^[A-Z][A-Z0-9_]*-\d+$/.test(label);
          return (
            <li key={`${kind}-${label}-${i}`} className="rg-break">
              <Icon name={kind === 'issue' ? 'ticket' : 'doc'} size={13} />{' '}
              {isIssue ? (
                <ExtLink href={(typeof it === 'object' && it.url) || `/browse/${label}`} className="rg-strong">
                  {label}
                </ExtLink>
              ) : typeof it === 'object' && it.url ? (
                <ExtLink href={it.url} className="rg-strong">
                  {label || 'Page'}
                </ExtLink>
              ) : (
                <span className="rg-strong">{label || kind}</span>
              )}
              {typeof it === 'object' && it.reason ? <span className="rg-subtle"> · {it.reason}</span> : null}
            </li>
          );
        })
      : [];
  return (
    <Card
      accent={keptN || warnings.length ? 'warning' : 'success'}
      className="rg-slide-up"
      title={keptN ? 'Sample data partly removed' : 'Sample data removed'}
      icon={keptN || warnings.length ? 'alert' : 'check'}
      actions={<Button size="sm" variant="subtle" icon="x" iconOnly label="Dismiss reset result" onClick={onDismiss} />}
    >
      <p>
        Deleted {plural(countOf(result.deleted?.pages), 'Confluence page')} and {plural(countOf(result.deleted?.issues), 'Jira issue')}.
      </p>
      {keptN ? (
        <div style={{ marginTop: 12 }}>
          <div className="rg-section-title" style={{ marginBottom: 6 }}>
            Kept ({keptN})
          </div>
          <p className="rg-help" style={{ marginBottom: 6 }}>
            These items were not deleted, usually because someone changed them after they were loaded or you can't delete them. RippleGuard data for an issue is removed only once the issue itself is deleted.
          </p>
          {Array.isArray(keptPages) || Array.isArray(keptIssues) ? (
            <ul className="rg-warn-list">
              {list(keptIssues, 'issue')}
              {list(keptPages, 'page')}
            </ul>
          ) : (
            <p className="rg-small">
              {plural(countOf(keptIssues), 'issue')} and {plural(countOf(keptPages), 'page')} kept.
            </p>
          )}
        </div>
      ) : null}
      {warnings.length ? (
        <div style={{ marginTop: 12 }}>
          <Banner tone="warning" title={plural(warnings.length, 'warning')}>
            <ul className="rg-warn-list">
              {warnings.map((w, i) => (
                <li key={i} className="rg-break">{typeof w === 'string' ? w : w?.message || JSON.stringify(w)}</li>
              ))}
            </ul>
          </Banner>
        </div>
      ) : null}
    </Card>
  );
}

function Diagnostics() {
  const [state, setState] = useState({ loading: false, data: null, error: null, at: null });
  const run = async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      setState({ loading: false, data: await invoke('page.diagnostics'), error: null, at: new Date().toISOString() });
    } catch (error) {
      setState({ loading: false, data: null, error, at: null });
    }
  };
  useEffect(() => {
    run();
  }, []);
  const entries = state.data ? Object.keys(DIAG_LABELS).map((k) => [k, state.data[k] || { status: 'warn', detail: 'Not reported' }]) : [];
  const okCount = entries.filter(([, v]) => v.status === 'ok').length;
  return (
    <Card
      title="Diagnostics"
      icon="activity"
      subtitle={state.data ? `${okCount} of ${entries.length} healthy${state.at ? ` · checked ${formatDate(state.at, true)}` : ''}` : 'Checks every product and platform feature RippleGuard uses'}
      actions={<Button size="sm" icon="refresh" loading={state.loading} onClick={run}>Run checks</Button>}
    >
      {state.error ? (
        <ErrorState compact title="Diagnostics failed" error={state.error} onRetry={run} />
      ) : state.loading && !state.data ? (
        <div className="rg-diag">
          {Object.keys(DIAG_LABELS).map((k) => (
            <Skeleton key={k} h={56} />
          ))}
        </div>
      ) : (
        <div className="rg-diag">
          {entries.map(([k, v]) => (
            <div className="rg-diag-item" key={k}>
              <StatusDot status={v.status} />
              <div style={{ minWidth: 0 }}>
                <div className="rg-row" style={{ gap: 6 }}>
                  <span className="rg-strong" style={{ fontSize: 13 }}>{DIAG_LABELS[k]}</span>
                  <Lozenge tone={v.status === 'ok' ? 'success' : v.status === 'error' ? 'danger' : 'warning'}>{v.status}</Lozenge>
                </div>
                <div className="rg-small rg-subtle" style={{ marginTop: 2 }}>{v.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
