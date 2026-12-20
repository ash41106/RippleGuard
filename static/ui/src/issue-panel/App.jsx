import { useCallback, useEffect, useState } from 'react';
import { invoke, errorMessage, MOCK_MODE } from '../shared/api.js';

const TAB_IDS = ['radar', 'risk', 'approvals', 'disposition', 'compliance', 'profile'];
// Dev/mock only: ?tab=risk opens a tab directly (handy for screenshots).
const initialTab = () => {
  const t = MOCK_MODE ? new URLSearchParams(window.location.search).get('tab') : null;
  return TAB_IDS.includes(t) ? t : 'radar';
};
import Icon from '../shared/components/Icon.jsx';
import { Banner, Button, Card, EmptyState, ErrorState, Lozenge, Modal, Skeleton, TabPanel, Tabs, useToast, Chip, RippleArt } from '../shared/components/ui.jsx';
import { GateBadge, LogoMark, DOC_KIND_LABEL } from '../shared/components/domain.jsx';
import { ProgressRing } from '../shared/components/viz.jsx';
import { RadarTab, RiskTab, DispositionTab, ComplianceTab, NeedsAnalysis } from './tabs.jsx';
import ApprovalsTab, { summarizeApprovals } from './ApprovalsTab.jsx';
import ProfileTab, { inferProfileFromSummary } from './ProfileTab.jsx';

export default function App() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [tab, setTab] = useState(initialTab);
  const [ledger, setLedger] = useState(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [redlineOpen, setRedlineOpen] = useState(false);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [needsRerun, setNeedsRerun] = useState(false);

  const load = useCallback(async (silent) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      setData(await invoke('panel.getState'));
    } catch (e) {
      if (!silent) setError(e);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const loadLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      setLedger(await invoke('panel.getLedger'));
    } catch (e) {
      setLedger({ error: e });
    } finally {
      setLedgerLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (tab === 'compliance' && !ledger && !ledgerLoading) loadLedger();
  }, [tab, ledger, ledgerLoading, loadLedger]);

  const afterAction = () => {
    load(true);
    if (ledger) loadLedger();
  };
  const fail = (title, e) => toast.push({ tone: 'error', title, body: errorMessage(e) });

  const runAnalysis = async () => {
    setBusy('analyze');
    try {
      const res = await invoke('panel.runAnalysis');
      setData((d) => ({ ...d, isEco: true, analysis: res.analysis, gate: res.gate, profile: res.analysis?.profile || d.profile }));
      setNeedsRerun(false);
      const a = res.analysis;
      const nDocs = a?.impacts?.documents?.length || 0;
      const nTickets = a?.impacts?.tickets?.length || 0;
      toast.push({
        title: 'Impact analysis complete',
        body: `Risk ${a?.risk?.score} (${a?.risk?.band}) · ${nDocs} document${nDocs === 1 ? '' : 's'} · ${nTickets} open ticket${nTickets === 1 ? '' : 's'} · ~${a?.delay?.days ?? '?'} days`,
      });
      setTab('radar');
      afterAction();
    } catch (e) {
      fail('Analysis failed', e);
    } finally {
      setBusy(null);
    }
  };

  const createApprovals = async () => {
    setApprovalsOpen(false);
    setBusy('approvals');
    try {
      const res = await invoke('panel.createApprovals');
      // v2: the gate carries every approval (current and stale); v1: merge existing + created.
      let approvals;
      if (Array.isArray(res.gate?.approvals)) approvals = res.gate.approvals;
      else {
        const merged = [...(res.existing || []), ...(res.created || [])];
        const seen = new Set();
        approvals = merged.filter((a) => (seen.has(a.key) ? false : seen.add(a.key)));
      }
      setData((d) => ({ ...d, approvals, gate: res.gate || d.gate }));
      if (res.created?.length) {
        toast.push({
          title: `${res.created.length} approval sub-task${res.created.length === 1 ? '' : 's'} created`,
          body: 'Approvers have been assigned. The release gate stays closed until every required department has approved.',
          links: res.created.map((a) => ({ label: `${a.key} ${a.departmentLabel}`, url: a.url || `/browse/${a.key}` })),
        });
      } else {
        const n = res.existing?.length ?? approvals.length;
        toast.push({ tone: 'warning', title: 'Approvals already exist', body: `${n} existing approval sub-task${n === 1 ? ' was' : 's were'} reused; nothing new was created.` });
      }
      setTab('approvals');
      afterAction();
    } catch (e) {
      fail('Could not create approvals', e);
    } finally {
      setBusy(null);
    }
  };

  const postRedlines = async (pageIds) => {
    setRedlineOpen(false);
    setBusy('redlines');
    try {
      const res = await invoke('panel.postRedlines', pageIds ? { pageIds } : {});
      const posted = res.posted || [];
      const skipped = res.skipped || [];
      toast.push({
        tone: posted.length ? (skipped.length ? 'warning' : 'success') : 'warning',
        title: posted.length ? `Redlines posted on ${posted.length} page${posted.length === 1 ? '' : 's'}` : 'No redlines were posted',
        body: skipped.length ? `${skipped.length} skipped: ${skipped.map((s) => `${s.title} (${s.reason})`).join('; ')}` : `${posted.reduce((s, p) => s + (p.changes || 0), 0)} changes drafted as footer comments.`,
        links: posted.map((p) => ({ label: p.title, url: p.url })),
        duration: 10000,
      });
      afterAction();
    } catch (e) {
      fail('Could not post redlines', e);
    } finally {
      setBusy(null);
    }
  };

  const publishReport = async () => {
    setBusy('report');
    try {
      const res = await invoke('panel.publishReport');
      toast.push({ title: 'Audit report published', body: res.title, links: [{ label: 'Open report in Confluence', url: res.url }], duration: 10000 });
      afterAction();
    } catch (e) {
      fail('Could not publish the report', e);
    } finally {
      setBusy(null);
    }
  };

  const saveProfile = async (profile, { thenAnalyze } = {}) => {
    setBusy(thenAnalyze ? 'analyze' : 'save');
    try {
      const res = await invoke('panel.saveProfile', { profile });
      setData((d) => ({ ...d, isEco: true, profile: res.profile }));
      if (thenAnalyze) {
        setBusy(null);
        await runAnalysis();
      } else {
        setNeedsRerun(!!data?.analysis);
        toast.push({ title: 'ECO profile saved', body: data?.analysis ? 'Re-run the impact analysis to update the radar.' : 'Run the impact analysis to map the blast radius.' });
        load(true); // the gate re-evaluates the revision: picks up gate.changes
        if (ledger) loadLedger();
      }
      return true;
    } catch (e) {
      setBusy(null);
      fail('Could not save the profile', e);
      return false;
    } finally {
      setBusy((b) => (b === 'save' ? null : b));
    }
  };

  if (loading) return <PanelSkeleton />;
  if (error)
    return (
      <div className="rg-panel">
        <Card>
          <ErrorState title="RippleGuard could not load this issue" error={error} onRetry={() => load()} />
        </Card>
      </div>
    );
  if (!data) return null;

  const { analysis, gate, profile, capabilities = {} } = data;
  // v2 gates list every approval (current and stale); v1 only returned data.approvals.
  const approvals = Array.isArray(gate?.approvals) ? gate.approvals : data.approvals || [];
  const issueKey = data.issueKey || profile?.ecoKey || '';
  const summary = profile?.title || data.issueSummary || '';

  if (!data.isEco) {
    return (
      <div className="rg-panel">
        <NotEco
          issueKey={issueKey}
          summary={data.issueSummary || profile?.title}
          busy={busy}
          onTreat={() => saveProfile(inferProfileFromSummary(data.issueSummary || profile?.title || '', issueKey, profile), { thenAnalyze: true })}
        />
      </div>
    );
  }

  const gateState = analysis ? gate?.state : null;
  const appr = summarizeApprovals(analysis, gate, approvals);
  const changes = analysis ? appr.changes : [];
  const pendingCount = analysis ? appr.attention : 0;
  const compliancePending = analysis?.compliance?.filter((c) => c.status !== 'met').length || 0;
  const docs = analysis?.impacts?.documents || [];
  const redlineDocs = docs.filter((d) => ['sop', 'work-instruction', 'test-procedure', 'bom'].includes(d.docKind));
  const config = { ...(data.config || {}) };
  const createTitle = !analysis ? 'Run the impact analysis first' : changes.length ? 'Re-run the analysis first: the ECO changed after it was analysed' : undefined;

  const tabs = [
    { id: 'radar', label: 'Radar', icon: 'radar' },
    { id: 'risk', label: 'Risk', icon: 'risk', badge: analysis?.risk?.score ?? null, badgeLabel: analysis?.risk ? `risk score ${analysis.risk.score}` : undefined },
    { id: 'approvals', label: 'Approvals & Gate', icon: 'approvals', badge: pendingCount || null, badgeTone: pendingCount ? 'danger' : undefined, badgeLabel: pendingCount ? `${pendingCount} approval${pendingCount === 1 ? '' : 's'} outstanding` : undefined },
    { id: 'disposition', label: 'Disposition', icon: 'box' },
    { id: 'compliance', label: 'Compliance & Audit', icon: 'shield', badge: compliancePending || null, badgeLabel: compliancePending ? `${compliancePending} clause${compliancePending === 1 ? '' : 's'} pending` : undefined },
    { id: 'profile', label: 'ECO Profile', icon: 'edit' },
  ];

  return (
    <div className="rg-panel">
      <header className="rg-header">
        <div className="rg-header-id">
          <LogoMark size={32} />
          <div className="rg-header-title">
            <div className="rg-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="rg-key">{issueKey}</span>
              <GateBadge state={gateState} />
              {data?.ledgerSummary && data.ledgerSummary.count > 0 && !data.ledgerSummary.valid ? <Lozenge tone="warning" title={data.ledgerSummary.reason || 'The audit ledger could not be verified'}>ledger unverified</Lozenge> : null}
              {profile?.source === 'inferred' ? <Lozenge tone="info" title="Profile inferred from the summary and description">inferred</Lozenge> : null}
            </div>
            <span className="rg-sum" title={summary}>{summary}</span>
          </div>
          <ProgressRing value={analysis?.risk?.score ?? null} band={analysis?.risk?.band} size={52} />
        </div>
        <div className="rg-header-actions">
          <Button variant={analysis ? 'default' : 'primary'} icon={analysis ? 'refresh' : 'play'} loading={busy === 'analyze'} disabled={!!busy && busy !== 'analyze'} onClick={runAnalysis}>
            {analysis ? 'Re-run analysis' : 'Run impact analysis'}
          </Button>
          <Button
            variant={analysis && appr.missing.length && !changes.length ? 'primary' : 'default'}
            icon="users"
            loading={busy === 'approvals'}
            disabled={!analysis || changes.length > 0 || (!!busy && busy !== 'approvals')}
            title={createTitle}
            onClick={() => setApprovalsOpen(true)}
          >
            Create approvals
          </Button>
          <Button
            icon="edit"
            loading={busy === 'redlines'}
            disabled={!analysis || !redlineDocs.length || capabilities.confluence === false || (!!busy && busy !== 'redlines')}
            title={capabilities.confluence === false ? 'Confluence is not available on this site' : !analysis ? 'Run the impact analysis first' : !redlineDocs.length ? 'No SOP / WI pages reference these parts' : undefined}
            onClick={() => setRedlineOpen(true)}
          >
            Post SOP redlines
          </Button>
          <Button
            icon="publish"
            loading={busy === 'report'}
            disabled={!analysis || capabilities.confluence === false || (!!busy && busy !== 'report')}
            title={capabilities.confluence === false ? 'Confluence is not available on this site' : !analysis ? 'Run the impact analysis first' : undefined}
            onClick={publishReport}
          >
            Publish audit report
          </Button>
        </div>
      </header>

      {analysis && (changes.length || needsRerun) && tab !== 'approvals' ? (
        <div style={{ marginBottom: 12 }}>
          <Banner
            tone="warning"
            icon="edit"
            title={changes.length ? 'This ECO changed after it was analysed' : 'Profile changed since the last analysis'}
            actions={
              <Button size="sm" variant="primary" icon="refresh" loading={busy === 'analyze'} disabled={!!busy && busy !== 'analyze'} onClick={runAnalysis}>
                Re-run analysis
              </Button>
            }
          >
            {changes.length ? (
              <span className="rg-break">
                {changes
                  .slice(0, 3)
                  .map((c) => `${c.label || c.field}: ${c.from ?? 'not set'} → ${c.to ?? 'not set'}`)
                  .join(' · ')}
                {changes.length > 3 ? ` · +${changes.length - 3} more` : ''}. The release gate stays closed until the analysis is re-run and the new revision is approved.
              </span>
            ) : (
              'The radar, risk and approvals below still reflect the previous profile.'
            )}
          </Banner>
        </div>
      ) : null}

      <Tabs tabs={tabs} active={tab} onChange={setTab} label="Impact radar sections" idPrefix="rgp" />
      <TabPanel id={tab} idPrefix="rgp">
        {busy === 'analyze' && !analysis ? (
          <AnalyzingState issueKey={issueKey} />
        ) : tab === 'profile' ? (
          <ProfileTab profile={profile} frameworks={data.config?.frameworks} saving={busy === 'save'} onSave={saveProfile} hasAnalysis={!!analysis} />
        ) : tab === 'compliance' ? (
          <ComplianceTab
            analysis={analysis}
            ledger={ledger}
            ledgerLoading={ledgerLoading}
            onRefreshLedger={loadLedger}
            onRun={runAnalysis}
            busy={busy}
            ledgerSummary={data.ledgerSummary}
            approvals={approvals}
          />
        ) : !analysis ? (
          tab === 'radar' ? (
            <AnalyzeHero issueKey={issueKey} profile={profile} busy={busy} onRun={runAnalysis} onEdit={() => setTab('profile')} />
          ) : (
            <NeedsAnalysis onRun={runAnalysis} busy={busy} />
          )
        ) : tab === 'radar' ? (
          <RadarTab analysis={analysis} />
        ) : tab === 'risk' ? (
          <RiskTab analysis={analysis} />
        ) : tab === 'approvals' ? (
          <ApprovalsTab analysis={analysis} approvals={approvals} gate={gate} busy={busy} onCreate={() => setApprovalsOpen(true)} onRerun={runAnalysis} config={config} viewer={data.viewer} />
        ) : tab === 'disposition' ? (
          <DispositionTab analysis={analysis} />
        ) : null}
      </TabPanel>

      <Modal
        open={approvalsOpen}
        onClose={() => setApprovalsOpen(false)}
        title="Are these the right parts?"
        icon="users"
        footer={
          <>
            <Button variant="subtle" onClick={() => { setApprovalsOpen(false); setTab('profile'); }}>
              Correct them
            </Button>
            <Button variant="primary" icon="users" onClick={createApprovals}>
              Yes, create approvals
            </Button>
          </>
        }
      >
        <p style={{ marginBottom: 12 }}>
          Current part <span className="rg-code">{analysis?.parts?.current || 'not set'}</span>, new part{' '}
          <span className="rg-code">{analysis?.parts?.proposed || 'none'}</span>
          {analysis?.profile?.additionalParts?.length ? <>, also affected <span className="rg-code">{analysis.profile.additionalParts.join(', ')}</span></> : null}.
        </p>
        <p>
          {analysis?.profile?.source === 'inferred' ? 'RippleGuard read these from the work item text, which can go wrong. ' : ''}
          Approvers sign for exactly these parts.
        </p>
      </Modal>

      <Modal
        open={redlineOpen}
        onClose={() => setRedlineOpen(false)}
        title="Post SOP redlines?"
        icon="edit"
        wide
        footer={
          <>
            <Button variant="subtle" onClick={() => setRedlineOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" icon="send" onClick={() => postRedlines(redlineDocs.map((d) => d.id))}>
              Post {redlineDocs.length} redline{redlineDocs.length === 1 ? '' : 's'}
            </Button>
          </>
        }
      >
        <p style={{ marginBottom: 12 }}>
          RippleGuard will add a <b>draft redline footer comment</b> to each page below, showing every paragraph or table row that mentions{' '}
          <span className="rg-code">{analysis?.parts?.current || profile?.currentPart}</span> struck through, next to the new part number{' '}
          <span className="rg-code">{analysis?.parts?.proposed || profile?.proposedPart || '—'}</span>. Only the part number is changed in the draft: ratings and dimensions need a manual check. Page content is <b>not</b> edited; document owners review and apply the change.
        </p>
        <ul className="rg-list" aria-label="Pages that will receive a redline comment">
          {redlineDocs.map((d) => (
            <li key={d.id}>
              <Icon name="doc" size={16} color="#C9372C" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="rg-strong" style={{ fontSize: 13 }}>{d.title}</div>
                <div className="rg-small rg-muted">
                  {DOC_KIND_LABEL[d.docKind]} · {d.spaceName || d.spaceKey} · {d.matches?.length || 0} mention{d.matches?.length === 1 ? '' : 's'}
                  {d.ownerName ? ` · owner ${d.ownerName}` : ''}
                </div>
              </div>
              {d.safetySignals?.length ? <Lozenge tone="danger">safety</Lozenge> : null}
            </li>
          ))}
        </ul>
        <p className="rg-help" style={{ marginTop: 8 }}>Pages you cannot comment on are skipped and reported. The action is recorded in the audit ledger.</p>
      </Modal>
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="rg-panel" aria-busy="true" aria-label="Loading RippleGuard">
      <div className="rg-header">
        <div className="rg-header-id">
          <Skeleton w={32} h={32} r={8} />
          <div className="rg-col" style={{ gap: 6, flex: 1 }}>
            <Skeleton w={140} h={16} />
            <Skeleton w="70%" h={12} />
          </div>
          <Skeleton w={52} h={52} r={26} />
        </div>
        <div className="rg-row-wrap">
          {[150, 140, 150, 160].map((w) => (
            <Skeleton key={w} w={w} h={32} />
          ))}
        </div>
      </div>
      <div className="rg-row" style={{ gap: 16, margin: '8px 0 16px' }}>
        {[60, 50, 120, 90, 140, 90].map((w, i) => (
          <Skeleton key={i} w={w} h={14} />
        ))}
      </div>
      <div className="rg-radar-layout">
        <Skeleton h={420} r={12} />
        <div className="rg-col" style={{ gap: 12 }}>
          <Skeleton h={140} r={12} />
          <Skeleton h={100} r={12} />
          <Skeleton h={80} r={12} />
        </div>
      </div>
    </div>
  );
}

function AnalyzingState({ issueKey }) {
  const steps = ['Searching Confluence (CQL) for part references', 'Querying Teamwork Graph for linked pages', 'Finding open supplier & JSM tickets (JQL)', 'Scoring risk, routing approvers, estimating delay', 'Writing the narrative'];
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => Math.min(steps.length - 1, x + 1)), 650);
    return () => clearInterval(t);
  }, [steps.length]);
  return (
    <div className="rg-hero" role="status" aria-live="polite">
      <div className="rg-row" style={{ justifyContent: 'center' }}>
        <RippleArt size={110} icon="radar" />
      </div>
      <h2>Mapping the blast radius of {issueKey}…</h2>
      <ul className="rg-progress-steps" style={{ maxWidth: 380, margin: '0 auto', textAlign: 'left' }}>
        {steps.map((s, idx) => (
          <li key={s} className={idx < i ? 'rg-done' : idx === i ? 'rg-active' : undefined}>
            <Icon name={idx < i ? 'check' : idx === i ? 'activity' : 'clock'} size={14} />
            {s}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AnalyzeHero({ issueKey, profile, busy, onRun, onEdit }) {
  return (
    <div className="rg-hero">
      <div className="rg-row" style={{ justifyContent: 'center' }}>
        <RippleArt size={120} icon="radar" />
      </div>
      <h2>See what {issueKey} will ripple into</h2>
      <p>
        RippleGuard searches your SOPs, work instructions, BOMs and specs, open supplier and service tickets, and other ECOs for the affected parts. It then scores the risk, routes the
        approvers and estimates the delay. Everything stays inside Atlassian.
      </p>
      {profile?.currentPart || profile?.proposedPart ? (
        <div className="rg-row-wrap" style={{ justifyContent: 'center', marginBottom: 20 }}>
          <Chip color="#8590A2">
            <span className="rg-mono">{profile.currentPart || '?'}</span>
          </Chip>
          <Icon name="arrowRight" size={16} />
          <Chip color="#22A06B">
            <span className="rg-mono">{profile.proposedPart || '?'}</span>
          </Chip>
          {profile.productLine ? <Chip outline>{profile.productLine}</Chip> : null}
        </div>
      ) : null}
      <div className="rg-row-wrap" style={{ justifyContent: 'center' }}>
        <Button variant="primary" size="lg" icon="play" loading={busy === 'analyze'} onClick={onRun}>
          Run impact analysis
        </Button>
        <Button variant="subtle" icon="edit" onClick={onEdit}>
          Review ECO profile first
        </Button>
      </div>
      <p className="rg-help" style={{ marginTop: 16, marginBottom: 0 }}>Takes about 10 seconds · read-only · nothing is created until you choose to</p>
    </div>
  );
}

function NotEco({ issueKey, summary, busy, onTreat }) {
  return (
    <Card>
      <EmptyState
        icon="radar"
        title={`${issueKey || 'This issue'} isn't tracked as an ECO`}
        description="RippleGuard maps the impact of Engineering Change Orders. It recognises an issue as an ECO when any of these is true:"
        actions={
          <Button variant="primary" icon="radar" loading={busy === 'analyze'} onClick={onTreat}>
            Treat this issue as an ECO
          </Button>
        }
      >
        <ul className="rg-checklist" style={{ textAlign: 'left', maxWidth: 440 }}>
          <li>
            <span className="rg-checklist-num">1</span>
            <span>
              It has the label <span className="rg-code">eco</span> or <span className="rg-code">rippleguard</span>
            </span>
          </li>
          <li>
            <span className="rg-checklist-num">2</span>
            <span>
              Its issue type is <b>ECO</b>, <b>Engineering Change</b>, <b>Change Order</b> or <b>ECR</b>
            </span>
          </li>
          <li>
            <span className="rg-checklist-num">3</span>
            <span>
              Its summary starts with <span className="rg-code">ECO</span> or <span className="rg-code">ECR</span>
            </span>
          </li>
        </ul>
        {summary ? (
          <p className="rg-help" style={{ maxWidth: 440 }}>
            Treating it as an ECO saves a profile inferred from “{summary}” and runs the analysis. You can edit the profile afterwards. Admins can change detection rules in RippleGuard settings.
          </p>
        ) : null}
      </EmptyState>
    </Card>
  );
}
