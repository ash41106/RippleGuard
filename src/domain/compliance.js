/**
 * Clause mapping: which QMS obligations an ECO touches and whether RippleGuard has recorded evidence for them.
 */
import { KNOWN_FRAMEWORKS, normaliseFramework } from './config.js';
import { normalizeProfile } from './extract.js';
import { arr, obj } from './util.js';

/** Shown wherever clause mappings are displayed. */
export const COMPLIANCE_DISCLAIMER =
  'RippleGuard maps this change to commonly cited quality-management clauses as decision support only. ' +
  'It is not legal or regulatory advice and does not certify compliance. Verify each clause against the current ' +
  'text of the standard or regulation, your own QMS procedures, and your registrar, notified body or regulator.';

/** Display names for frameworks. */
export const FRAMEWORK_LABELS = Object.freeze({
  ISO9001: 'ISO 9001:2015',
  ISO13485: 'ISO 13485:2016',
  QMSR: 'FDA QMSR (21 CFR 820)',
  AS9100: 'AS9100D',
  IATF16949: 'IATF 16949:2016',
});

const EV = {
  analyzed: 'Impact analysis recorded in the tamper-evident ledger',
  approvalsCreated: 'Department approval sub-tasks created',
  approvalsComplete: 'All required department approvals complete',
  redlinesPosted: 'Draft redlines posted on affected controlled documents',
  documentsReleased: 'Revised documents released in document control (confirm by hand)',
  reportPublished: 'Audit report published to Confluence',
  faiComplete: 'First Article Inspection report recorded',
  ppapApproved: 'PPAP submission approved by customer',
  validationComplete: 'Design validation recorded',
};

function clauseRows(fw, p, c) {
  const requal = arr(c.requalification);
  const designish = !['process', 'supplier'].includes(p.changeType);
  const purchasing = p.changeType === 'supplier' || !!p.proposedPart;
  const rows = [];
  const add = (clause, title, obligation, needs, applies = true) => {
    if (applies) rows.push({ framework: fw, clause, title, obligation, needs });
  };
  switch (fw) {
    case 'ISO9001':
      add('6.3', 'Planning of changes', 'Plan the change deliberately: consider its purpose and consequences, keep the QMS intact, and assign resources and responsibilities.', ['analyzed']);
      add('8.3.6', 'Design and development changes', 'Identify, review and control design changes, check their effect on parts and delivered products, and record who authorised them.', ['analyzed', 'approvalsComplete'], designish);
      add('8.5.6', 'Control of changes', 'Review and control production changes and keep records of the review, the people who authorised the change and any resulting actions.', ['approvalsComplete', 'reportPublished']);
      add('7.5.3', 'Control of documented information', 'Update the affected documents under version control so that only current revisions are available at the point of use.', ['redlinesPosted', 'documentsReleased']);
      break;
    case 'ISO13485':
      add('4.2.4', 'Control of documents', 'Changes to documents are reviewed and approved by the original approving function (or a designated one) and revisions are identified.', ['redlinesPosted', 'approvalsComplete', 'documentsReleased']);
      add('4.2.5', 'Control of records', 'Keep the change records legible, retrievable and protected from unauthorised alteration for the required retention period.', ['analyzed', 'reportPublished']);
      add('7.3.9', 'Control of design and development changes', 'Judge the significance of the change for function, performance, safety and regulatory requirements; verify/validate as needed and approve before implementation; review the effect on parts, product in process and delivered product, and on risk management.', ['analyzed', 'approvalsComplete', ...(requal.includes('Validation') ? ['validationComplete'] : [])], designish);
      add('7.4.1', 'Purchasing process', 'Changes to purchased product or its supplier must be evaluated and agreed with the supplier before they affect the product.', ['approvalsComplete'], purchasing);
      add('8.3', 'Control of nonconforming product', 'Disposition of affected stock (scrap, rework, use-as-is concession) must be justified, approved and recorded.', ['approvalsComplete', 'reportPublished']);
      break;
    case 'QMSR':
      add('820.10', 'QMS requirements (ISO 13485:2016 incorporated by reference)', 'Since 2 February 2026 the QMSR requires an ISO 13485-conforming QMS, including design change control (ISO 13485 7.3.9) for this change.', ['analyzed', 'approvalsComplete']);
      add('820.35', 'Control of records', 'Keep the change records so they are available for FDA inspection, together with the device records they affect.', ['analyzed', 'reportPublished']);
      add('820.45', 'Device labeling and packaging controls', 'Inspect and approve changed labeling before release and record the approval.', ['approvalsComplete'], p.changeType === 'labeling');
      break;
    case 'AS9100':
      add('8.5.6', 'Control of changes', 'Control production changes, including who is authorised to approve them, and meet any customer or authority approval requirements.', ['approvalsComplete', 'reportPublished']);
      add('AS9102', 'First Article Inspection', 'Perform a full or partial FAI on the characteristics affected by the design, process, tooling or source change.', ['faiComplete'], requal.includes('FAI'));
      break;
    case 'IATF16949':
      add('8.5.6.1', 'Control of changes (supplemental)', 'Follow a documented change process: verify and validate the change, notify the customer and obtain approval before implementation, and record the date the change took effect.', ['analyzed', 'approvalsComplete']);
      add('8.3.4.4', 'Product approval process (PPAP)', 'Resubmit PPAP and get customer approval before shipping product made with the changed design, process or source.', ['ppapApproved'], requal.includes('PPAP'));
      break;
    default:
      break;
  }
  return rows;
}

/**
 * Map an ECO to clauses of the applicable frameworks (profile.regulatoryFrameworks plus evidence.frameworks).
 * @param {object} profile EcoProfile
 * @param {object} classification result of classifyChange
 * @param {{analyzed?:boolean, approvalsCreated?:boolean, approvalsComplete?:boolean, redlinesPosted?:boolean, reportPublished?:boolean, faiComplete?:boolean, ppapApproved?:boolean, validationComplete?:boolean, frameworks?:string[]}} [evidence]
 * @returns {Array<{framework:string, frameworkLabel:string, clause:string, title:string, obligation:string, evidence:string[], missing:string[], status:'met'|'pending'}>}
 */
export function mapCompliance(profile, classification, evidence) {
  const p = normalizeProfile(profile);
  const c = obj(classification);
  const ev = obj(evidence);
  const set = new Set([...p.regulatoryFrameworks, ...arr(ev.frameworks).map(normaliseFramework).filter(Boolean)]);
  if (set.size === 0) set.add('ISO9001');
  const frameworks = KNOWN_FRAMEWORKS.filter((f) => set.has(f));
  const out = [];
  for (const fw of frameworks) {
    for (const row of clauseRows(fw, p, c)) {
      const have = row.needs.filter((n) => ev[n] === true);
      const missing = row.needs.filter((n) => ev[n] !== true);
      out.push({
        framework: fw,
        frameworkLabel: FRAMEWORK_LABELS[fw],
        clause: row.clause,
        title: row.title,
        obligation: row.obligation,
        evidence: have.map((n) => EV[n]),
        missing: missing.map((n) => EV[n]),
        status: missing.length === 0 ? 'met' : 'pending',
      });
    }
  }
  return out;
}
