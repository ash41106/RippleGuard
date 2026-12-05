// Form building blocks shared by the ECO Profile editor (issue panel) and the What-If simulator.
import { Checkbox, Field, Segmented } from './ui.jsx';

export const CHANGE_TYPES = [
  { value: 'design', label: 'Design' },
  { value: 'material', label: 'Material' },
  { value: 'supplier', label: 'Supplier / source' },
  { value: 'process', label: 'Process' },
  { value: 'documentation', label: 'Documentation only' },
  { value: 'labeling', label: 'Labeling' },
  { value: 'software', label: 'Software / firmware' },
];

export const FRAMEWORKS = [
  { value: 'ISO9001', label: 'ISO 9001' },
  { value: 'ISO13485', label: 'ISO 13485' },
  { value: 'QMSR', label: 'FDA QMSR' },
  { value: 'AS9100', label: 'AS9100' },
  { value: 'IATF16949', label: 'IATF 16949' },
];
export const frameworkLabel = (v) => FRAMEWORKS.find((f) => f.value === v)?.label || v;

export const EFFECTIVITY_TYPES = [
  { value: 'immediate', label: 'Immediate', placeholder: 'Applies on approval', needsValue: false },
  { value: 'date', label: 'Date', placeholder: 'e.g. 2027-01-15', needsValue: true },
  { value: 'serial', label: 'Serial number', placeholder: 'e.g. ES300-25W51-0001', needsValue: true },
  { value: 'lot', label: 'Lot / batch', placeholder: 'e.g. LOT-2651', needsValue: true },
  { value: 'use-up', label: 'Use up existing stock', placeholder: 'Switch when stock is consumed', needsValue: false },
];

export const LOCATIONS = [
  { value: 'stores', label: 'Stores' },
  { value: 'wip', label: 'Work in progress' },
  { value: 'finished-goods', label: 'Finished goods' },
  { value: 'supplier', label: 'At supplier / on order' },
  { value: 'field', label: 'In the field' },
];

export const FFF_HELP = {
  form: 'Shape, size, weight, colour or other physical characteristics change.',
  fit: 'The part interfaces differently: mounting, mating height, footprint, pin-out or connections.',
  function: 'Performance changes: rating, current, voltage, material properties or behaviour.',
};

export function FffFields({ value = {}, onChange, disabled }) {
  const set = (k, v) => onChange({ form: !!value.form, fit: !!value.fit, function: !!value.function, [k]: v });
  return (
    <fieldset style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
      <legend className="rg-label" style={{ marginBottom: 6 }}>
        Form / Fit / Function impact
      </legend>
      <div className="rg-col" style={{ gap: 6 }}>
        <Checkbox label="Form" help={FFF_HELP.form} checked={value.form} onChange={(v) => set('form', v)} disabled={disabled} />
        <Checkbox label="Fit" help={FFF_HELP.fit} checked={value.fit} onChange={(v) => set('fit', v)} disabled={disabled} />
        <Checkbox label="Function" help={FFF_HELP.function} checked={value.function} onChange={(v) => set('function', v)} disabled={disabled} />
      </div>
      <p className="rg-help" style={{ marginTop: 6 }}>Any form, fit or function change makes this a Class I (major) change.</p>
    </fieldset>
  );
}

export function InterchangeableField({ value, onChange, disabled }) {
  return (
    <Field label="Interchangeable with the current part?" help="Can old and new parts be mixed freely in the same build and in service?">
      <Segmented
        label="Interchangeable"
        value={value === undefined ? null : value}
        onChange={onChange}
        disabled={disabled}
        options={[
          { value: true, label: 'Yes' },
          { value: false, label: 'No' },
          { value: null, label: 'Unknown' },
        ]}
      />
    </Field>
  );
}

/** Uppercase + trim part numbers typed by users. */
export const normPart = (s) => (s || '').trim().toUpperCase();
