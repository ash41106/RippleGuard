import { useMemo, useState } from 'react';
import Icon from '../shared/components/Icon.jsx';
import { Banner, Button, Card, Chip, ErrorState, ExtLink, Field, Lozenge, Skeleton, TextInput, timeAgo } from '../shared/components/ui.jsx';
import { RiskBadge } from '../shared/components/domain.jsx';
import { bandColor } from '../shared/components/viz.jsx';
import { errorMessage, invoke } from '../shared/api.js';
import { HoldStateLozenge, PageHead, inactiveLine, isActiveHold } from './common.jsx';

// Same normalisation as the backend's hold keys (hold:{PARTNORM}:{ecoKey}).
const norm = (p) => (p || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '_');

export default function HoldLookup({ dash, reload }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState(null);
  const all = dash.data?.holds || [];
  const orphans = dash.data?.orphanHolds || [];
  const [lifting, setLifting] = useState(null);
  const [liftError, setLiftError] = useState(null);
  const lift = async (ecoKey) => {
    setLifting(ecoKey);
    setLiftError(null);
    try {
      await invoke('page.releaseOrphanHold', { ecoKey });
      await reload();
    } catch (e) {
      setLiftError(errorMessage(e));
    } finally {
      setLifting(null);
    }
  };
  // Only active holds put a part "on hold"; released / deleted / part-removed ones are history (§6a).
  const holds = useMemo(() => all.filter(isActiveHold), [all]);
  const parts = [...new Set(holds.map((h) => h.part))];
  const results = query ? holds.filter((h) => norm(h.part) === norm(query)) : [];
  const history = query ? all.filter((h) => !isActiveHold(h) && norm(h.part) === norm(query)) : [];

  const check = (e, value) => {
    e?.preventDefault();
    const v = (value ?? text).trim().toUpperCase();
    if (!v) return;
    setText(v);
    setQuery(v);
  };

  return (
    <div className="rg-stack-24">
      <PageHead title="Part hold lookup" description="Before you purchase, kit or build: check whether a part is controlled by an open engineering change." actions={<Button variant="subtle" iconOnly icon="refresh" label="Refresh holds" loading={dash.loading} onClick={reload} />} />

      {orphans.map((o) => (
        <Banner
          key={o.ecoKey}
          tone="warning"
          title={`${o.ecoKey} can no longer be found, but still holds ${o.parts.join(', ')}`}
          actions={
            <Button loading={lifting === o.ecoKey} onClick={() => lift(o.ecoKey)}>
              Lift hold
            </Button>
          }
        >
          Lift the hold only if the work item was deleted. It also reads as missing when RippleGuard is not allowed to see it.
        </Banner>
      ))}
      {liftError ? <Banner tone="danger" title="The hold was not lifted">{liftError}</Banner> : null}

      <Card>
        <form onSubmit={check} className="rg-row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }} role="search">
          <Field label="Part number" htmlFor="hold-part" className="rg-spacer">
            <TextInput id="hold-part" mono value={text} onChange={(e) => setText(e.target.value.toUpperCase())} placeholder="e.g. BC-X200" autoComplete="off" style={{ fontSize: 16, minHeight: 40 }} />
          </Field>
          <Button type="submit" variant="primary" size="lg" icon="search" disabled={!text.trim() || dash.loading}>
            Check part
          </Button>
        </form>
        {parts.length ? (
          <div className="rg-row-wrap" style={{ marginTop: 12, gap: 6 }}>
            <span className="rg-small rg-muted">Currently on hold:</span>
            {parts.map((p) => (
              <button key={p} type="button" className="rg-chip rg-chip--outline" style={{ cursor: 'pointer' }} onClick={() => check(null, p)}>
                <span className="rg-mono">{p}</span>
              </button>
            ))}
          </div>
        ) : null}
      </Card>

      {dash.error ? (
        <Card>
          <ErrorState compact title="Could not load holds" error={dash.error} onRetry={reload} />
        </Card>
      ) : dash.loading && !dash.data ? (
        <Skeleton h={160} r={12} />
      ) : query ? (
        results.length ? (
          <div className="rg-stack-16 rg-slide-up">
            <Banner tone="danger" icon="lock" title={`${query} is on hold: do not purchase, kit or build`}>
              Controlled by {results.length} open ECO{results.length > 1 ? 's' : ''}. Use the replacement part once the change is released.
            </Banner>
            {results.map((h) => (
              <Card key={h.ecoKey} accent={h.riskBand === 'critical' || h.riskBand === 'high' ? 'danger' : 'brand'}>
                <div className="rg-row-wrap" style={{ gap: 12, alignItems: 'flex-start' }}>
                  <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                    <div className="rg-row-wrap" style={{ gap: 8 }}>
                      <ExtLink href={h.ecoUrl} className="rg-strong">
                        {h.ecoKey}
                      </ExtLink>
                      <HoldStateLozenge hold={h} />
                      {h.status ? <Lozenge>{h.status}</Lozenge> : null}
                    </div>
                    <div style={{ marginTop: 4 }}>{h.ecoSummary}</div>
                    <div className="rg-row-wrap" style={{ gap: 6, marginTop: 10 }}>
                      <span className="rg-code">{h.part}</span>
                      <Icon name="arrowRight" size={14} />
                      <span className="rg-code" style={{ background: 'var(--rg-success-bg)', color: 'var(--rg-success)' }}>{h.proposedPart || 'n/a'}</span>
                    </div>
                  </div>
                  <div className="rg-col" style={{ gap: 6, alignItems: 'flex-end' }}>
                    <RiskBadge score={h.riskScore} band={h.riskBand} />
                    <span className="rg-small rg-muted">updated {timeAgo(h.updatedAt)}</span>
                  </div>
                </div>
                {h.pendingApprovals?.length ? (
                  <div style={{ marginTop: 12 }}>
                    <div className="rg-section-title" style={{ marginBottom: 6 }}>Waiting for</div>
                    <div className="rg-row-wrap" style={{ gap: 6 }}>
                      {h.pendingApprovals.map((p) => (
                        <Chip key={p} color="#1D7AFC" outline>
                          {p}
                        </Chip>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="rg-small rg-subtle" style={{ marginTop: 12 }}>
                    <Icon name="check" size={12} color="var(--rg-success)" /> All approvals done; waiting for release.
                  </p>
                )}
                <div style={{ height: 3, borderRadius: 2, marginTop: 12, background: bandColor(h.riskBand), opacity: 0.5 }} aria-hidden />
              </Card>
            ))}
          </div>
        ) : (
          <Banner tone="success" icon="check" title={`${query} is clear`}>
            No active ECO holds on this part.{' '}
            {history.length ? 'Earlier holds were lifted; see the history below.' : 'Holds appear here as soon as an ECO that changes the part is analyzed.'}
          </Banner>
        )
      ) : null}

      {query && history.length && !dash.error ? (
        <Card title={`Hold history for ${query}`} icon="history" flat>
          <ul className="rg-released-list" aria-label={`Inactive holds on ${query}`}>
            {history.map((h) => (
                <li key={`${h.ecoKey}-${h.part}`}>
                  <HoldStateLozenge hold={h} />
                  <ExtLink href={h.ecoUrl} className="rg-strong">
                    {h.ecoKey}
                  </ExtLink>
                  <span className="rg-ellipsis rg-subtle" title={h.ecoSummary}>
                    {h.ecoSummary}
                  </span>
                  <span className="rg-small rg-muted">{inactiveLine(h)}</span>
                </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card flat sunken title="For developers & agents" icon="rovo">
        <p className="rg-small rg-subtle" style={{ marginBottom: 8 }}>
          The same check is available to Rovo and to external ERP / MES systems through the RippleGuard MCP server tool <span className="rg-code">check-change-impact</span> (also{' '}
          <span className="rg-code">list-active-eco-holds</span>, <span className="rg-code">get-eco-gate-status</span>, <span className="rg-code">simulate-part-change</span>).
        </p>
        <pre className="rg-regex-preview rg-mono" style={{ margin: 0, fontSize: 12, lineHeight: '18px' }}>
          {`→ check-change-impact { "partNumber": "BC-X200" }
← { "onHold": true, "ecoKey": "ENG-42", "riskScore": 78,
    "replacement": "BC-Y350", "gate": "blocked" }`}
        </pre>
      </Card>
    </div>
  );
}
