/**
 * Sample data: a realistic EV scooter battery-pack ECO scenario created in the user's own
 * Jira project / Confluence space (as the user), and a reset that removes exactly what was created.
 *
 * Scenario: ES-300 scooter battery pack, connector BC-X200 → BC-Y350, supplier "Voltix Interconnect Ltd." (fictional).
 */
import { adf } from '../domain/index.js';
import { AppError, ErrorCodes, log, logError } from './http.js';
import * as jira from './jira.js';
import * as confluence from './confluence.js';
import * as jsm from './jsm.js';
import { PROFILE_PROPERTY } from './ecoProfile.js';
import { listApprovals } from './approvalsService.js';
import { getConfig, getSampleManifest, setSampleManifest, deleteSampleManifest, deleteEcoData, getReports } from './storage.js';
import { normalizeIssueKey } from './util.js';

const PARENT_TITLE = 'RippleGuard Sample — ES-300 Battery Pack Line';

/* --------------------------------------------------------- page content */

const warningPanel = (title, html) =>
  `<ac:structured-macro ac:name="warning" ac:schema-version="1"><ac:parameter ac:name="title">${title}</ac:parameter><ac:rich-text-body>${html}</ac:rich-text-body></ac:structured-macro>`;
const infoPanel = (html) => `<ac:structured-macro ac:name="info" ac:schema-version="1"><ac:rich-text-body>${html}</ac:rich-text-body></ac:structured-macro>`;
const row = (cells, header = false) => `<tr>${cells.map((c) => (header ? `<th><p>${c}</p></th>` : `<td><p>${c}</p></td>`)).join('')}</tr>`;
const tbl = (head, rows) => `<table data-layout="default"><tbody>${row(head, true)}${rows.map((r) => row(r)).join('')}</tbody></table>`;

function parentPage() {
  return [
    '<h2>About this sample</h2>',
    '<p>This page tree was created by <strong>RippleGuard</strong> sample data. It models the controlled documents of the ES-300 electric scooter battery pack line: an SOP, a test work instruction, the BOM and a connector specification.</p>',
    infoPanel('<p>Use <em>RippleGuard → Sample data → Reset</em> to remove every page and work item created by the sample.</p>'),
    '<h2>Documents</h2><ac:structured-macro ac:name="children" ac:schema-version="2"><ac:parameter ac:name="all">true</ac:parameter></ac:structured-macro>'
  ].join('');
}

function sopPage() {
  return [
    '<h2>1. Purpose</h2><p>Defines the final assembly of the ES-300 48 V / 14 Ah battery pack, from cell-module installation to closing the enclosure.</p>',
    '<h2>2. Scope</h2><p>Applies to Line 2 (battery pack final assembly) at all shifts. Applies to pack revision C and later.</p>',
    warningPanel(
      'Safety — high voltage and ESD',
      '<p>The assembled pack carries up to 54.6 V DC and can deliver more than 200 A on a short circuit. Wear insulated gloves (Class 0), safety glasses and an ESD wrist strap at all times. Use only insulated tools. Lithium-ion cells: in case of smoke or venting, evacuate and follow the thermal runaway response plan ERP-007. Lockout the test bench before connecting the pack.</p>'
    ),
    '<h2>3. Materials</h2>',
    tbl(['Item', 'Part number', 'Qty'], [['Battery connector, 2-pin', 'BC-X200', '2'], ['BMS board', 'BMS-410', '1'], ['Busbar, nickel-plated copper', 'BB-221', '4'], ['M3 screw, Torx T10', 'SCR-M3-08', '6']]),
    '<h2>4. Procedure</h2>',
    tbl(
      ['Step', 'Instruction', 'Spec / CTQ'],
      [
        ['4.1', 'Install the cell module into the lower housing and fit the foam spacers.', 'No visible cell damage'],
        ['4.2', 'Mount the BMS-410 board on the stand-offs and fasten with SCR-M3-08 screws.', 'Torque 0.45 N·m ± 0.05'],
        ['4.3', 'Crimp the 10 AWG discharge leads into the BC-X200 battery connector housing using crimp tool CT-12.', 'Crimp height 2.10 ± 0.05 mm'],
        ['4.4', 'Perform a pull test on each BC-X200 crimp.', 'Pull test ≥ 50 N, no movement (CTQ)'],
        ['4.5', 'Seat the BC-X200 connector in the enclosure cut-out and secure with the retaining clip.', 'Audible click; cut-out 12.0 × 8.0 mm'],
        ['4.6', 'Close the enclosure and torque the lid screws in a cross pattern.', 'Torque 0.45 N·m'],
        ['4.7', 'Transfer the pack to the end-of-line test station (WI-TST-022).', 'Traveller signed']
      ]
    ),
    '<h2>5. Records</h2><p>Record crimp height and pull-test results on the pack traveller. Retain for 10 years.</p>',
    '<h2>6. Revision history</h2>',
    tbl(['Rev', 'Date', 'Change', 'Author'], [['A', '2025-03-04', 'Initial release', 'M. Okafor'], ['B', '2025-09-18', 'Added pull test for BC-X200 crimps (CAPA-112)', 'M. Okafor'], ['C', '2026-04-02', 'Torque updated to 0.45 N·m', 'L. Brandt']])
  ].join('');
}

function testPage() {
  return [
    '<h2>1. Purpose</h2><p>End-of-line (EOL) electrical test of every ES-300 high-voltage battery pack before packing.</p>',
    warningPanel('High voltage test', '<p>Insulation resistance testing applies 500 V DC. Only trained operators. Interlock must be closed before starting the test. PPE: insulated gloves and face shield.</p>'),
    '<h2>2. Equipment</h2><ul><li>Insulation tester IR-500 (calibrated)</li><li>Mating test fixture FX-31 with BC-X200 counterpart</li><li>Battery cycler BC-8 channel</li></ul>',
    '<h2>3. Test sequence</h2>',
    tbl(
      ['Step', 'Test', 'Limit'],
      [
        ['3.1', 'Visual check of BC-X200 connector, latch and seal', 'No damage'],
        ['3.2', 'Mate BC-X200 with fixture FX-31 (max 25 mating cycles per fixture contact)', 'Contact resistance ≤ 1.5 mΩ'],
        ['3.3', 'Insulation resistance HV+ / HV- to enclosure at 500 V DC', '≥ 100 MΩ'],
        ['3.4', 'Discharge pulse 35 A for 10 s; measure BC-X200 temperature rise', 'ΔT ≤ 30 K'],
        ['3.5', 'BMS-410 communication and cell balance check', 'Δ cell ≤ 20 mV']
      ]
    ),
    '<h2>4. Disposition of failures</h2><p>Quarantine failed packs in the red cage and raise an NCR.</p>'
  ].join('');
}

function bomPage() {
  return [
    infoPanel('<p>Released BOM for the ES-300 battery pack, revision C. Changes require an ECO.</p>'),
    tbl(
      ['Item', 'Part number', 'Description', 'Qty', 'Supplier'],
      [
        ['10', 'CM-21700-13S4P', 'Cell module 13S4P, 21700 Li-ion', '1', 'Kestrel Cells GmbH'],
        ['20', 'BMS-410', 'Battery management board, 13S', '1', 'In-house'],
        ['30', 'BC-X200', 'Battery connector, 2-pin, 40 A, tin plated', '2', 'Voltix Interconnect Ltd.'],
        ['40', 'BB-221', 'Busbar, nickel-plated copper', '4', 'Arden Metals'],
        ['50', 'HSG-300-L', 'Lower housing, PC/ABS', '1', 'Moldwerk'],
        ['60', 'HSG-300-U', 'Upper housing, PC/ABS', '1', 'Moldwerk'],
        ['70', 'SCR-M3-08', 'Screw M3 × 8, Torx T10', '6', 'Fastenal'],
        ['80', 'FUSE-60A', 'Main fuse 60 A', '1', 'Littel Components']
      ]
    ),
    '<h2>Change history</h2><p>Rev C: BMS-410 replaced BMS-400 (ECO-2026-014).</p>'
  ].join('');
}

function specPage() {
  return [
    '<h2>1. Scope</h2><p>Electrical and mechanical requirements for the main discharge connector of the ES-300 battery pack.</p>',
    '<h2>2. Current part</h2>',
    tbl(
      ['Parameter', 'BC-X200 requirement'],
      [
        ['Current rating (continuous)', '40 A'],
        ['Peak current (10 s)', '45 A'],
        ['Contact plating', 'Tin, 3 µm'],
        ['Mating cycles', '≥ 500'],
        ['Panel cut-out', '12.0 × 8.0 mm'],
        ['Wire size', '10 AWG']
      ]
    ),
    '<h2>3. Pinout</h2>',
    tbl(['Pin', 'Signal', 'Colour'], [['1', 'HV+ (pack positive)', 'Red'], ['2', 'HV- (pack negative)', 'Black']]),
    '<h2>4. Qualification</h2><p>Temperature rise ≤ 30 K at rated current; IEC 62133 pack-level testing applies. Critical-to-quality characteristics: crimp pull force and contact resistance.</p>'
  ].join('');
}

/* --------------------------------------------------------- issue content */

function ecoDescription() {
  return adf.doc(
    adf.h(3, 'Change'),
    adf.p(adf.strong('Current part: '), 'BC-X200 — 2-pin battery connector, 40 A, tin plated (Voltix Interconnect Ltd.)'),
    adf.p(adf.strong('Proposed part: '), 'BC-Y350 — 2-pin battery connector, 60 A, gold flash plating'),
    adf.p(adf.strong('Product line: '), 'ES-300 Scooter battery pack, revision C'),
    adf.h(3, 'Reason'),
    adf.p('Field returns due to connector overheating at 35 A peak discharge (12 returns in Q3, two with melted housings). Root cause analysis RCA-88 shows contact resistance rising after vibration on the tin-plated BC-X200.'),
    adf.h(3, 'Form / fit / function'),
    adf.bullets([
      'Form: same 2-pin layout and colour coding.',
      'Fit: footprint +1.2 mm; enclosure cut-out changes from 12.0 × 8.0 mm to 13.2 × 8.0 mm.',
      'Function: current rating 40 A → 60 A; temperature rise must be re-verified at the EOL test.'
    ]),
    adf.h(3, 'Effectivity'),
    adf.p('Use up existing BC-X200 stock in packs for the domestic market only after Quality review; new builds switch at the next lot.'),
    adf.panel('warning', adf.p('Safety-critical: high-voltage lithium-ion pack. Crimp pull test and insulation resistance test are CTQ.'))
  );
}

function conflictDescription() {
  return adf.doc(
    adf.p(adf.strong('Current part: '), 'BC-X200 (tin plated contacts)'),
    adf.p(adf.strong('Proposed change: '), 'Change BC-X200 contact plating from tin to gold flash to reduce fretting corrosion.'),
    adf.p('Requested by the supplier Voltix Interconnect Ltd. as a cost-neutral improvement.')
  );
}

function supplierDescription(due) {
  return [
    'Purchase order PO-44817 for 5,000 pcs BC-X200 battery connector (2-pin, 40 A).',
    'Supplier: Voltix Interconnect Ltd.',
    `Quantity: 5,000 pcs. Unit price: 0.86 USD. Requested delivery: ${due}.`,
    'Ship to: Plant 1 receiving, Line 2 kanban.'
  ].join('\n');
}

const ECO_PROFILE = {
  title: 'Replace battery connector BC-X200 with BC-Y350 on ES-300 pack',
  currentPart: 'BC-X200',
  proposedPart: 'BC-Y350',
  additionalParts: [],
  description:
    'Replace the 2-pin battery connector BC-X200 (40 A, tin) with BC-Y350 (60 A, gold flash) after field returns due to overheating at 35 A peak. Footprint +1.2 mm; enclosure cut-out changes.',
  productLine: 'ES-300 Scooter',
  changeType: 'design',
  fff: { form: false, fit: true, function: true },
  interchangeable: false,
  safetyCritical: true,
  regulated: false,
  regulatoryFrameworks: ['ISO9001'],
  effectivity: { type: 'use-up', value: 'BC-X200 stock for domestic packs after Quality review' },
  inventory: [
    { location: 'stores', qty: 1200 },
    { location: 'wip', qty: 300 },
    { location: 'supplier', qty: 5000 },
    { location: 'field', qty: 850 }
  ],
  reason: 'Field returns due to connector overheating at 35 A peak (RCA-88).',
  source: 'profile'
};

/* ----------------------------------------------------------------- seed */

/**
 * @param {{ projectKey: string, spaceId?: string, serviceDeskId?: string }} input
 * @returns {Promise<{ created: { pages, tickets, ecos }, ecoKey, ecoUrl, warnings }>}
 */
export async function seedSample(input, accountId) {
  if (!(await jira.isJiraAdmin())) throw new AppError(ErrorCodes.FORBIDDEN, 'Only Jira administrators can create sample data.');
  const projectKey = String(input?.projectKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey)) throw new AppError(ErrorCodes.VALIDATION, 'Choose a Jira project for the sample data.');
  const existing = await getSampleManifest();
  if (existing && (existing.issues?.length || existing.pages?.length)) {
    throw new AppError(ErrorCodes.VALIDATION, `Sample data already exists (${existing.ecoKey || 'see manifest'}). Reset it first.`);
  }
  const config = await getConfig();
  const siteUrl = await jira.getSiteUrl('user');
  await jira.getProject('user', projectKey).catch((err) => {
    throw err.status === 404 ? new AppError(ErrorCodes.NOT_FOUND, `Project ${projectKey} was not found or you cannot view it.`) : err;
  });
  const types = await jira.getCreatableIssueTypes('user', projectKey);
  const stdType = jira.pickStandardType(types);
  if (!stdType) throw new AppError(ErrorCodes.VALIDATION, `You cannot create work items in ${projectKey}.`);

  const manifest = { projectKey, spaceId: input?.spaceId || null, serviceDeskId: input?.serviceDeskId || null, accountId, seededBy: accountId || null, createdAt: new Date().toISOString(), pages: [], issues: [], ecoKey: null, conflictKey: null, supplierKey: null };
  const warnings = [];
  const created = { pages: [], tickets: [], ecos: [] };

  try {
    /* ---- Confluence pages ---- */
    if (input?.spaceId) {
      try {
        await confluence.getSpace('user', input.spaceId);
        const parent = await confluence.createPageUnique('user', { spaceId: input.spaceId, title: PARENT_TITLE, storage: parentPage() });
        manifest.pages.push({ id: parent.id, title: parent.title, role: 'parent' });
        created.pages.push(parent);
        const children = [
          ['SOP-ASM-014 Battery Pack Final Assembly', sopPage(), 'sop'],
          ['WI-TST-022 HV Battery End-of-Line Test', testPage(), 'test'],
          ['BOM — ES-300 Battery Pack Rev C', bomPage(), 'bom'],
          ['SPEC-ELC-031 Connector Specification', specPage(), 'spec']
        ];
        for (const [title, storage, role] of children) {
          try {
            const p = await confluence.createPageUnique('user', { spaceId: input.spaceId, title, parentId: parent.id, storage });
            manifest.pages.push({ id: p.id, title: p.title, role, url: p.url });
            created.pages.push(p);
          } catch (err) {
            logError('seed.page', err, { title });
            warnings.push(`Page "${title}" could not be created: ${err.message}`);
          }
        }
      } catch (err) {
        logError('seed.pages', err);
        warnings.push(confluence.isUnavailable(err) ? 'Confluence is not available or the space is not accessible; pages were skipped.' : `Confluence pages could not be created: ${err.message}`);
      }
    } else {
      warnings.push('No Confluence space selected; documents were not created.');
    }

    /* ---- supplier ticket ---- */
    const due = new Date(Date.now() + 21 * 86400_000).toISOString().slice(0, 10);
    const supplierSummary = 'PO-44817: 5,000 pcs BC-X200 battery connector — Voltix Interconnect Ltd.';
    let supplier = null;
    if (input?.serviceDeskId) {
      try {
        const rts = await jsm.listRequestTypes('user', input.serviceDeskId);
        const rt = jsm.pickSupplierRequestType(rts);
        if (!rt) throw new Error('The service desk has no request types');
        const req = await jsm.createRequest('user', { serviceDeskId: input.serviceDeskId, requestTypeId: rt.id, summary: supplierSummary, description: supplierDescription(due) });
        supplier = { key: req.issueKey, id: req.issueId, url: jira.issueUrl(siteUrl, req.issueKey), kind: 'jsm-request', summary: supplierSummary };
        try {
          await jira.updateIssue('user', req.issueKey, { labels: ['supplier-order'], duedate: due });
        } catch (err) {
          try {
            await jira.updateIssue('user', req.issueKey, { labels: ['supplier-order'] });
          } catch {
            /* optional enrichment */
          }
        }
      } catch (err) {
        logError('seed.jsm', err);
        warnings.push(`JSM request could not be created (${err.message}); created a Jira work item instead.`);
      }
    }
    if (!supplier) {
      const res = await jira.createIssueResilient('user', {
        project: { key: projectKey },
        issuetype: { id: String(stdType.id) },
        summary: supplierSummary,
        labels: ['supplier-order', 'purchasing'],
        duedate: due,
        description: adf.doc(...supplierDescription(due).split('\n').map((l) => adf.p(l)))
      });
      supplier = { key: res.key, id: String(res.id), url: jira.issueUrl(siteUrl, res.key), kind: 'supplier-order', summary: supplierSummary };
    }
    manifest.issues.push({ key: supplier.key, id: supplier.id, role: 'supplier' });
    manifest.supplierKey = supplier.key;
    created.tickets.push(supplier);

    /* ---- conflicting ECO ---- */
    const ecoLabel = config.ecoDetection?.labels?.[0] || 'eco';
    const conflict = await jira.createIssueResilient('user', {
      project: { key: projectKey },
      issuetype: { id: String(stdType.id) },
      summary: 'ECO: Change BC-X200 plating from tin to gold flash',
      labels: [ecoLabel],
      description: conflictDescription()
    });
    manifest.issues.push({ key: conflict.key, id: String(conflict.id), role: 'conflict' });
    manifest.conflictKey = conflict.key;
    created.ecos.push({ key: conflict.key, id: String(conflict.id), url: jira.issueUrl(siteUrl, conflict.key), summary: 'ECO: Change BC-X200 plating from tin to gold flash' });

    /* ---- main ECO ---- */
    const ecoSummary = 'ECO: Replace battery connector BC-X200 with BC-Y350 on ES-300 pack';
    const eco = await jira.createIssueResilient('user', {
      project: { key: projectKey },
      issuetype: { id: String(stdType.id) },
      summary: ecoSummary,
      labels: [ecoLabel],
      description: ecoDescription()
    });
    manifest.issues.push({ key: eco.key, id: String(eco.id), role: 'eco' });
    manifest.ecoKey = eco.key;
    const ecoUrl = jira.issueUrl(siteUrl, eco.key);
    created.ecos.push({ key: eco.key, id: String(eco.id), url: ecoUrl, summary: ecoSummary });
    try {
      await jira.setIssueProperty('user', eco.key, PROFILE_PROPERTY, { ...ECO_PROFILE, ecoKey: eco.key });
    } catch (err) {
      logError('seed.profile', err);
      warnings.push(`The ECO profile could not be stored (${err.message}); it will be inferred from the description.`);
    }
    // Engineers usually reference the affected BOM from the ECO: a remote link (found even before search indexing).
    const bom = manifest.pages.find((p) => p.role === 'bom');
    if (bom?.url) {
      try {
        await jira.createRemoteLink('user', eco.key, { globalId: `confluence-pageId=${bom.id}`, url: bom.url, title: bom.title, summary: 'Affected BOM' });
      } catch (err) {
        logError('seed.remoteLink', err);
      }
    }
    log('seed.done', { ecoKey: eco.key, pages: manifest.pages.length, issues: manifest.issues.length });
    return { created, ecoKey: eco.key, ecoUrl, warnings };
  } catch (err) {
    logError('seed.failed', err);
    warnings.push(`Sample creation stopped: ${err.message}`);
    throw new AppError(err.code && ErrorCodes[err.code] ? err.code : ErrorCodes.INTERNAL, `Sample creation stopped part-way: ${err.message}. Use Reset to remove what was created.`, { created, warnings });
  } finally {
    if (manifest.pages.length || manifest.issues.length) await setSampleManifest(manifest);
  }
}

/* ---------------------------------------------------------------- reset */

export async function resetSample(accountId) {
  const manifest = await getSampleManifest();
  if (!manifest) return { deleted: { pages: 0, issues: 0 }, kept: { pages: 0, issues: 0 }, warnings: ['No sample data to reset.'] };
  const isAdmin = await jira.isJiraAdmin();
  if (!isAdmin && !(accountId && manifest.seededBy === accountId)) {
    throw new AppError(ErrorCodes.FORBIDDEN, 'Only Jira administrators or the person who created the sample data can remove it.');
  }
  const config = await getConfig();
  const warnings = [];
  const gone = (err) => err?.status === 404;
  const deleted = { pages: 0, issues: 0 };
  const keptIssues = [];
  const keptPages = [];

  const issueKeys = (manifest.issues || []).map((i) => normalizeIssueKey(i.key)).filter(Boolean);
  // Linked fallback approval tasks are not sub-tasks: delete them explicitly.
  for (const key of issueKeys) {
    try {
      const approvals = await listApprovals('user', key, config);
      for (const a of approvals.filter((x) => x.linked)) {
        try {
          await jira.deleteIssue('user', a.key);
          deleted.issues++;
        } catch (err) {
          warnings.push(`Could not delete ${a.key}: ${err.message}`);
        }
      }
    } catch (err) {
      if (err.status !== 404 && err.status !== 400) logError('reset.approvals', err, { key });
    }
  }
  const reportPages = [];
  for (const key of issueKeys) for (const r of await getReports(key)) reportPages.push({ id: r.pageId, title: r.title });

  const deletedKeys = [];
  for (const key of issueKeys.slice().reverse()) {
    try {
      await jira.deleteIssue('user', key);
      deleted.issues++;
      deletedKeys.push(key);
    } catch (err) {
      if (gone(err)) deletedKeys.push(key);
      else {
        keptIssues.push(key);
        warnings.push(`Could not delete ${key}: ${err.message}`);
      }
    }
  }
  for (const p of [...reportPages, ...(manifest.pages || []).slice().reverse()]) {
    try {
      await confluence.deletePage('user', p.id);
      deleted.pages++;
    } catch (err) {
      if (gone(err)) continue;
      keptPages.push(String(p.id));
      warnings.push(`Could not delete page "${p.title}": ${err.message}`);
    }
  }
  // RippleGuard data (ledger, analysis, holds) is removed only for issues that are really gone.
  for (const key of deletedKeys) {
    try {
      await deleteEcoData(key);
    } catch (err) {
      logError('reset.kvs', err, { key });
    }
  }
  if (keptIssues.length || keptPages.length) {
    await setSampleManifest({
      ...manifest,
      issues: (manifest.issues || []).filter((i) => keptIssues.includes(normalizeIssueKey(i.key))),
      pages: (manifest.pages || []).filter((p) => keptPages.includes(String(p.id)))
    });
  } else await deleteSampleManifest();
  log('reset.done', { deleted, keptIssues: keptIssues.length, keptPages: keptPages.length });
  return { deleted, kept: { pages: keptPages.length, issues: keptIssues.length }, warnings };
}

export async function getSampleStatus(accountId) {
  const [manifest, isAdmin] = await Promise.all([getSampleManifest(), jira.isJiraAdmin()]);
  return { seeded: !!manifest, manifest: manifest || null, isAdmin, canManage: isAdmin || (!!accountId && manifest?.seededBy === accountId) };
}
