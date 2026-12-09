import Icon from '../shared/components/Icon.jsx';
import { Banner, Button, Card, Chip, EmptyState, ErrorState, ExtLink, Lozenge, Skeleton, Table, Tooltip, formatDate } from '../shared/components/ui.jsx';
import BlastRadiusGraph from '../shared/components/BlastRadiusGraph.jsx';
import {
  ClassCard,
  DelayTimeline,
  DOC_KIND_LABEL,
  FactorBars,
  FactorStack,
  LedgerIntegrityBanner,
  LedgerStatusRow,
  LedgerTimeline,
  LOCATION_LABEL,
  NodeGlyph,
  RecommendationChip,
  REC_STYLE,
  StatusDot,
  VerificationBadge,
} from '../shared/components/domain.jsx';
import { ProgressRing, bandColor } from '../shared/components/viz.jsx';
import { frameworkLabel, EFFECTIVITY_TYPES } from '../shared/components/ecoFields.jsx';

export function NeedsAnalysis({ onRun, busy }) {
  return (
    <Card>
      <EmptyState
        compact
        icon="radar"
        title="No analysis yet"
        description="Run the impact analysis to fill this section."
        actions={
          <Button variant="primary" icon="play" loading={busy === 'analyze'} onClick={onRun}>
            Run impact analysis
          </Button>
        }
      />
    </Card>
  );
}

/** Items the viewer is not allowed to see (viewer redaction, ARCHITECTURE §6c). */
export function restrictedTotal(restricted) {
  if (!restricted || typeof restricted !== 'object') return 0;
  return ['documents', 'tickets', 'conflicts'].reduce((s, k) => s + (Number(restricted[k]) || 0), 0);
}
export function RestrictedBanner({ restricted }) {
  const total = restrictedTotal(restricted);
  if (!total) return null;
  const parts = [
    [restricted.documents, 'document', 'documents'],
    [restricted.tickets, 'ticket', 'tickets'],
    [restricted.conflicts, 'conflicting ECO', 'conflicting ECOs'],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, one, many]) => `${n} ${Number(n) === 1 ? one : many}`);
  return (
    <Banner tone="info" icon="eyeOff" title={`${total} item${total === 1 ? ' is' : 's are'} hidden because you don't have permission to view ${total === 1 ? 'it' : 'them'}. The risk score still includes ${total === 1 ? 'it' : 'them'}.`}>
      Hidden: {parts.join(', ')}. Ask a Jira or Confluence admin for access if you need to review {total === 1 ? 'it' : 'them'}.
    </Banner>
  );
}

/* ═════════════════════════ 1. Radar ═════════════════════════ */
export function RadarTab({ analysis }) {
  const { impacts = {}, sources = {}, warnings = [] } = analysis;
  const docs = impacts.documents || [];
  const tickets = impacts.tickets || [];
  const conflicts = impacts.conflicts || [];
  const nodes = analysis.graph?.nodes || [];
  const approverCount = nodes.filter((n) => n.type === 'approver').length || (analysis.departments || []).filter((d) => d.required).length;
  const counts = [
    { label: 'Documents', value: docs.length, type: 'document' },
    { label: 'Open tickets', value: tickets.length, type: 'ticket' },
    { label: 'Approvers', value: approverCount, type: 'approver' },
    { label: 'Conflicts', value: conflicts.length, type: 'conflict' },
    { label: 'Parts', value: analysis.parts?.all?.length || 0, type: 'part' },
  ];
  const twg = sources.teamworkGraph || {};
  const twgTone = twg.status === 'ok' ? 'success' : twg.status === 'error' ? 'danger' : twg.status === 'empty' ? 'warning' : 'neutral';

  return (
    <div className="rg-stack-16">
      <RestrictedBanner restricted={analysis.restricted} />
      {conflicts.length ? (
        <Banner tone="discovery" title={`Conflicting ECO${conflicts.length > 1 ? 's' : ''} on the same part${conflicts.length > 1 ? 's' : ''}`}>
          {conflicts.map((c, i) => (
            <span key={c.key}>
              {i ? ' · ' : ''}
              <ExtLink href={c.url} className="rg-strong">
                {c.key}
              </ExtLink>{' '}
              {c.summary} <span className="rg-muted">({c.status}; shares {c.sharedParts?.join(', ')})</span>
            </span>
          ))}
          . Sequence or merge these changes before release.
        </Banner>
      ) : null}

      <div className="rg-radar-layout">
        <div className="rg-col" style={{ gap: 16, minWidth: 0 }}>
          <BlastRadiusGraph graph={analysis.graph} height={420} />
          {impacts.assemblies?.length ? (
            <Card title="Used in higher assemblies" icon="part" subtitle="Assemblies that contain the changed part, from bills of materials" flat>
              <ul className="rg-list">
                {impacts.assemblies.map((u) => (
                  <li key={u.part}>
                    <span className="rg-code">{u.part}</span>
                    <span className="rg-small rg-muted">
                      contains {u.childPart} · level {u.level} · {u.source === 'import' ? 'imported BOM' : <ExtLink href={u.url}>{u.pageTitle}</ExtLink>}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          <div className="rg-grid-2">
            <Card title="Affected documents" icon="doc" subtitle={`${docs.length} controlled document${docs.length === 1 ? '' : 's'} mention the parts`} flat>
              {docs.length ? (
                <ul className="rg-list">
                  {docs.map((d) => (
                    <li key={d.id} style={{ alignItems: 'flex-start' }}>
                      <span style={{ marginTop: 3, display: 'inline-flex' }}>
                        <NodeGlyph type="document" size={12} />
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <ExtLink href={d.url} className="rg-strong">
                          {d.title}
                        </ExtLink>
                        <div className="rg-small rg-muted">
                          {DOC_KIND_LABEL[d.docKind] || d.docKind} · {d.matches?.length || 0} match{d.matches?.length === 1 ? '' : 'es'}
                          {d.depth === 2 ? ' · linked (depth 2)' : ''}
                        </div>
                        {d.matches?.[0]?.snippet ? (
                          <div className="rg-small rg-subtle" style={{ marginTop: 2, fontStyle: 'italic', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={d.matches[0].snippet}>
                            “{d.matches[0].snippet}”
                          </div>
                        ) : null}
                        {d.safetySignals?.length ? (
                          <div className="rg-row-wrap" style={{ gap: 4, marginTop: 4 }}>
                            {d.safetySignals.map((s) => (
                              <Lozenge key={s} tone="danger">
                                {s}
                              </Lozenge>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rg-muted rg-small">No documents reference these parts.</p>
              )}
            </Card>
            <Card title="Open tickets" icon="ticket" subtitle="Supplier orders, service requests and work items" flat>
              {tickets.length ? (
                <ul className="rg-list">
                  {tickets.map((t) => (
                    <li key={t.key} style={{ alignItems: 'flex-start' }}>
                      <span style={{ marginTop: 3, display: 'inline-flex' }}>
                        <NodeGlyph type="ticket" size={12} />
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <ExtLink href={t.url} className="rg-strong">
                          {t.key}
                        </ExtLink>{' '}
                        <span style={{ fontSize: 13 }}>{t.summary}</span>
                        <div className="rg-row-wrap" style={{ gap: 6, marginTop: 4 }}>
                          <Lozenge tone={t.statusCategory === 'done' ? 'success' : t.statusCategory === 'indeterminate' ? 'info' : 'neutral'}>{t.status}</Lozenge>
                          <span className="rg-small rg-muted">
                            {t.kind === 'supplier-order' ? 'Supplier order' : t.kind === 'jsm-request' ? 'JSM request' : 'Work item'}
                            {t.assigneeName ? ` · ${t.assigneeName}` : ''}
                            {t.dueDate ? ` · due ${formatDate(t.dueDate)}` : ''}
                          </span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rg-muted rg-small">No open tickets reference these parts.</p>
              )}
            </Card>
          </div>
        </div>

        <aside className="rg-col" style={{ gap: 12, minWidth: 0 }} aria-label="Analysis summary">
          <Card
            title="Summary"
            icon="sparkle"
            actions={
              analysis.narrativeSource === 'llm' ? (
                <Tooltip content="Written by Forge LLM from the deterministic analysis. Scores are never AI-generated." focusable>
                  <Lozenge tone="discovery" icon="sparkle">AI</Lozenge>
                </Tooltip>
              ) : (
                <Tooltip content="Deterministic template (AI narratives off or unavailable)" focusable>
                  <Lozenge>Template</Lozenge>
                </Tooltip>
              )
            }
          >
            <p className="rg-narrative">{analysis.narrative}</p>
            <p className="rg-help" style={{ marginTop: 8 }}>Analyzed {formatDate(analysis.createdAt, true)}</p>
          </Card>
          <Card title="Blast radius" icon="radar" flat>
            <div className="rg-count-grid">
              {counts.map((c) => (
                <div className="rg-count" key={c.label}>
                  <b>{c.value}</b>
                  <span>
                    <NodeGlyph type={c.type} size={10} />
                    {c.label}
                  </span>
                </div>
              ))}
            </div>
            <div className="rg-row" style={{ marginTop: 12, gap: 12 }}>
              <span className="rg-small rg-subtle" style={{ flex: 1 }}>
                Class <b>{analysis.classification?.changeClass}</b> · ~<b>{analysis.delay?.days}</b> days to production
              </span>
              <span className="rg-small rg-strong" style={{ color: bandColor(analysis.risk?.band) }}>
                {analysis.risk?.band} risk
              </span>
            </div>
          </Card>
          {warnings.length ? (
            <Card flat sunken>
              <details className="rg-details">
                <summary>
                  <Icon name="chevronRight" size={14} className="rg-caret" />
                  <Icon name="alert" size={14} color="var(--rg-warning)" />
                  {warnings.length} warning{warnings.length === 1 ? '' : 's'}
                </summary>
                <ul style={{ margin: '8px 0 0', paddingLeft: 20, fontSize: 12, lineHeight: '18px' }} className="rg-subtle">
                  {warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
            </Card>
          ) : null}
          <Card flat sunken>
            <div className="rg-section-title">Sources</div>
            <div className="rg-sources">
              <Tooltip content={twg.detail || 'Teamwork Graph curated queries'} focusable>
                <Chip outline>
                  <StatusDot status={twg.status === 'ok' ? 'ok' : twg.status === 'error' ? 'error' : twg.status === 'empty' ? 'warn' : 'skipped'} />
                  Teamwork Graph: <Lozenge tone={twgTone}>{twg.status || 'skipped'}</Lozenge>
                  {twg.count != null ? <span className="rg-muted">{twg.count}</span> : null}
                </Chip>
              </Tooltip>
              <Chip outline>
                CQL <b>{sources.cql?.count ?? 0}</b>
              </Chip>
              <Chip outline>
                JQL <b>{sources.jql?.count ?? 0}</b>
              </Chip>
              {sources.jsm ? (
                <Chip outline>
                  JSM <b>{sources.jsm.count ?? 0}</b>
                </Chip>
              ) : null}
            </div>
            <p className="rg-help" style={{ marginTop: 8 }}>
              <Icon name="lock" size={11} /> Zero egress: searched as you, inside Atlassian. Items you cannot see are never shown.
            </p>
          </Card>
        </aside>
      </div>
    </div>
  );
}

/* ═════════════════════════ 2. Risk ═════════════════════════ */
export function RiskTab({ analysis }) {
  const { risk = {}, classification, delay } = analysis;
  return (
    <div className="rg-stack-16">
      <Card>
        <div className="rg-row" style={{ gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
          <ProgressRing value={risk.score} band={risk.band} size={104} stroke={10} />
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            <div className="rg-row" style={{ gap: 8 }}>
              <h3 style={{ fontSize: 18 }}>Risk score {risk.score}/100</h3>
              <Lozenge tone={risk.band === 'critical' ? 'danger' : risk.band === 'low' ? 'success' : 'warning'} bold>
                {risk.band}
              </Lozenge>
            </div>
            <p className="rg-small rg-subtle" style={{ margin: '4px 0 12px' }}>
              Explainable by design: the score is the sum of the rule-based factors below (each capped), clamped to 0–100. Bands: &lt;25 low · &lt;50 medium · &lt;75 high · else critical.
              {restrictedTotal(analysis.restricted) ? (
                <>
                  {' '}
                  <b>It also counts {restrictedTotal(analysis.restricted)} item{restrictedTotal(analysis.restricted) === 1 ? '' : 's'} you don't have permission to view.</b>
                </>
              ) : null}
            </p>
            <FactorStack factors={risk.factors || []} />
          </div>
        </div>
      </Card>
      <Card title="Score breakdown" icon="risk" subtitle="Why this score: every point is traceable to a fact found in Jira or Confluence">
        <FactorBars factors={risk.factors || []} total={risk.score} />
      </Card>
      <div className="rg-grid-2">
        <ClassCard classification={classification} />
        <Card
          title="Estimated delay"
          icon="clock"
          actions={
            <span style={{ fontSize: 24, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
              {delay?.days ?? '—'}
              <span className="rg-small rg-subtle" style={{ fontWeight: 500, marginLeft: 4 }}>
                days
              </span>
            </span>
          }
        >
          <p className="rg-small rg-subtle" style={{ marginBottom: 12 }}>
            Approvals run in parallel; document revisions and requalification are sequential on the critical path.
          </p>
          <DelayTimeline delay={delay} />
        </Card>
      </div>
    </div>
  );
}

/* ═════════════════════════ 3. Approvals & Gate: see ApprovalsTab.jsx ═════════════════════════ */

/* ═════════════════════════ 4. Disposition ═════════════════════════ */
export function DispositionTab({ analysis }) {
  const disp = analysis.disposition || {};
  const eff = disp.effectivity || {};
  const items = disp.items || [];
  const effLabel = EFFECTIVITY_TYPES.find((t) => t.value === eff.type)?.label || eff.type || '—';
  const total = items.reduce((s, i) => s + (i.qty || 0), 0);
  const byRec = items.reduce((acc, i) => ({ ...acc, [i.recommendation]: (acc[i.recommendation] || 0) + (i.qty || 0) }), {});
  const recColors = { 'use-as-is': '#22A06B', 'use-up': '#1D7AFC', rework: '#E2B203', scrap: '#C9372C', 'return-to-vendor': '#8270DB' };
  return (
    <div className="rg-stack-16">
      <Card title="Effectivity" icon="calendar" accent="brand">
        <div className="rg-row-wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
          <div>
            <div className="rg-section-title" style={{ marginBottom: 2 }}>Type</div>
            <div className="rg-strong" style={{ fontSize: 16 }}>{effLabel}</div>
          </div>
          {eff.value ? (
            <div>
              <div className="rg-section-title" style={{ marginBottom: 2 }}>Cut-in</div>
              <div className="rg-mono rg-strong" style={{ fontSize: 15 }}>{eff.value}</div>
            </div>
          ) : null}
        </div>
        {eff.advice ? (
          <p style={{ marginTop: 12, fontSize: 13 }}>
            <Icon name="info" size={14} color="var(--rg-info)" /> {eff.advice}
          </p>
        ) : null}
      </Card>
      <Card title="Inventory disposition" icon="box" subtitle={`${total.toLocaleString()} units across ${items.length} location${items.length === 1 ? '' : 's'}`}>
        {items.length ? (
          <>
            <div className="rg-stacked" style={{ marginBottom: 8 }} role="img" aria-label={Object.entries(byRec).map(([k, v]) => `${REC_STYLE[k]?.label || k}: ${v}`).join(', ')}>
              {Object.entries(byRec).map(([k, v], i) => (
                <span key={k} style={{ width: `${(v / total) * 100}%`, background: recColors[k] || '#8590A2', animationDelay: `${i * 80}ms` }} title={`${REC_STYLE[k]?.label || k}: ${v.toLocaleString()}`} />
              ))}
            </div>
            <div className="rg-row-wrap" style={{ gap: '4px 12px', marginBottom: 16 }}>
              {Object.entries(byRec).map(([k, v]) => (
                <span key={k} className="rg-small rg-row" style={{ gap: 4 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: recColors[k] }} aria-hidden />
                  {REC_STYLE[k]?.label || k} <b>{v.toLocaleString()}</b>
                </span>
              ))}
            </div>
            <Table
              caption="Inventory disposition by location"
              rowKey={(r) => r.location}
              columns={[
                { key: 'location', label: 'Location', render: (r) => <span className="rg-strong">{LOCATION_LABEL[r.location] || r.location}</span> },
                { key: 'qty', label: 'Qty', align: 'right', render: (r) => (r.qty ?? 0).toLocaleString() },
                { key: 'recommendation', label: 'Recommendation', render: (r) => <RecommendationChip value={r.recommendation} /> },
                { key: 'rationale', label: 'Rationale', render: (r) => <span className="rg-small rg-subtle">{r.rationale}</span> },
              ]}
              rows={items}
            />
          </>
        ) : (
          <EmptyState compact icon="box" title="No inventory recorded" description="Add stock quantities per location in the ECO Profile to get disposition advice." />
        )}
      </Card>
    </div>
  );
}

/* ═════════════════════════ 5. Compliance & Audit ═════════════════════════ */
export function ComplianceTab({ analysis, ledger, ledgerLoading, onRefreshLedger, onRun, busy, ledgerSummary, approvals = [] }) {
  const rows = analysis?.compliance || [];
  const met = rows.filter((r) => r.status === 'met').length;
  const verification = ledger?.verification || null;
  const anchor = verification?.anchor ?? ledger?.anchor ?? ledgerSummary?.anchor ?? null;
  return (
    <div className="rg-stack-16">
      {analysis ? (
        <Card
          title="Clause matrix"
          icon="shield"
          subtitle={`${met} of ${rows.length} clauses have evidence`}
          actions={
            rows.length ? (
              <div className="rg-progress" style={{ width: 120 }} role="progressbar" aria-valuenow={met} aria-valuemin={0} aria-valuemax={rows.length} aria-label="Clauses met">
                <span style={{ width: `${(met / rows.length) * 100}%`, background: 'var(--rg-success-bold)' }} />
              </div>
            ) : null
          }
        >
          <Table
            caption="Compliance clause matrix"
            rowKey={(r) => r.framework + r.clause}
            columns={[
              { key: 'framework', label: 'Framework', render: (r) => <Lozenge tone="info">{frameworkLabel(r.framework)}</Lozenge> },
              { key: 'clause', label: 'Clause', render: (r) => <span className="rg-mono rg-strong">{r.clause}</span> },
              {
                key: 'title',
                label: 'Requirement',
                render: (r) => (
                  <div style={{ minWidth: 180 }}>
                    <div className="rg-strong" style={{ fontSize: 13 }}>{r.title}</div>
                    <div className="rg-small rg-subtle">{r.obligation}</div>
                    {r.evidence?.length ? (
                      <div className="rg-row-wrap" style={{ gap: 4, marginTop: 4 }}>
                        {r.evidence.map((e) => (
                          <Chip key={e} outline style={{ height: 20, fontSize: 11 }}>
                            {e}
                          </Chip>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'status',
                label: 'Status',
                render: (r) =>
                  r.status === 'met' ? (
                    <Lozenge tone="success" icon="check">met</Lozenge>
                  ) : (
                    <Lozenge tone="warning" icon="clock">pending</Lozenge>
                  ),
              },
            ]}
            rows={rows}
          />
          <p className="rg-help" style={{ marginTop: 12 }}>
            <Icon name="info" size={12} /> RippleGuard maps ECO evidence to common clauses to help you prepare for audits. It is not a certification, legal advice or a substitute for your QMS
            procedures; your quality team and auditor decide whether a requirement is met.
          </p>
        </Card>
      ) : (
        <NeedsAnalysis onRun={onRun} busy={busy} />
      )}

      <Card
        title="Tamper-evident audit ledger"
        icon="ledger"
        subtitle="Each event is SHA-256 hash-chained to the previous one; editing any past event breaks the chain."
        actions={
          <>
            {verification ? <VerificationBadge verification={verification} /> : null}
            <Button size="sm" variant="subtle" iconOnly icon="refresh" label="Re-verify ledger" loading={ledgerLoading} onClick={onRefreshLedger} />
          </>
        }
      >
        {ledgerLoading && !ledger ? (
          <div className="rg-col" style={{ gap: 12 }}>
            {[0, 1, 2].map((i) => (
              <div key={i} className="rg-row" style={{ gap: 12 }}>
                <Skeleton w={32} h={32} r={16} />
                <div className="rg-col" style={{ flex: 1, gap: 6 }}>
                  <Skeleton w="40%" h={12} />
                  <Skeleton w="80%" h={12} />
                </div>
              </div>
            ))}
          </div>
        ) : ledger?.error ? (
          <ErrorState compact title="Could not load the ledger" error={ledger.error} onRetry={onRefreshLedger} />
        ) : ledger ? (
          <>
            <LedgerIntegrityBanner verification={verification} />
            <LedgerStatusRow verification={verification} anchor={anchor} />
            <LedgerTimeline events={ledger.events || []} verification={verification} people={peopleIndex(analysis, approvals)} />
          </>
        ) : null}
      </Card>
    </div>
  );
}

function peopleIndex(analysis, approvals = []) {
  const map = {};
  (analysis?.impacts?.people || []).forEach((p) => (map[p.accountId] = p.displayName));
  (analysis?.departments || []).forEach((d) => d.approver && (map[d.approver.accountId] = d.approver.displayName));
  approvals.forEach((a) => {
    if (a.assignee?.accountId) map[a.assignee.accountId] = a.assignee.displayName;
    if (a.signedBy?.accountId && a.signedBy.displayName) map[a.signedBy.accountId] = a.signedBy.displayName;
  });
  return map;
}
