/** ECO texts as different companies write them. Ground truth: cur = part going out, next = part coming in. */
const e = (g, s, d, cur, next = null) => ({ g, s, d, cur, next });
export const ECOS = [
  e('electronics', 'ECO-118 Swap U7 regulator TPS62130 for TPS62133', 'EOL notice from TI. Same QFN package.', 'TPS62130', 'TPS62133'),
  e('electronics', 'Replace cap GRM188R71C104KA01D by GRM188R61C104KA88D', '', 'GRM188R71C104KA01D', 'GRM188R61C104KA88D'),
  e('electronics', 'STM32F103C8T6 -> GD32F103C8T6 on main board', 'Second source because of allocation.', 'STM32F103C8T6', 'GD32F103C8T6'),
  e('electronics', 'Connector change', 'We are moving from Molex 43025-0400 to Molex 43045-0412 for better retention.', '43025-0400', '43045-0412'),
  e('electronics', 'ECR: crystal ABM8-25.000MHZ obsolete', 'Use ECS-250-18-33 instead.', 'ABM8-25.000MHZ', 'ECS-250-18-33'),
  e('automotive / aerospace', 'Bolt change on seat bracket', 'Old P/N 90119-08A41, new P/N 90119-08B22. PPAP level 3 required.', '90119-08A41', '90119-08B22'),
  e('automotive / aerospace', 'AN960-416L superseded by NAS1149F0463P', '', 'AN960-416L', 'NAS1149F0463P'),
  e('automotive / aerospace', 'ECO: brake hose 5Q0-611-701-B to 5Q0-611-701-D', 'Supplier improvement.', '5Q0-611-701-B', '5Q0-611-701-D'),
  e('automotive / aerospace', 'Discontinue bracket 65B12345-1', 'No replacement. Remove from all kits.', '65B12345-1', null),
  e('automotive / aerospace', 'Material change for P/N 2214-889-03', '6061-T6 to 7075-T6, per AMS 4045. Anodize per MIL-A-8625.', '2214-889-03', null),
  e('medical / machinery', 'ECO: Replace O-ring 10045678 with 10045912', 'Silicone to EPDM. Product: infusion pump IP-200.', '10045678', '10045912'),
  e('medical / machinery', 'Tubing set TS.220.14 replaced by TS.220.15', 'FDA QMSR design change.', 'TS.220.14', 'TS.220.15'),
  e('medical / machinery', 'Bearing 6204-2RS → 6204-ZZ on spindle', 'Grease leakage complaints.', '6204-2RS', '6204-ZZ'),
  e('medical / machinery', 'Change supplier for motor MTR-0087', 'From Nidec to Maxon. Same part number, same drawing.', 'MTR-0087', null),
  e('medical / machinery', 'New label LBL-4410 rev C', 'Update IFU text on LBL-4410. No other change.', 'LBL-4410', null),
  e('revision-only changes', 'ECO: PCB-00231 Rev B to Rev C', 'Adds test points.', 'PCB-00231', null),
  e('revision-only changes', 'Update HSG-4412-A to HSG-4412-B', 'Wall thickness 2.0 to 2.4 mm.', 'HSG-4412-A', 'HSG-4412-B'),
  e('revision-only changes', 'Firmware FW-3.2.1 to FW-3.3.0 for controller CTL-55', 'Calibration table update.', 'FW-3.2.1', 'FW-3.3.0'),
  e('messy human text', 'change the connector pls', 'hi team, customer returned 3 packs, the bc-x200 is melting!! lets use bc-y350 from now on. need before friday', 'BC-X200', 'BC-Y350'),
  e('messy human text', 'ECO: Use BC-Y350 instead of BC-X200', '', 'BC-X200', 'BC-Y350'),
  e('messy human text', 'BC-Y350 in place of BC-X200 for ES-300', 'See RCA-88 and NCR-1021 for background.', 'BC-X200', 'BC-Y350'),
  e('messy human text', 'ECO: phase out BC-X200', 'Root cause analysis RCA-88 shows overheating. Successor is BC-Y350.', 'BC-X200', 'BC-Y350'),
  e('messy human text', 'Switch over to BC-Y350 (was BC-X200)', 'Cost saving $0.12/unit, 12,000 units/yr.', 'BC-X200', 'BC-Y350'),
  e('messy human text', 'ECO: Remplacer BC-X200 par BC-Y350', 'Connecteur de batterie, meilleur courant.', 'BC-X200', 'BC-Y350'),
  e('messy human text', 'ECO: Ersetze Stecker BC-X200 durch BC-Y350', '', 'BC-X200', 'BC-Y350')
];

/** Written before the parser was improved and never used to tune it. Reported separately, not part of the score. */
export const HOLDOUT = [
  e('holdout', 'Obsolete relay G5V-2-H1, go with G6K-2F-Y', 'Omron last time buy.', 'G5V-2-H1', 'G6K-2F-Y'),
  e('holdout', 'ECO: LED driver AL8860WT-7 EOL', 'Replacement: AL8861Y-13. Same topology.', 'AL8860WT-7', 'AL8861Y-13'),
  e('holdout', 'Gasket update', 'We will stop using GSK-0912 and start using GSK-0915 from January.', 'GSK-0912', 'GSK-0915'),
  e('holdout', 'Hose clamp', 'Current: HC-3321. Proposed: HC-3340. Vibration failures in field.', 'HC-3321', 'HC-3340'),
  e('holdout', 'ECO: Move to SKF 6205-2Z/C3 bearing from 6205-2RS1', '', '6205-2RS1', '6205-2Z/C3'),
  e('holdout', 'pls swap fuse f-2210 for f-2215', 'blown twice in EOL test, see TR-5512', 'F-2210', 'F-2215'),
  e('holdout', 'ECN: 22-23-2041 header to 22-23-2061', 'Need 6 positions rather than 4.', '22-23-2041', '22-23-2061'),
  e('holdout', 'Alternate source for IRFZ44N', 'Approve IRFZ44NPBF as alternate.', 'IRFZ44N', 'IRFZ44NPBF'),
  e('holdout', 'Add second fastener SCR-2204 to lid', 'Lid vibration. No parts removed.', null, 'SCR-2204'),
  e('holdout', 'ECO: Thicker wall on housing HSG-7781', 'Wall 1.8 mm to 2.2 mm per DFM review.', 'HSG-7781', null),
  e('holdout', 'Paint change on panel PNL-100', 'RAL 9005 to RAL 7016.', 'PNL-100', null),
  e('holdout', 'Replace item 4711023 by item 4711088', 'Valve seat.', '4711023', '4711088')
];
