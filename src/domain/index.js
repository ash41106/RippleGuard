/**
 * RippleGuard pure domain layer. No @forge imports, no I/O.
 * Contract: docs/ARCHITECTURE.md sections 3 and 4.
 */
export { DEFAULT_CONFIG, DEPARTMENT_IDS, KNOWN_FRAMEWORKS, DEFAULT_REJECTION_PATTERN, riskyRegex, mergeConfig, normaliseFramework, normalizePart } from './config.js';
export { changeSnapshot, changeRevision, statedPartsOf, diffSnapshots, describeChanges, REVISION_FIELD_LABELS, REVISION_ID_LENGTH } from './fingerprint.js';
export { assessApproval, isRejection } from './approvalPolicy.js';
export {
  extractParts,
  parseChangeIntent,
  detectSafetySignals,
  detectFffHints,
  classifyDocKind,
  inferProfile,
  inferChangeType,
  normalizeProfile,
  SAFETY_SIGNALS,
  STANDARD_PREFIXES,
  NON_PART_PREFIXES,
} from './extract.js';
export { normalizeImpacts, ticketQty } from './impacts.js';
export { classifyChange, CHANGE_TYPE_LABELS } from './classify.js';
export { determineDepartments } from './approvals.js';
export { scoreRisk, riskBand } from './risk.js';
export { bomPart, partKey, bomEdgesFromPage, parseBomCsv, whereUsed, assemblyOfPage, MAX_CSV_ROWS } from './bom.js';
export { estimateDelay } from './delay.js';
export { recommendDisposition, STOCK_LOCATION_LABELS } from './disposition.js';
export { mapCompliance, COMPLIANCE_DISCLAIMER, FRAMEWORK_LABELS } from './compliance.js';
export { partSource, tidyPart } from './util.js';
export { buildRedline, extractTextSnippets } from './redline.js';
export { createLedgerEvent, verifyLedger, canonicalJSON, computeEventHash, sha256Hex, GENESIS_HASH, LEDGER_EVENT_TYPES } from './ledger.js';
export { buildGraph } from './graph.js';
export { templateNarrative, buildNarrativeMessages, narrativeFacts } from './narrative.js';
export { adfToText, textToAdf, adf } from './adf.js';
export { buildAuditReport } from './report.js';
export { escapeXml, storageToText } from './util.js';
