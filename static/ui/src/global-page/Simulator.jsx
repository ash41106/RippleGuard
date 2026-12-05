import { useEffect, useState } from 'react';
import { invoke, errorMessage, navigateTo, MOCK_MODE } from '../shared/api.js';
import Icon from '../shared/components/Icon.jsx';
import { Banner, Button, Card, Chip, EmptyState, ErrorState, ExtLink, Field, Lozenge, Modal, RippleArt, Select, Skeleton, Spinner, Stat, TextArea, TextInput, Toggle, useToast } from '../shared/components/ui.jsx';
import BlastRadiusGraph from '../shared/components/BlastRadiusGraph.jsx';
import { DOC_KIND_LABEL, FactorBars, ClassCard } from '../shared/components/domain.jsx';
import { RiskGauge } from '../shared/components/viz.jsx';
import { CHANGE_TYPES, FffFields, InterchangeableField, normPart } from '../shared/components/ecoFields.jsx';
import { PageHead } from './common.jsx';

const BLANK = { currentPart: '', proposedPart: '', description: '', productLine: '', changeType: 'design', fff: { form: false, fit: false, function: false }, interchangeable: null, safetyCritical: false, regulated: false };
const EXAMPLE = {
  currentPart: 'BC-X200',
  proposedPart: 'BC-Y350',
  description: 'Replace the HV battery connector with a 350 A positive-latch connector. Mating height increases by 1.6 mm and a new crimp terminal is needed.',
  productLine: 'ES-300 Scooter',
  changeType: 'design',
  fff: { form: false, fit: true, function: true },
  interchangeable: false,
  safetyCritical: true,
  regulated: true,
};

export default function Simulator() {
  const [form, setForm] = useState(BLANK);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [convertOpen, setConvertOpen] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  // Dev/mock only: ?demo=1 runs the example immediately (for screenshots).
  useEffect(() => {
    if (MOCK_MODE && new URLSearchParams(window.location.search).get('demo') === '1') {
      setForm(EXAMPLE);
      simulate(null, EXAMPLE);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const simulate = async (e, override) => {
    e?.preventDefault();
    const input = override || form;
    if (!input.currentPart.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const payload = { ...input, currentPart: normPart(input.currentPart), proposedPart: normPart(input.proposedPart) || null, productLine: input.productLine.trim() || null };
      setResult(await invoke('page.simulate', payload));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <PageHead
        title="What-if simulator"
        description="Estimate the blast radius, risk and delay of a part change before anyone writes an ECO. Nothing is created in Jira or Confluence."
      />
      <div className="rg-sim-layout">
        <form onSubmit={simulate} className="rg-sticky" aria-label="Simulation inputs">
          <Card title="Proposed change" icon="flask" actions={<Button size="sm" variant="link" onClick={() => setForm(EXAMPLE)}>Use example</Button>}>
            <div className="rg-col" style={{ gap: 14 }}>
              <div className="rg-form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
                <Field label="Current part" required htmlFor="sim-cur">
                  <TextInput id="sim-cur" mono value={form.currentPart} onChange={(e) => set('currentPart', e.target.value.toUpperCase())} placeholder="BC-X200" autoComplete="off" required />
                </Field>
                <Field label="Proposed part" htmlFor="sim-prop">
                  <TextInput id="sim-prop" mono value={form.proposedPart} onChange={(e) => set('proposedPart', e.target.value.toUpperCase())} placeholder="BC-Y350" autoComplete="off" />
                </Field>
              </div>
              <Field label="Description" htmlFor="sim-desc" help="Mention materials, ratings, dimensions or suppliers; RippleGuard detects safety and form/fit/function signals.">
                <TextArea id="sim-desc" rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Replace … with … because …" />
              </Field>
              <div className="rg-form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
                <Field label="Product line" htmlFor="sim-pl">
                  <TextInput id="sim-pl" value={form.productLine} onChange={(e) => set('productLine', e.target.value)} placeholder="ES-300 Scooter" />
                </Field>
                <Field label="Change type" htmlFor="sim-ct">
                  <Select id="sim-ct" value={form.changeType} onChange={(e) => set('changeType', e.target.value)} options={CHANGE_TYPES} />
                </Field>
              </div>
              <FffFields value={form.fff} onChange={(v) => set('fff', v)} />
              <InterchangeableField value={form.interchangeable} onChange={(v) => set('interchangeable', v)} />
              <Toggle checked={form.safetyCritical} onChange={(v) => set('safetyCritical', v)} label="Safety-critical" description="High voltage, brakes, structural, flammability…" />
              <Toggle checked={form.regulated} onChange={(v) => set('regulated', v)} label="Regulated product" description="ISO 9001 / 13485, FDA QMSR, AS9100, IATF 16949" />
              <Button type="submit" variant="primary" size="lg" icon="radar" loading={loading} disabled={!form.currentPart.trim()}>
                Simulate impact
              </Button>
              <div className="rg-sandbox-note">
                <Icon name="shieldCheck" size={14} /> Sandbox mode: no tickets, pages or comments are created.
              </div>
            </div>
          </Card>
        </form>

        <section aria-live="polite" aria-busy={loading} style={{ minWidth: 0 }}>
          {loading ? (
            <SimLoading />
          ) : error ? (
            <Card>
              <ErrorState title="Simulation failed" error={error} onRetry={() => simulate()} />
            </Card>
          ) : result ? (
            <SimResult result={result} onConvert={() => setConvertOpen(true)} />
          ) : (
            <Card>
              <EmptyState
                icon="flask"
                title="Try a what-if"
                description="Enter the part you want to change. RippleGuard searches your documents and tickets as you, scores the risk and shows who would need to approve it."
                actions={
                  <Button
                    icon="play"
                    onClick={() => {
                      setForm(EXAMPLE);
                      simulate(null, EXAMPLE);
                    }}
                  >
                    Run the BC-X200 → BC-Y350 example
                  </Button>
                }
              />
            </Card>
          )}
        </section>
      </div>
      {result ? <ConvertModal open={convertOpen} onClose={() => setConvertOpen(false)} simulation={result} /> : null}
    </>
  );
}

function SimLoading() {
  return (
    <div className="rg-stack-16">
      <Card>
        <div className="rg-row" style={{ gap: 16, justifyContent: 'center', padding: 16 }}>
          <RippleArt size={88} icon="radar" />
          <div>
            <h3 style={{ fontSize: 16 }}>Simulating the ripple…</h3>
            <p className="rg-small rg-subtle">Searching documents and tickets, scoring risk, routing approvers.</p>
          </div>
        </div>
      </Card>
      <div className="rg-grid-tiles">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} h={96} r={12} />
        ))}
      </div>
      <Skeleton h={360} r={12} />
    </div>
  );
}

function SimResult({ result, onConvert }) {
  const docs = result.impacts?.documents || [];
  const tickets = result.impacts?.tickets || [];
  const required = (result.departments || []).filter((d) => d.required);
  const cls = result.classification || {};
  return (
    <div className="rg-stack-16 rg-slide-up">
      <Banner
        tone="success"
        icon="shieldCheck"
        title="No tickets were created: sandbox mode"
        actions={
          <Button variant="primary" icon="arrowRight" onClick={onConvert}>
            Convert to official ECO
          </Button>
        }
      >
        This is a simulation. Convert it to create a real ECO with this profile, then run approvals from the issue panel.
      </Banner>

      <div className="rg-grid-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        <Card title="Risk" icon="risk">
          <div className="rg-row" style={{ justifyContent: 'center' }}>
            <RiskGauge value={result.risk?.score ?? 0} band={result.risk?.band} />
          </div>
        </Card>
        <div className="rg-col" style={{ gap: 12 }}>
          <Stat label="Estimated delay" icon="clock" value={result.delay?.days ?? '—'} unit="days" hint={result.delay?.criticalPath?.map((c) => c.step).join(' → ')} />
          <Stat
            label="Change class"
            icon="layers"
            value={`Class ${cls.changeClass || '?'}`}
            tone={cls.changeClass === 'I' ? 'danger' : 'success'}
            hint={cls.requalification?.length ? `Requalification: ${cls.requalification.join(', ')}` : 'No requalification'}
            delay={80}
          />
        </div>
      </div>

      <Card title="Affected departments" icon="users" subtitle={`${required.length} approvals would be required`}>
        <div className="rg-row-wrap">
          {required.map((d) => (
            <Chip key={d.id} color="#1D7AFC" outline>
              {d.label}
              {d.approver ? <span className="rg-muted">· {d.approver.displayName}</span> : null}
            </Chip>
          ))}
          {!required.length ? <span className="rg-muted rg-small">No approvals required</span> : null}
        </div>
      </Card>

      <BlastRadiusGraph graph={result.graph} height={380} title="Simulated blast radius" />

      <div className="rg-grid-2">
        <Card title="Why this score" icon="risk">
          <FactorBars factors={result.risk?.factors || []} total={result.risk?.score} />
        </Card>
        <ClassCard classification={cls} />
      </div>

      <div className="rg-grid-2">
        <Card title="Affected SOPs & documents" icon="doc" subtitle={`${docs.length} found`} flat>
          {docs.length ? (
            <ul className="rg-list">
              {docs.map((d) => (
                <li key={d.id}>
                  <Icon name="doc" size={16} color="#C9372C" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <ExtLink href={d.url} className="rg-strong">
                      {d.title}
                    </ExtLink>
                    <div className="rg-small rg-muted">
                      {DOC_KIND_LABEL[d.docKind] || d.docKind} · {d.matches?.length || 0} mention{d.matches?.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  {d.safetySignals?.length ? <Lozenge tone="danger">safety</Lozenge> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="rg-muted rg-small">No documents mention this part.</p>
          )}
        </Card>
        <Card title="Open supplier tickets" icon="ticket" subtitle={`${tickets.length} found`} flat>
          {tickets.length ? (
            <ul className="rg-list">
              {tickets.map((t) => (
                <li key={t.key}>
                  <Icon name="ticket" size={16} color="#B38600" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <ExtLink href={t.url} className="rg-strong">
                      {t.key}
                    </ExtLink>{' '}
                    <span className="rg-small">{t.summary}</span>
                  </div>
                  <Lozenge tone="info">{t.status}</Lozenge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rg-muted rg-small">No open tickets reference this part.</p>
          )}
        </Card>
      </div>
      {result.narrative ? (
        <Card title="Summary" icon="sparkle" flat sunken actions={<Lozenge tone={result.narrativeSource === 'llm' ? 'discovery' : 'neutral'}>{result.narrativeSource === 'llm' ? 'AI' : 'Template'}</Lozenge>}>
          <p className="rg-narrative">{result.narrative}</p>
        </Card>
      ) : null}
    </div>
  );
}

function ConvertModal({ open, onClose, simulation }) {
  const toast = useToast();
  const [projects, setProjects] = useState(null);
  const [loadErr, setLoadErr] = useState(null);
  const [projectKey, setProjectKey] = useState('');
  const [issueTypeId, setIssueTypeId] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);

  useEffect(() => {
    if (!open || projects) return;
    invoke('page.getProjects')
      .then((p) => {
        setProjects(p || []);
        if (p?.length) setProjectKey(p[0].key);
      })
      .catch(setLoadErr);
  }, [open, projects]);

  const project = projects?.find((p) => p.key === projectKey);
  const types = (project?.issueTypes || []).filter((t) => !t.subtask);
  useEffect(() => {
    if (!types.length) return;
    const preferred = types.find((t) => /^(eco|engineering change|change order|ecr)$/i.test(t.name)) || types.find((t) => /task/i.test(t.name)) || types[0];
    setIssueTypeId(preferred.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, projects]);

  const close = () => {
    setCreated(null);
    onClose();
  };

  const convert = async () => {
    setBusy(true);
    try {
      const res = await invoke('page.convertToEco', { simulation, projectKey, issueTypeId });
      setCreated(res);
    } catch (e) {
      toast.push({ tone: 'error', title: 'Could not create the ECO', body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={created ? 'ECO created' : 'Convert to official ECO'}
      icon={created ? 'check' : 'arrowRight'}
      iconColor={created ? 'var(--rg-success)' : undefined}
      footer={
        created ? (
          <>
            <Button variant="subtle" onClick={close}>
              Close
            </Button>
            <Button variant="primary" iconAfter="external" onClick={() => navigateTo(`/browse/${created.issueKey}`)}>
              Open {created.issueKey}
            </Button>
          </>
        ) : (
          <>
            <Button variant="subtle" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" icon="plus" loading={busy} disabled={!projectKey || !issueTypeId} onClick={convert}>
              Create ECO
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div className="rg-col" style={{ gap: 12, alignItems: 'center', textAlign: 'center', padding: '8px 0' }}>
          <RippleArt size={80} icon="check" color="var(--rg-success-bold)" />
          <p>
            <ExtLink href={created.url} className="rg-strong">
              {created.issueKey}
            </ExtLink>{' '}
            was created with the simulated profile ({simulation.parts?.current}
            {simulation.parts?.proposed ? ` → ${simulation.parts.proposed}` : ''}). Open it and use the RippleGuard panel to run the full analysis and create approvals.
          </p>
          <p className="rg-help">A SIMULATION_CONVERTED event was written to the ECO’s audit ledger.</p>
        </div>
      ) : loadErr ? (
        <ErrorState compact title="Could not load projects" error={loadErr} />
      ) : !projects ? (
        <div className="rg-row" style={{ gap: 8 }}>
          <Spinner /> Loading projects…
        </div>
      ) : (
        <div className="rg-col" style={{ gap: 16 }}>
          <p className="rg-small rg-subtle">
            Creates a Jira work item titled “ECO: {simulation.parts?.current}
            {simulation.parts?.proposed ? ` → ${simulation.parts.proposed}` : ''}” with the <span className="rg-code">eco</span> label and stores the simulated profile on it.
          </p>
          <Field label="Project" htmlFor="cv-proj">
            <Select id="cv-proj" value={projectKey} onChange={(e) => setProjectKey(e.target.value)} options={projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }))} />
          </Field>
          <Field label="Issue type" htmlFor="cv-type" help="Sub-task types are not available for ECOs">
            <Select id="cv-type" value={issueTypeId} onChange={(e) => setIssueTypeId(e.target.value)} options={types.map((t) => ({ value: t.id, label: t.name }))} />
          </Field>
        </div>
      )}
    </Modal>
  );
}
