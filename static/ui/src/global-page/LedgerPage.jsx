import { useCallback, useEffect, useState } from 'react';
import { invoke } from '../shared/api.js';
import Icon from '../shared/components/Icon.jsx';
import { Button, Card, EmptyState, ErrorState, ExtLink, Field, Select, Skeleton } from '../shared/components/ui.jsx';
import { GateBadge, LedgerIntegrityBanner, LedgerStatusRow, LedgerTimeline, RiskBadge, VerificationBadge } from '../shared/components/domain.jsx';
import { PageHead } from './common.jsx';

export default function LedgerPage({ dash, go }) {
  const ecos = dash.data?.ecos || [];
  const [ecoKey, setEcoKey] = useState('');
  const [state, setState] = useState({ data: null, loading: false, error: null });

  useEffect(() => {
    if (!ecoKey && ecos.length) setEcoKey(ecos[0].key);
  }, [ecos, ecoKey]);

  const load = useCallback(async (key) => {
    if (!key) return;
    setState({ data: null, loading: true, error: null });
    try {
      setState({ data: await invoke('page.getLedger', { ecoKey: key }), loading: false, error: null });
    } catch (error) {
      setState({ data: null, loading: false, error });
    }
  }, []);
  useEffect(() => {
    load(ecoKey);
  }, [ecoKey, load]);

  const eco = ecos.find((e) => e.key === ecoKey);
  const v = state.data?.verification;
  const anchor = v?.anchor ?? state.data?.anchor ?? null;

  return (
    <div className="rg-stack-24">
      <PageHead title="Audit ledger" description="A tamper-evident record of every analysis, approval, redline, gate decision and report for each ECO." />
      {dash.loading && !dash.data ? (
        <Skeleton h={200} r={12} />
      ) : !ecos.length ? (
        <Card>
          <EmptyState icon="ledger" title="No ECOs yet" description="Ledger events are written when an ECO is analyzed. Load the sample scenario to see a populated ledger." actions={<Button variant="primary" icon="database" onClick={() => go('sample')}>Load sample data</Button>} />
        </Card>
      ) : (
        <>
          <Card>
            <div className="rg-row-wrap" style={{ gap: 16, alignItems: 'flex-end' }}>
              <Field label="ECO" htmlFor="ledger-eco" className="rg-spacer">
                <Select id="ledger-eco" value={ecoKey} onChange={(e) => setEcoKey(e.target.value)} options={ecos.map((e) => ({ value: e.key, label: `${e.key}: ${e.summary}` }))} />
              </Field>
              <Button icon="refresh" loading={state.loading} onClick={() => load(ecoKey)}>
                Re-verify
              </Button>
            </div>
            {eco ? (
              <div className="rg-row-wrap" style={{ gap: 12, marginTop: 12 }}>
                <ExtLink href={eco.url} className="rg-strong">
                  Open {eco.key} ↗
                </ExtLink>
                <GateBadge state={eco.gate} />
                <RiskBadge score={eco.riskScore} band={eco.riskBand} />
              </div>
            ) : null}
          </Card>

          <Card title={`Events for ${ecoKey}`} icon="ledger" actions={v ? <VerificationBadge verification={v} /> : null}>
            {state.loading ? (
              <div className="rg-col" style={{ gap: 12 }}>
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} h={44} />
                ))}
              </div>
            ) : state.error ? (
              <ErrorState compact title="Could not load the ledger" error={state.error} onRetry={() => load(ecoKey)} />
            ) : state.data ? (
              <>
                <LedgerIntegrityBanner verification={v} />
                <LedgerStatusRow verification={v} anchor={anchor} />
                <LedgerTimeline events={state.data.events || []} verification={v} />
                {v?.headHash ? (
                  <p className="rg-help rg-break" style={{ marginTop: 12 }}>
                    Head hash <span className="rg-mono rg-break">{v.headHash}</span>
                  </p>
                ) : null}
              </>
            ) : null}
          </Card>

          <Card flat sunken title="How verification works" icon="shieldCheck">
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: '20px' }} className="rg-subtle">
              <li>
                Each event stores <span className="rg-code">hash = SHA-256(prevHash + canonical JSON of the event)</span>; the first event chains from 64 zeros.
              </li>
              <li>Verification recomputes every hash in order. Editing, reordering or deleting any past event breaks every hash after it.</li>
              <li>After every append the head sequence number and hash are anchored on the ECO itself (the rippleguard-ledger Jira issue property), so truncating or rewriting the stored chain is detected too.</li>
              <li>Publish the audit report from the ECO panel to snapshot the head hash into Confluence as evidence.</li>
            </ol>
            <p className="rg-help" style={{ marginTop: 8 }}>
              <Icon name="lock" size={11} /> Stored in Forge storage inside Atlassian; nothing leaves your site.
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
