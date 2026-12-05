/**
 * Realistic synthetic fixture: ES-300 electric scooter battery pack, connector BC-X200 -> BC-Y350.
 * All companies, people and numbers are fictional.
 */

export const SITE_URL = 'https://acme-mobility.atlassian.net';

export const ECO_ISSUE = {
  key: 'ENG-42',
  summary: 'ECO: Replace battery connector BC-X200 with BC-Y350 on ES-300 battery pack',
  labels: ['eco', 'rippleguard'],
  description: {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Replace main HV battery connector BC-X200 with BC-Y350 on the ES-300 Scooter battery pack.' },
          { type: 'hardBreak' },
          { type: 'text', text: 'BC-Y350 has a different footprint and pinout and a higher current rating (120 A vs 80 A). Not interchangeable with BC-X200.' },
        ],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Reason: field returns show contact overheating on BC-X200 at 72 V peak load; risk of thermal runaway.' }],
      },
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Stores: 1,200 pcs' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'WIP: 340 pcs' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Supplier: 5,000 pcs on PO-44817' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Field: 4,300 scooters' }] }] },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Effectivity: serial from ES3-2601000' }] },
    ],
  },
};

export const SOP_ASM_014 = `
<h1>SOP-ASM-014 Battery Pack Final Assembly</h1>
<ac:structured-macro ac:name="warning" ac:schema-version="1"><ac:rich-text-body>
<p><strong>High voltage:</strong> pack terminals carry up to 84 V DC. Wear insulated gloves (PPE) and apply lockout before work.</p>
</ac:rich-text-body></ac:structured-macro>
<p>Step 7: Fit the main connector BC-X200 to the busbar bracket and torque the M5 screws to 4.5 Nm &amp; mark with torque seal.</p>
<table><tbody>
<tr><th>Step</th><th>Part</th><th>Torque</th></tr>
<tr><td><p>7</p></td><td><p>BC-X200 main connector</p></td><td><p>4.5 Nm</p></td></tr>
<tr><td><p>8</p></td><td><p>HV cable lug</p></td><td><p>6.0 Nm</p></td></tr>
</tbody></table>
<ul><li><p>Verify BC-X200 latch is engaged &lt;audible click&gt;.</p></li></ul>
<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[torque_check(BC-X200) < 5.0]]></ac:plain-text-body></ac:structured-macro>
`;

export const WI_TST_022 = `
<h1>WI-TST-022 End-of-Line HV Insulation Test</h1>
<p>Connect the hi-pot tester to the BC-X200 output terminals. Apply 500 V DC for 60 s; insulation resistance must exceed 100 MΩ.</p>
<p>Perform crimp pull test on 5 samples per lot.</p>
`;

export const BOM_ES300 = `
<h1>ES-300 Battery Pack BOM (Rev F)</h1>
<table><tbody>
<tr><th>Item</th><th>Part number</th><th>Description</th><th>Qty</th></tr>
<tr><td>10</td><td>CL-21700-50</td><td>Li-ion cell 21700 5.0 Ah</td><td>80</td></tr>
<tr><td>20</td><td>BC-X200</td><td>Main HV connector, 80 A</td><td>1</td></tr>
<tr><td>30</td><td>BM-S410</td><td>BMS board</td><td>1</td></tr>
</tbody></table>
`;

export const IMPACTS = {
  documents: [
    {
      id: '1001', title: 'SOP-ASM-014 Battery Pack Final Assembly', url: '/wiki/spaces/MFG/pages/1001', spaceKey: 'MFG', spaceName: 'Manufacturing',
      docKind: 'sop', matches: [{ part: 'BC-X200', snippet: 'Fit the main connector BC-X200 to the busbar bracket and torque the M5 screws to 4.5 Nm' }],
      safetySignals: ['high voltage', 'torque', 'PPE', 'lockout/tagout'], ownerAccountId: 'acc-mfg-1', ownerName: 'Priya Natarajan',
      lastModified: '2026-11-02T10:00:00Z', version: 12, source: 'cql', depth: 1,
    },
    {
      id: '1002', title: 'WI-TST-022 End-of-Line HV Insulation Test', url: '/wiki/spaces/MFG/pages/1002', spaceKey: 'MFG', spaceName: 'Manufacturing',
      docKind: 'work-instruction', matches: [{ part: 'BC-X200', snippet: 'Connect the hi-pot tester to the BC-X200 output terminals.' }],
      safetySignals: ['high voltage', 'crimp/pull test'], ownerAccountId: 'acc-qa-1', ownerName: 'Tomasz Wielgus',
      lastModified: '2026-10-15T08:30:00Z', version: 5, source: 'cql', depth: 1,
    },
    {
      id: '1003', title: 'ES-300 Battery Pack BOM (Rev F)', url: '/wiki/spaces/ENG/pages/1003', spaceKey: 'ENG', spaceName: 'Engineering',
      docKind: 'bom', matches: [{ part: 'BC-X200', snippet: '20 | BC-X200 | Main HV connector, 80 A | 1' }],
      safetySignals: ['lithium battery'], ownerAccountId: 'acc-mfg-1', ownerName: 'Priya Natarajan',
      lastModified: '2026-09-20T12:00:00Z', version: 31, source: 'teamwork-graph', depth: 1,
    },
    {
      id: '1004', title: 'Busbar Bracket Drawing DWG-5520', url: '/wiki/spaces/ENG/pages/1004', spaceKey: 'ENG', spaceName: 'Engineering',
      docKind: 'drawing', matches: [], safetySignals: [], ownerAccountId: 'acc-eng-1', ownerName: 'Lena Fischer',
      source: 'linked-page', depth: 2, meta: { parentId: '1001' },
    },
  ],
  tickets: [
    {
      key: 'PO-44817', id: '20001', url: '/browse/PO-44817', summary: 'Voltix Interconnect Ltd. - BC-X200 connectors, qty 5,000',
      status: 'Awaiting shipment', statusCategory: 'indeterminate', kind: 'supplier-order', projectKey: 'PO',
      assigneeAccountId: 'acc-buy-1', assigneeName: 'Marcus Oyelaran', dueDate: '2026-12-18', matches: [{ part: 'BC-X200' }], source: 'jql',
    },
    {
      key: 'SUP-311', id: '20002', url: '/browse/SUP-311', summary: 'Request: BC-X200 latch drawing clarification',
      status: 'Done', statusCategory: 'done', kind: 'jsm-request', projectKey: 'SUP', matches: [{ part: 'BC-X200' }], source: 'jsm',
    },
  ],
  conflicts: [{ key: 'ENG-50', url: '/browse/ENG-50', summary: 'ECO: Change BC-X200 plating to gold flash', status: 'In Review', sharedParts: ['BC-X200'] }],
  people: [
    { accountId: 'acc-qa-1', displayName: 'Tomasz Wielgus', roles: ['document-owner'], source: 'confluence', openWorkload: 7 },
    { accountId: 'acc-qa-2', displayName: 'Aiko Tanaka', roles: ['quality'], source: 'config', openWorkload: 2 },
    { accountId: 'acc-mfg-1', displayName: 'Priya Natarajan', roles: ['document-owner'], source: 'confluence', openWorkload: 4 },
    { accountId: 'acc-buy-1', displayName: 'Marcus Oyelaran', roles: ['ticket-assignee'], source: 'jira', openWorkload: 3 },
  ],
};

export const CONFIG_PARTIAL = {
  departments: {
    quality: { approvers: [{ accountId: 'acc-qa-1', displayName: 'Tomasz Wielgus' }, { accountId: 'acc-qa-2', displayName: 'Aiko Tanaka' }] },
    safety: { approvers: [{ accountId: 'acc-hse-1', displayName: 'Grace Mbeki' }] },
  },
  frameworks: ['ISO9001'],
};
