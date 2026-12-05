/**
 * Change classification: Class I (major) / Class II (minor) per EIA-649 configuration-management practice,
 * plus requalification triggers (FAI per AS9102, PPAP per AIAG/IATF 16949, design validation for medical devices).
 */
import { normalizeProfile } from './extract.js';
import { allDocSignals, normalizeImpacts } from './impacts.js';
import { joinList } from './util.js';

/** Human labels for change types. */
export const CHANGE_TYPE_LABELS = Object.freeze({
  design: 'Design change',
  material: 'Material change',
  supplier: 'Supplier / source change',
  process: 'Process change',
  documentation: 'Documentation-only change',
  labeling: 'Labeling change',
  software: 'Firmware / software change',
});

const FRAMEWORK_NAMES = { ISO9001: 'ISO 9001', ISO13485: 'ISO 13485', QMSR: 'FDA QMSR', AS9100: 'AS9100', IATF16949: 'IATF 16949' };

/**
 * Classify an ECO.
 * Class I when any of form/fit/function is affected, the parts are not interchangeable, the item is safety-critical,
 * or the product is regulated and function is affected. Otherwise Class II.
 * @param {object} profile EcoProfile
 * @param {object} [impacts] Impacts (used for supporting rationale only)
 * @returns {{changeClass:'I'|'II', category:string, categoryLabel:string, requalification:string[], rationale:string[]}}
 */
export function classifyChange(profile, impacts) {
  const p = normalizeProfile(profile);
  const im = normalizeImpacts(impacts);
  const rationale = [];
  const cur = p.currentPart || 'the current part';
  const nw = p.proposedPart || 'the replacement';
  let classI = false;

  if (p.fff.form) {
    classI = true;
    rationale.push('Form affected: physical envelope, shape or appearance changes → Class I per EIA-649 practice.');
  }
  if (p.fff.fit) {
    classI = true;
    rationale.push(`Fit affected: interface, footprint or mating geometry of ${nw} differs from ${cur} → Class I per EIA-649 practice.`);
  }
  if (p.fff.function) {
    classI = true;
    rationale.push('Function affected: rating, performance or material behaviour changes → Class I per EIA-649 practice.');
  }
  if (p.interchangeable === false) {
    classI = true;
    rationale.push(`${nw} is not interchangeable with ${cur} → Class I; two-way interchangeability is lost, so a new part number and controlled cut-in are required.`);
  }
  if (p.safetyCritical) {
    classI = true;
    rationale.push('Safety-critical item → Class I; a safety review and sign-off are mandatory before release.');
  }
  const regFw = p.regulatoryFrameworks.filter((f) => f !== 'ISO9001');
  if (p.regulated && p.fff.function) {
    classI = true;
    rationale.push(`Regulated product (${joinList(regFw.map((f) => FRAMEWORK_NAMES[f]) ) || 'regulated'}) with a functional change → Class I; design verification/validation and regulatory assessment required.`);
  }

  const docSignals = allDocSignals(im);
  if (docSignals.length && !p.safetyCritical) {
    rationale.push(`Affected documents carry safety signals (${joinList(docSignals)}); confirm the change is not safety-relevant.`);
  }

  if (!classI) {
    if (p.changeType === 'documentation') {
      rationale.push('Documentation-only change with no form, fit or function impact → Class II (minor) per EIA-649 practice; existing parts remain conforming.');
    } else {
      rationale.push(`No form, fit or function impact${p.interchangeable === true ? ' and interchangeability preserved' : ''} → Class II (minor) per EIA-649 practice.`);
    }
    if (p.interchangeable === null) rationale.push('Interchangeability has not been stated; confirm before approval.');
  }

  // requalification
  const requalification = [];
  const anyFff = p.fff.form || p.fff.fit || p.fff.function;
  if (anyFff || p.changeType === 'process' || p.changeType === 'supplier') {
    requalification.push('FAI');
    const why = [];
    if (anyFff) why.push('form/fit/function');
    if (p.changeType === 'process') why.push('the manufacturing process');
    if (p.changeType === 'supplier') why.push('the source of supply');
    rationale.push(`First Article Inspection (AS9102 practice) required: the change affects ${joinList(why)}.`);
  }
  if (p.regulatoryFrameworks.includes('IATF16949') && ['design', 'process', 'supplier', 'material'].includes(p.changeType)) {
    requalification.push('PPAP');
    rationale.push(`PPAP resubmission required: IATF 16949 applies and this is a ${p.changeType} change.`);
  }
  if (p.regulated && p.fff.function && (p.regulatoryFrameworks.includes('ISO13485') || p.regulatoryFrameworks.includes('QMSR'))) {
    requalification.push('Validation');
    rationale.push('Design validation required: medical-device QMS (ISO 13485 7.3.9 / QMSR) and function is affected.');
  }

  return {
    changeClass: classI ? 'I' : 'II',
    category: p.changeType,
    categoryLabel: `${classI ? 'Major' : 'Minor'} ${CHANGE_TYPE_LABELS[p.changeType].charAt(0).toLowerCase()}${CHANGE_TYPE_LABELS[p.changeType].slice(1)}`,
    requalification,
    rationale,
  };
}
