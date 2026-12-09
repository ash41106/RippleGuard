/**
 * Confluence storage-format (XHTML) audit report for an analysed ECO.
 * All user-provided text is escaped; only XML entities are used.
 */
import { COMPLIANCE_DISCLAIMER } from './compliance.js';
import { STOCK_LOCATION_LABELS } from './disposition.js';
import { normalizeProfile } from './extract.js';
import { normalizeImpacts, ticketQty } from './impacts.js';
import { verifyLedger } from './ledger.js';
import { arr, escapeXml as x, obj, str, truncate } from './util.js';

const BAND_COLOUR = { low: 'Green', medium: 'Yellow', high: 'Red', critical: 'Red' };
const KIND_LABEL = { sop: 'SOP', 'work-instruction': 'Work instruction', bom: 'BOM', 'test-procedure': 'Test procedure', spec: 'Specification', drawing: 'Drawing', other: 'Other' };
const TYPE_LABEL = { design: 'Design', material: 'Material', supplier: 'Supplier / source', process: 'Process', documentation: 'Documentation only', labeling: 'Labeling', software: 'Firmware / software' };

/** Status lozenge macro. colour: Grey | Red | Yellow | Green | Blue */
function status(colour, title) {
  const c = ['Grey', 'Red', 'Yellow', 'Green', 'Blue'].includes(colour) ? colour : 'Grey';
  return `<ac:structured-macro ac:name="status" ac:schema-version="1"><ac:parameter ac:name="colour">${c}</ac:parameter><ac:parameter ac:name="title">${x(truncate(str(title).toUpperCase(), 40))}</ac:parameter></ac:structured-macro>`;
}

/** info | note | warning | tip panel macro with rich-text body. */
function panel(kind, title, bodyHtml) {
  const k = ['info', 'note', 'warning', 'tip'].includes(kind) ? kind : 'info';
  const t = title ? `<ac:parameter ac:name="title">${x(title)}</ac:parameter>` : '';
  return `<ac:structured-macro ac:name="${k}" ac:schema-version="1">${t}<ac:rich-text-body>${bodyHtml}</ac:rich-text-body></ac:structured-macro>`;
}

/** Table with header row; cells are pre-rendered HTML. */
function table(headers, rows) {
  const head = `<tr>${headers.map((h) => `<th>${x(h)}</th>`).join('')}</tr>`;
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${c === '' || c === null || c === undefined ? '–' : c}</td>`).join('')}</tr>`).join('');
  return `<table><tbody>${head}${body}</tbody></table>`;
}

/** Truncate at a word boundary, so quoted evidence doesn't end mid-word. */
function clip(text, max) {
  const t = str(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function absUrl(url, siteUrl) {
  const u = str(url).trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  const base = str(siteUrl).trim().replace(/\/+$/, '');
  if (!base) return '';
  return u.startsWith('/') ? `${base}${u}` : `${base}/${u}`;
}

function link(url, text, siteUrl) {
  const u = absUrl(url, siteUrl);
  return u ? `<a href="${x(u)}">${x(text)}</a>` : x(text);
}

const yesNo = (b) => (b === true ? status('Red', 'Yes') : b === false ? status('Green', 'No') : status('Grey', 'Unknown'));
const shortHash = (h) => `<code>${x(str(h).slice(0, 12))}</code>`;
const p = (html) => `<p>${html}</p>`;
const h2 = (t) => `<h2>${x(t)}</h2>`;

/**
 * Build the Confluence audit report.
 * @param {{analysis:object, ledger?:object[], verification?:object, approvals?:object[], siteUrl?:string}} input
 * @returns {{title:string, storageBody:string}}
 */
export function buildAuditReport(input) {
  const i = obj(input);
  const a = obj(i.analysis);
  const siteUrl = str(i.siteUrl);
  const prof = normalizeProfile(a.profile);
  const im = normalizeImpacts(a.impacts);
  const c = obj(a.classification);
  const risk = obj(a.risk);
  const delay = obj(a.delay);
  const disp = obj(a.disposition);
  const ledger = arr(i.ledger);
  const verification = i.verification && typeof i.verification === 'object' ? i.verification : verifyLedger(ledger);
  const approvals = arr(i.approvals);
  const ecoKey = str(a.ecoKey) || prof.ecoKey || 'SIMULATION';
  const ecoUrl = str(a.ecoUrl) || (siteUrl && ecoKey !== 'SIMULATION' ? `${siteUrl.replace(/\/+$/, '')}/browse/${ecoKey}` : '');
  const date = str(a.createdAt).slice(0, 10);
  const title = truncate(`RippleGuard ECO audit: ${ecoKey}${prof.title ? ` – ${prof.title}` : ''}${date ? ` (${date})` : ''}`, 250);

  const out = [];
  const band = str(risk.band) || 'low';
  const reqDepts = arr(a.departments).filter((d) => d && d.required);
  const approvalFor = (deptId) => approvals.find((ap) => ap && ap.department === deptId && ap.current !== false && !ap.superseded);
  const isSigned = (ap) => !!ap && (ap.state ? ap.state === 'approved' : !!ap.done);
  const pendingCount = reqDepts.filter((d) => !isSigned(approvalFor(d.id))).length;

  // Header
  out.push(
    p(
      `${status(c.changeClass === 'I' ? 'Red' : 'Green', `Class ${c.changeClass || '?'}`)} ` +
        `${status(BAND_COLOUR[band] || 'Grey', `Risk ${Number(risk.score) || 0} ${band}`)} ` +
        `${status(verification.valid ? 'Green' : 'Red', verification.valid ? 'Ledger verified' : 'Ledger tampered')} ` +
        `${status(pendingCount ? 'Yellow' : 'Green', pendingCount ? `${pendingCount} approvals pending` : 'Approvals complete')}` +
        `${im.conflicts.length ? ` ${status('Red', `${im.conflicts.length} conflicting ECO`)}` : ''}`,
    ),
  );
  out.push(
    panel(
      'info',
      null,
      p(`Engineering change ${link(ecoUrl, ecoKey, siteUrl)}${a.mode === 'simulation' ? ' (simulation)' : ''}. Analysis generated ${x(str(a.createdAt) || 'n/a')}${a.initiatorAccountId ? ` for <ac:link><ri:user ri:account-id="${x(a.initiatorAccountId)}" /></ac:link>` : ''}.`),
    ),
  );

  // Executive summary
  out.push(h2('Executive summary'));
  out.push(p(x(str(a.narrative) || 'No narrative available.')) + (a.narrativeSource ? p(`<em>Narrative source: ${x(a.narrativeSource === 'llm' ? 'AI (Forge LLM), grounded on the facts below' : 'deterministic template')}</em>`) : ''));
  out.push(
    table(
      ['Metric', 'Value'],
      [
        ['Change class', x(`Class ${c.changeClass || '?'}${c.categoryLabel ? ` – ${c.categoryLabel}` : ''}`)],
        ['Risk', `${status(BAND_COLOUR[band] || 'Grey', band)} ${x(String(Number(risk.score) || 0))}/100`],
        ['Affected documents', x(String(im.documents.length))],
        ['Open tickets', x(String(im.tickets.filter((t) => t.statusCategory !== 'done').length))],
        ['Conflicting ECOs', x(String(im.conflicts.length))],
        ['Required approvals', x(String(reqDepts.length))],
        ['Estimated delay', x(`${Number(delay.days) || 0} working days`)],
      ],
    ),
  );
  if (arr(a.warnings).length) {
    out.push(panel('note', 'Analysis warnings', `<ul>${arr(a.warnings).map((w) => `<li>${x(w)}</li>`).join('')}</ul>`));
  }

  // Change definition
  out.push(h2('Change definition'));
  const fffList = ['form', 'fit', 'function'].filter((k) => prof.fff[k]);
  out.push(
    table(
      ['Field', 'Value'],
      [
        ['Title', x(prof.title)],
        ['Current part', prof.currentPart ? `<code>${x(prof.currentPart)}</code>` : ''],
        ['Proposed part', prof.proposedPart ? `<code>${x(prof.proposedPart)}</code>` : ''],
        ['Additional parts', x(prof.additionalParts.join(', '))],
        ['Product line', x(prof.productLine || '')],
        ['Change type', x(TYPE_LABEL[prof.changeType] || prof.changeType)],
        ['Form / Fit / Function', x(fffList.length ? fffList.join(', ') : 'none affected')],
        ['Interchangeable', prof.interchangeable === null ? status('Grey', 'Unknown') : prof.interchangeable ? status('Green', 'Yes') : status('Red', 'No')],
        ['Safety-critical', yesNo(prof.safetyCritical)],
        ['Regulated', prof.regulated ? `${status('Yellow', 'Yes')} ${x(prof.regulatoryFrameworks.join(', '))}` : `${status('Grey', 'No')} ${x(prof.regulatoryFrameworks.join(', '))}`],
        ['Effectivity', x(`${prof.effectivity.type}${prof.effectivity.value ? `: ${prof.effectivity.value}` : ''}`)],
        ['Reason', x(prof.reason)],
        ['Profile source', x(prof.source)],
      ],
    ),
  );

  // Classification
  out.push(h2('Classification and requalification'));
  out.push(p(`${status(c.changeClass === 'I' ? 'Red' : 'Green', `Class ${c.changeClass || '?'}`)} ${arr(c.requalification).map((r) => status('Yellow', r)).join(' ')}`));
  if (arr(c.rationale).length) out.push(`<ul>${arr(c.rationale).map((r) => `<li>${x(r)}</li>`).join('')}</ul>`);

  // Blast radius
  out.push(h2('Blast radius'));
  out.push('<h3>Controlled documents</h3>');
  out.push(
    im.documents.length
      ? table(
          ['Document', 'Kind', 'Space', 'Depth', 'Safety signals', 'Owner', 'Where the part appears'],
          im.documents.map((d) => [
            link(d.url, d.title, siteUrl),
            x(KIND_LABEL[d.docKind] || d.docKind),
            x(str(d.spaceName) || str(d.spaceKey)),
            x(String(d.depth)),
            d.safetySignals.map((s) => status('Red', s)).join(' '),
            x(str(d.ownerName)),
            x(clip(d.matches.map((m) => str(m.snippet) || str(m.part)).filter(Boolean).slice(0, 1).join(' / '), 160)),
          ]),
        )
      : p('<em>No affected documents found.</em>'),
  );
  if (im.assemblies.length) {
    out.push('<h3>Where used (higher assemblies)</h3>');
    out.push(
      table(
        ['Assembly', 'Contains', 'Level', 'Source'],
        im.assemblies.map((u) => [`<code>${x(u.part)}</code>`, `<code>${x(u.childPart)}</code>`, x(String(u.level)), u.source === 'import' ? 'Imported BOM' : link(u.url, u.pageTitle || 'BOM page', siteUrl)]),
      ),
    );
  }
  out.push('<h3>Tickets</h3>');
  out.push(
    im.tickets.length
      ? table(
          ['Key', 'Kind', 'Summary', 'Status', 'Assignee', 'Due', 'Qty'],
          im.tickets.map((t) => {
            const q = ticketQty(t);
            return [
              link(t.url, t.key, siteUrl),
              x(t.kind),
              x(t.summary),
              status(t.statusCategory === 'done' ? 'Green' : t.statusCategory === 'indeterminate' ? 'Blue' : 'Grey', t.status || t.statusCategory),
              x(str(t.assigneeName)),
              x(str(t.dueDate)),
              x(q ? q.toLocaleString('en-US') : ''),
            ];
          }),
        )
      : p('<em>No related tickets found.</em>'),
  );
  if (im.conflicts.length) {
    out.push(
      panel(
        'warning',
        'Conflicting engineering changes',
        table(
          ['ECO', 'Summary', 'Status', 'Shared parts'],
          im.conflicts.map((cf) => [link(cf.url, cf.key, siteUrl), x(cf.summary), x(cf.status), x(cf.sharedParts.join(', '))]),
        ),
      ),
    );
  }

  // Risk
  out.push(h2('Risk'));
  out.push(p(`${status(BAND_COLOUR[band] || 'Grey', band)} <strong>${x(String(Number(risk.score) || 0))}/100</strong> (bands: below 25 low, below 50 medium, below 75 high, otherwise critical; total capped at 100)`));
  out.push(
    arr(risk.factors).length
      ? table(['Factor', 'Points', 'Detail'], arr(risk.factors).map((f) => [x(f.label), x(String(f.points)), x(f.detail)]))
      : p('<em>No risk factors.</em>'),
  );

  // Approvals
  out.push(h2('Approvals and sign-offs'));
  out.push(
    table(
      ['Department', 'Required', 'Approver', 'Lead days', 'Reason', 'Sign-off'],
      arr(a.departments)
        .filter((d) => d && d.required)
        .map((d) => {
          const ap = approvalFor(d.id);
          let signoff = status('Grey', 'Not created');
          if (isSigned(ap)) signoff = status('Green', 'Approved');
          else if (ap?.state === 'rejected') signoff = status('Red', 'Rejected');
          else if (ap?.state === 'invalid') signoff = status('Red', 'Not accepted');
          else if (ap) signoff = status('Yellow', ap.status || 'Pending');
          const who = ap && ap.assignee ? ap.assignee.displayName : d.approver ? d.approver.displayName : '';
          return [
            ap && ap.url ? `${x(d.label)} (${link(ap.url, ap.key, siteUrl)})` : x(d.label),
            status('Blue', 'Required'),
            who ? x(who) : status('Yellow', 'Unassigned'),
            x(String(d.leadDays ?? '')),
            x(d.reason),
            signoff,
          ];
        }),
    ),
  );
  if (arr(delay.criticalPath).length) {
    out.push('<h3>Schedule impact</h3>');
    out.push(
      table(
        ['Critical path step', 'Days'],
        [...arr(delay.criticalPath).map((s) => [x(s.step), x(String(s.days))]), ['<strong>Total</strong>', `<strong>${x(String(Number(delay.days) || 0))}</strong>`]],
      ),
    );
  }

  // Disposition
  out.push(h2('Disposition and effectivity'));
  const eff = obj(disp.effectivity);
  out.push(panel('note', 'Effectivity', p(`${status('Blue', eff.type || prof.effectivity.type)} ${x(eff.value || '')} ${x(eff.advice || '')}`)));
  out.push(
    arr(disp.items).length
      ? table(
          ['Location', 'Quantity', 'Recommendation', 'Rationale'],
          arr(disp.items).map((it) => [
            x(STOCK_LOCATION_LABELS[it.location] || it.location),
            x(Number(it.qty || 0).toLocaleString('en-US')),
            status(it.recommendation === 'scrap' ? 'Red' : it.recommendation === 'rework' || it.recommendation === 'return-to-vendor' ? 'Yellow' : 'Green', it.recommendation),
            x(it.rationale),
          ]),
        )
      : p('<em>No inventory recorded.</em>'),
  );

  // Compliance
  out.push(h2('Compliance clause matrix'));
  out.push(
    arr(a.compliance).length
      ? table(
          ['Framework', 'Clause', 'Title', 'Obligation', 'Evidence', 'Status'],
          arr(a.compliance).map((r) => [
            x(r.frameworkLabel || r.framework),
            x(r.clause),
            x(r.title),
            x(r.obligation),
            arr(r.evidence).length ? `<ul>${arr(r.evidence).map((e) => `<li>${x(e)}</li>`).join('')}</ul>` : '',
            status(r.status === 'met' ? 'Green' : 'Yellow', r.status || 'pending'),
          ]),
        )
      : p('<em>No clause mapping available.</em>'),
  );

  // Ledger
  out.push(h2('Tamper-evident ledger'));
  out.push(
    verification.valid
      ? panel('info', 'Hash chain verified', p(`${status('Green', 'Valid')} ${x(String(verification.count ?? ledger.length))} events; head hash ${shortHash(verification.headHash)}. Each event's SHA-256 hash covers its content and the previous hash.`))
      : panel('warning', 'Hash chain broken', p(`${status('Red', 'Tampered')} Verification failed at seq ${x(String(verification.brokenAt ?? '?'))}${verification.reason ? `: ${x(verification.reason)}` : ''}. Treat the records after this point as unreliable.`)),
  );
  out.push(
    ledger.length
      ? table(
          ['Seq', 'Timestamp (UTC)', 'Event', 'Actor', 'Summary', 'Prev hash', 'Hash'],
          ledger.map((e) => [
            x(String(e.seq)),
            x(str(e.ts)),
            `<code>${x(e.type)}</code>`,
            e.actorAccountId ? `<ac:link><ri:user ri:account-id="${x(e.actorAccountId)}" /></ac:link>` : 'app',
            x(e.summary),
            shortHash(e.prevHash),
            shortHash(e.hash),
          ]),
        )
      : p('<em>No ledger events recorded.</em>'),
  );

  // Disclaimer
  out.push(h2('Disclaimer'));
  out.push(panel('note', null, p(x(COMPLIANCE_DISCLAIMER)) + p(x('Generated by RippleGuard on Atlassian Forge. No data left your Atlassian site.'))));

  return { title, storageBody: out.join('\n') };
}
