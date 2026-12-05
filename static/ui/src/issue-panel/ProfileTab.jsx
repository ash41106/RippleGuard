import { useEffect, useMemo, useState } from 'react';
import Icon from '../shared/components/Icon.jsx';
import { Banner, Button, Card, ChipsInput, Field, MultiSelect, Select, TextArea, TextInput, Toggle } from '../shared/components/ui.jsx';
import { CHANGE_TYPES, EFFECTIVITY_TYPES, FffFields, FRAMEWORKS, InterchangeableField, LOCATIONS, normPart } from '../shared/components/ecoFields.jsx';

const EMPTY = {
  ecoKey: null,
  title: '',
  currentPart: '',
  proposedPart: '',
  additionalParts: [],
  description: '',
  productLine: '',
  changeType: 'design',
  fff: { form: false, fit: false, function: false },
  interchangeable: null,
  safetyCritical: false,
  regulated: false,
  regulatoryFrameworks: [],
  effectivity: { type: 'immediate', value: null },
  inventory: [],
  reason: '',
  source: 'profile',
};

const PART_RE = /\b[A-Z]{1,5}-?[A-Z]?\d{2,6}[A-Z]?(?:-[A-Z0-9]{1,4})?\b/g;

/** Best-effort client-side inference used by "Treat this issue as an ECO" (the backend re-infers anything missing). */
export function inferProfileFromSummary(summary = '', issueKey, existing) {
  const base = { ...EMPTY, ...(existing || {}), ecoKey: issueKey || null, title: summary, source: 'profile' };
  if (base.currentPart && base.proposedPart) return base;
  const m = summary.match(/(?:replace|swap|change)\s+(?:\w+\s+){0,3}?([A-Z0-9-]{3,})\s+(?:with|by|to|->|→)\s+([A-Z0-9-]{3,})/i) || summary.match(/([A-Z0-9-]{3,})\s*(?:->|→)\s*([A-Z0-9-]{3,})/);
  const parts = (summary.toUpperCase().match(PART_RE) || []).filter((p) => p !== (issueKey || '').toUpperCase());
  return {
    ...base,
    currentPart: base.currentPart || (m ? m[1].toUpperCase() : parts[0] || null),
    proposedPart: base.proposedPart || (m ? m[2].toUpperCase() : parts[1] || null),
    description: base.description || summary,
  };
}

function normalise(p) {
  const v = { ...EMPTY, ...(p || {}) };
  return {
    ...v,
    currentPart: v.currentPart || '',
    proposedPart: v.proposedPart || '',
    productLine: v.productLine || '',
    additionalParts: v.additionalParts || [],
    fff: { ...EMPTY.fff, ...(v.fff || {}) },
    effectivity: { ...EMPTY.effectivity, ...(v.effectivity || {}) },
    inventory: (v.inventory || []).map((r) => ({ ...r })),
    regulatoryFrameworks: v.regulatoryFrameworks || [],
  };
}

export default function ProfileTab({ profile, frameworks, saving, onSave, hasAnalysis }) {
  const initial = useMemo(() => normalise(profile), [profile]);
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(false);
  useEffect(() => setForm(initial), [initial]);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const set = (k, v) => {
    setSaved(false);
    setForm((f) => ({ ...f, [k]: v }));
  };
  const effType = EFFECTIVITY_TYPES.find((t) => t.value === form.effectivity.type) || EFFECTIVITY_TYPES[0];
  const usedLocations = form.inventory.map((r) => r.location);
  const fwOptions = FRAMEWORKS.map((f) => ({ ...f, label: frameworks?.includes(f.value) ? `${f.label} ★` : f.label }));
  const errors = {
    currentPart: !form.currentPart.trim() ? 'The current part number is required to search for impacts.' : null,
  };

  const submit = async (e) => {
    e.preventDefault();
    if (errors.currentPart) return;
    const out = {
      ...form,
      currentPart: normPart(form.currentPart) || null,
      proposedPart: normPart(form.proposedPart) || null,
      productLine: form.productLine.trim() || null,
      effectivity: { type: form.effectivity.type, value: effType.needsValue ? form.effectivity.value || null : null },
      inventory: form.inventory.filter((r) => r.location && Number(r.qty) >= 0).map((r) => ({ location: r.location, qty: Number(r.qty) || 0 })),
      regulatoryFrameworks: form.regulated ? form.regulatoryFrameworks : [],
      source: 'profile',
    };
    const ok = await onSave(out);
    if (ok) setSaved(true);
  };

  return (
    <form onSubmit={submit} className="rg-stack-16" aria-label="ECO profile">
      {profile?.source === 'inferred' ? (
        <Banner tone="info" title="This profile was inferred from the issue">
          RippleGuard read the summary and description to guess the parts and change type. Check the details and save to make them authoritative.
        </Banner>
      ) : null}
      {saved && hasAnalysis ? (
        <Banner tone="success" title="Profile saved">
          Re-run the impact analysis (top of the panel) so the radar, risk and approvals reflect these changes.
        </Banner>
      ) : null}

      <Card title="Parts" icon="part" subtitle="What is changing">
        <div className="rg-form-grid">
          <Field label="Current part" required htmlFor="rg-cur" error={errors.currentPart} help="The part being replaced or modified">
            <TextInput id="rg-cur" mono value={form.currentPart} onChange={(e) => set('currentPart', e.target.value.toUpperCase())} placeholder="BC-X200" autoComplete="off" />
          </Field>
          <Field label="Proposed part" htmlFor="rg-prop" help="Leave empty for process or documentation changes">
            <TextInput id="rg-prop" mono value={form.proposedPart} onChange={(e) => set('proposedPart', e.target.value.toUpperCase())} placeholder="BC-Y350" autoComplete="off" />
          </Field>
        </div>
        <div className="rg-form-grid" style={{ marginTop: 16 }}>
          <Field label="Additional parts" help="Related parts that also change (housings, terminals…). Press Enter to add.">
            <ChipsInput values={form.additionalParts} onChange={(v) => set('additionalParts', v)} transform={normPart} placeholder="e.g. HSG-220" ariaLabel="Add additional part" mono />
          </Field>
          <Field label="Product line" htmlFor="rg-pl">
            <TextInput id="rg-pl" value={form.productLine} onChange={(e) => set('productLine', e.target.value)} placeholder="ES-300 Scooter" />
          </Field>
        </div>
      </Card>

      <Card title="Nature of the change" icon="layers" subtitle="Drives change class, risk and required approvers">
        <div className="rg-form-grid">
          <Field label="Change type" htmlFor="rg-ct">
            <Select id="rg-ct" value={form.changeType} onChange={(e) => set('changeType', e.target.value)} options={CHANGE_TYPES} />
          </Field>
          <InterchangeableField value={form.interchangeable} onChange={(v) => set('interchangeable', v)} />
        </div>
        <div style={{ marginTop: 16 }}>
          <FffFields value={form.fff} onChange={(v) => set('fff', v)} />
        </div>
        <div className="rg-col" style={{ gap: 12, marginTop: 16 }}>
          <Toggle checked={form.safetyCritical} onChange={(v) => set('safetyCritical', v)} label="Safety-critical part" description="Failure could injure people (e.g. high voltage, brakes, structural). Adds Safety approval and stricter disposition." />
          <Toggle checked={form.regulated} onChange={(v) => set('regulated', v)} label="Regulated product" description="The change falls under a certified quality system. Maps evidence to the selected clauses." />
          {form.regulated ? (
            <Field label="Regulatory frameworks" help="★ = configured for this site">
              <MultiSelect label="Regulatory frameworks" options={fwOptions} values={form.regulatoryFrameworks} onChange={(v) => set('regulatoryFrameworks', v)} />
            </Field>
          ) : null}
        </div>
      </Card>

      <Card title="Effectivity & inventory" icon="box" subtitle="When the change takes effect and what stock exists">
        <div className="rg-form-grid">
          <Field label="Effectivity" htmlFor="rg-eff">
            <Select id="rg-eff" value={form.effectivity.type} onChange={(e) => set('effectivity', { ...form.effectivity, type: e.target.value })} options={EFFECTIVITY_TYPES} />
          </Field>
          <Field label="Effectivity value" htmlFor="rg-effv" help={effType.needsValue ? undefined : 'Not needed for this effectivity type'}>
            <TextInput
              id="rg-effv"
              mono={effType.value !== 'date'}
              type={effType.value === 'date' ? 'date' : 'text'}
              disabled={!effType.needsValue}
              value={effType.needsValue ? form.effectivity.value || '' : ''}
              placeholder={effType.placeholder}
              onChange={(e) => set('effectivity', { ...form.effectivity, value: e.target.value })}
            />
          </Field>
        </div>
        <div style={{ marginTop: 16 }}>
          <div className="rg-label" style={{ marginBottom: 6 }}>
            Inventory of the current part
          </div>
          {form.inventory.length ? (
            <div className="rg-col" style={{ gap: 8 }}>
              {form.inventory.map((row, i) => (
                <div key={i} className="rg-row" style={{ gap: 8 }}>
                  <Select
                    aria-label={`Location ${i + 1}`}
                    value={row.location}
                    style={{ flex: 2 }}
                    onChange={(e) => set('inventory', form.inventory.map((r, j) => (j === i ? { ...r, location: e.target.value } : r)))}
                    options={LOCATIONS.map((l) => ({ ...l, disabled: l.value !== row.location && usedLocations.includes(l.value) }))}
                  />
                  <TextInput
                    aria-label={`Quantity ${i + 1}`}
                    type="number"
                    min={0}
                    value={row.qty}
                    style={{ flex: 1, minWidth: 80 }}
                    onChange={(e) => set('inventory', form.inventory.map((r, j) => (j === i ? { ...r, qty: e.target.value } : r)))}
                  />
                  <Button variant="subtle" iconOnly icon="trash" label={`Remove ${row.location} row`} onClick={() => set('inventory', form.inventory.filter((_, j) => j !== i))} />
                </div>
              ))}
            </div>
          ) : (
            <p className="rg-help" style={{ marginBottom: 8 }}>No stock recorded. Add rows to get scrap / rework / use-up advice.</p>
          )}
          <Button
            size="sm"
            icon="plus"
            style={{ marginTop: 8 }}
            disabled={usedLocations.length >= LOCATIONS.length}
            onClick={() => set('inventory', [...form.inventory, { location: LOCATIONS.find((l) => !usedLocations.includes(l.value))?.value, qty: 0 }])}
          >
            Add location
          </Button>
        </div>
      </Card>

      <Card title="Reason & description" icon="doc">
        <div className="rg-col" style={{ gap: 16 }}>
          <Field label="Reason for change" htmlFor="rg-reason" help="Why is this change needed? (field returns, cost, obsolescence…)">
            <TextArea id="rg-reason" rows={3} value={form.reason || ''} onChange={(e) => set('reason', e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="rg-desc" help="Used to detect safety signals and form/fit/function hints">
            <TextArea id="rg-desc" rows={4} value={form.description || ''} onChange={(e) => set('description', e.target.value)} />
          </Field>
        </div>
      </Card>

      <div className="rg-row" style={{ position: 'sticky', bottom: 0, padding: '12px 0', background: 'var(--rg-surface)', borderTop: '1px solid var(--rg-border)', gap: 8 }}>
        <span className="rg-small rg-muted" style={{ flex: 1 }}>
          {dirty ? (
            <>
              <Icon name="edit" size={12} /> Unsaved changes
            </>
          ) : (
            'Saved as Jira issue property rippleguard-eco'
          )}
        </span>
        <Button variant="subtle" disabled={!dirty || saving} onClick={() => setForm(initial)}>
          Discard
        </Button>
        <Button type="submit" variant="primary" icon="check" loading={saving} disabled={!dirty || !!errors.currentPart}>
          Save profile
        </Button>
      </div>
    </form>
  );
}
