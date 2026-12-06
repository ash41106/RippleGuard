import { useState } from 'react';
import Icon from '../shared/components/Icon.jsx';
import { Badge, Button, Card, EmptyState, ErrorState, ExtLink, Lozenge, Skeleton, Stat, Table, timeAgo, cx } from '../shared/components/ui.jsx';
import { GateBadge, RiskBadge } from '../shared/components/domain.jsx';
import { bandColor, bandOf } from '../shared/components/viz.jsx';
import { HoldStateLozenge, PageHead, inactiveLine, isActiveHold } from './common.jsx';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'ready', label: 'Ready' },
  { id: 'unknown', label: 'Not analyzed' },
];

export default function Portfolio({ dash, reload, go }) {
  const { data, loading, error } = dash;
  const [filter, setFilter] = useState('all');

  const head = (
    <PageHead
      title="Change portfolio"
      description="Every Engineering Change Order in flight, its risk and whether it may be released to production."
      actions={
        <>
          <Button icon="flask" onClick={() => go('simulator')}>
            What-if simulator
          </Button>
          <Button variant="subtle" iconOnly icon="refresh" label="Refresh" loading={loading} onClick={reload} />
        </>
      }
    />
  );

  if (loading && !data)
    return (
      <>
        {head}
        <div className="rg-grid-tiles" style={{ marginBottom: 20 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} h={96} r={12} />
          ))}
        </div>
        <Skeleton h={280} r={12} />
      </>
    );
  if (error)
    return (
      <>
        {head}
        <Card>
          <ErrorState title="Could not load the portfolio" error={error} onRetry={reload} />
        </Card>
      </>
    );

  const ecos = data?.ecos || [];
  const allHolds = data?.holds;
  // Only active holds count as "on hold"; released / deleted / part-removed holds are history (§6a).
  const holds = (allHolds || []).filter(isActiveHold);
  const inactive = (allHolds || []).filter((h) => !isActiveHold(h));
  const stats = data?.stats || {};
  const partsOnHold = Array.isArray(allHolds) ? new Set(holds.map((h) => h.part)).size : stats.partsOnHold ?? 0;

  if (!ecos.length)
    return (
      <>
        {head}
        <Card>
          <EmptyState
            icon="radar"
            title="No ECOs analyzed yet"
            description="Run an impact analysis from the RippleGuard panel on any ECO, or load the EV scooter sample scenario to explore every feature in under a minute."
            actions={
              <>
                <Button variant="primary" icon="database" onClick={() => go('sample')}>
                  Load sample data
                </Button>
                <Button icon="flask" onClick={() => go('simulator')}>
                  Try the simulator
                </Button>
              </>
            }
          />
        </Card>
      </>
    );

  const avgBand = bandOf(stats.avgRisk);
  const rows = [...ecos].filter((e) => filter === 'all' || e.gate === filter).sort((a, b) => (b.riskScore ?? -1) - (a.riskScore ?? -1));
  const count = (id) => (id === 'all' ? ecos.length : ecos.filter((e) => e.gate === id).length);

  return (
    <div className="rg-stack-24">
      {head}
      <div className="rg-grid-tiles">
        <Stat label="Active ECOs" icon="radar" value={stats.activeEcos ?? ecos.length} hint="In flight, not yet released" />
        <Stat label="Blocked at gate" icon="lock" value={stats.blocked ?? 0} tone={stats.blocked ? 'danger' : 'success'} hint="Pending approvals or analysis" delay={60} />
        <div className="rg-stat" style={{ animationDelay: '120ms' }}>
          <span className="rg-stat-label">
            <Icon name="risk" size={14} /> Average risk
          </span>
          <span className="rg-stat-value" style={{ color: bandColor(avgBand) }}>
            {stats.avgRisk ?? '—'}
            <small>/100</small>
          </span>
          <div className="rg-progress" aria-hidden>
            <span style={{ width: `${stats.avgRisk || 0}%`, background: bandColor(avgBand) }} />
          </div>
        </div>
        <Stat label="Parts on hold" icon="part" value={partsOnHold} tone={partsOnHold ? 'warning' : undefined} hint="Do not buy, kit or build" delay={180} />
      </div>

      <Card
        title="Engineering change orders"
        icon="layers"
        actions={
          <div className="rg-segment" role="radiogroup" aria-label="Filter by gate">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label} <span className="rg-muted">{count(f.id)}</span>
              </button>
            ))}
          </div>
        }
      >
        <Table
          caption="Engineering change orders"
          rowKey={(r) => r.key}
          empty={<span className="rg-muted">No ECOs match this filter.</span>}
          columns={[
            {
              key: 'key',
              label: 'ECO',
              render: (r) => (
                <ExtLink href={r.url || `/browse/${r.key}`} className="rg-strong">
                  {r.key}
                </ExtLink>
              ),
            },
            {
              key: 'summary',
              label: 'Summary',
              render: (r) => (
                <div style={{ minWidth: 200 }}>
                  <div>{r.summary}</div>
                  <div className="rg-row-wrap" style={{ gap: 4, marginTop: 4 }}>
                    {r.status ? <Lozenge>{r.status}</Lozenge> : null}
                    {(r.parts || []).slice(0, 3).map((p) => (
                      <span key={p} className="rg-code">
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              ),
            },
            { key: 'risk', label: 'Risk', render: (r) => <RiskBadge score={r.riskScore} band={r.riskBand} /> },
            { key: 'gate', label: 'Gate', render: (r) => <GateBadge state={r.gate} /> },
            {
              key: 'pending',
              label: 'Pending approvals',
              align: 'right',
              render: (r) => (r.pendingApprovals ? <Badge tone="danger">{r.pendingApprovals}</Badge> : <span className="rg-muted">0</span>),
            },
            { key: 'updated', label: 'Updated', render: (r) => <span className="rg-small rg-subtle" title={r.updatedAt}>{timeAgo(r.updatedAt)}</span> },
          ]}
          rows={rows}
        />
      </Card>

      <Card title="Parts on hold" icon="part" subtitle="Controlled by an open ECO. Check before purchasing, kitting or building." actions={<Button size="sm" variant="subtle" iconAfter="arrowRight" onClick={() => go('holds')}>Look up a part</Button>}>
        {holds.length ? (
          <ul className="rg-list">
            {holds.map((h) => (
              <li key={`${h.part}:${h.ecoKey}`} className={cx('rg-fade-in')}>
                <span style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: bandColor(h.riskBand) }} aria-hidden />
                <span className="rg-mono rg-strong" style={{ minWidth: 90 }}>
                  {h.part}
                </span>
                {h.proposedPart ? (
                  <span className="rg-small rg-subtle rg-row" style={{ gap: 4 }}>
                    <Icon name="arrowRight" size={12} />
                    <span className="rg-mono">{h.proposedPart}</span>
                  </span>
                ) : null}
                <span style={{ flex: 1, minWidth: 0 }} className="rg-small">
                  <ExtLink href={h.ecoUrl} className="rg-strong">
                    {h.ecoKey}
                  </ExtLink>{' '}
                  <span className="rg-subtle">{h.ecoSummary}</span>
                </span>
                <RiskBadge score={h.riskScore} band={h.riskBand} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="rg-muted rg-small">No parts are on hold.</p>
        )}
        {inactive.length ? (
          <details className="rg-details rg-earlier">
            <summary>
              <Icon name="chevronRight" size={14} className="rg-caret" />
              Released holds ({inactive.length})
            </summary>
            <ul className="rg-released-list" aria-label="Released holds">
              {inactive.map((h) => (
                <li key={`${h.part}:${h.ecoKey}`}>
                  <HoldStateLozenge hold={h} />
                  <span className="rg-mono rg-strong">{h.part}</span>
                  <ExtLink href={h.ecoUrl} className="rg-strong">
                    {h.ecoKey}
                  </ExtLink>
                  <span className="rg-small rg-muted">{inactiveLine(h)}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Card>
    </div>
  );
}
