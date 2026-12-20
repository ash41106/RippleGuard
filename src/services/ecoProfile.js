/**
 * ECO profile: stored as Jira issue entity property `rippleguard-eco`, otherwise inferred.
 */
import { inferProfile, adfToText, statedPartsOf } from '../domain/index.js';
import { getIssue, getIssueProperty, setIssueProperty, ISSUE_FIELDS } from './jira.js';
import { AppError, ErrorCodes, logError } from './http.js';
import { cleanPart, unique } from './util.js';

export const PROFILE_PROPERTY = 'rippleguard-eco';

const CHANGE_TYPES = ['design', 'material', 'supplier', 'process', 'documentation', 'labeling', 'software'];
const EFFECTIVITY = ['immediate', 'date', 'serial', 'lot', 'use-up'];
const LOCATIONS = ['stores', 'wip', 'finished-goods', 'supplier', 'field'];
const FRAMEWORKS = ['ISO9001', 'ISO13485', 'QMSR', 'AS9100', 'IATF16949'];

/** Plain-text description of a Jira issue (ADF or legacy string). */
export function issueDescriptionText(issue) {
  const d = issue?.fields?.description;
  if (!d) return '';
  if (typeof d === 'string') return d;
  try {
    return adfToText(d) || '';
  } catch (err) {
    logError('profile.adfToText', err);
    return '';
  }
}

/**
 * ECO detection by label, issue type name or summary prefix (all configurable).
 * RippleGuard's own approval tasks are never ECOs.
 */
export function isEco(issue, config) {
  const f = issue?.fields || {};
  const labels = (f.labels || []).map((l) => String(l).toLowerCase());
  if (config?.approvalLabel && labels.includes(String(config.approvalLabel).toLowerCase())) return false;
  const det = config?.ecoDetection || {};
  if ((det.labels || []).some((l) => labels.includes(String(l).toLowerCase()))) return true;
  const typeName = String(f.issuetype?.name || '').toLowerCase();
  if (typeName && (det.issueTypeNames || []).some((t) => String(t).toLowerCase() === typeName)) return true;
  const summary = String(f.summary || '').trim();
  return (det.summaryPrefixes || []).some((p) => {
    const pre = String(p).trim();
    if (!pre) return false;
    return summary.toUpperCase().startsWith(pre.toUpperCase()) && !/[A-Z0-9]/i.test(summary.charAt(pre.length) || ' ');
  });
}

/** Coerce arbitrary input into a valid EcoProfile (throws VALIDATION on hard errors). */
export function sanitizeProfile(input, { ecoKey = null, source = 'profile' } = {}) {
  if (!input || typeof input !== 'object') throw new AppError(ErrorCodes.VALIDATION, 'Profile must be an object');
  const str = (v, n = 2000) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const part = (v) => (v === null || v === undefined || v === '' ? null : cleanPart(String(v)));
  const currentPart = part(input.currentPart);
  if (input.currentPart && !currentPart) throw new AppError(ErrorCodes.VALIDATION, `Invalid current part number: ${input.currentPart}`);
  const proposedPart = part(input.proposedPart);
  if (input.proposedPart && !proposedPart) throw new AppError(ErrorCodes.VALIDATION, `Invalid proposed part number: ${input.proposedPart}`);
  const fff = input.fff || {};
  const eff = input.effectivity || {};
  const inventory = (Array.isArray(input.inventory) ? input.inventory : [])
    .map((i) => ({ location: LOCATIONS.includes(i?.location) ? i.location : null, qty: Math.max(0, Math.round(Number(i?.qty) || 0)) }))
    .filter((i) => i.location);
  const triBool = (v) => (v === true || v === false ? v : null);
  return {
    ecoKey: ecoKey ?? input.ecoKey ?? null,
    title: str(input.title, 300),
    currentPart,
    proposedPart,
    additionalParts: unique((Array.isArray(input.additionalParts) ? input.additionalParts : []).map((p) => cleanPart(String(p))).filter(Boolean))
      .filter((p) => p !== currentPart && p !== proposedPart)
      .slice(0, 20),
    description: str(input.description, 8000),
    productLine: str(input.productLine, 200) || null,
    changeType: CHANGE_TYPES.includes(input.changeType) ? input.changeType : 'design',
    fff: { form: !!fff.form, fit: !!fff.fit, function: !!fff.function },
    interchangeable: triBool(input.interchangeable),
    safetyCritical: !!input.safetyCritical,
    regulated: !!input.regulated,
    regulatoryFrameworks: unique((input.regulatoryFrameworks || []).filter((f) => FRAMEWORKS.includes(f))),
    effectivity: { type: EFFECTIVITY.includes(eff.type) ? eff.type : 'immediate', value: eff.value ? String(eff.value).slice(0, 100) : null },
    inventory,
    reason: str(input.reason, 2000),
    source
  };
}

/** Load the issue (with the fields RippleGuard needs). Maps 404 to NOT_FOUND. */
export async function loadIssue(as, key) {
  try {
    return await getIssue(as, key, ISSUE_FIELDS);
  } catch (err) {
    if (err.status === 404) throw new AppError(ErrorCodes.NOT_FOUND, `Issue ${key} was not found or you cannot view it.`);
    throw err;
  }
}

/** Infer a profile from the issue text. */
export function inferFromIssue(issue, config) {
  const f = issue.fields || {};
  const profile = inferProfile({ key: issue.key, summary: f.summary || '', description: issueDescriptionText(issue), labels: f.labels || [] }, config);
  return { ...profile, ecoKey: issue.key, source: 'inferred', specText: `${f.summary || ''}\n${issueDescriptionText(issue)}` };
}

/**
 * Stored profile (source 'profile') with inferred values filling gaps, or the inferred profile.
 * @returns {Promise<{ profile, stored: boolean }>}
 */
export async function getProfile(as, issue, config) {
  const inferred = inferFromIssue(issue, config);
  let stored = null;
  try {
    stored = await getIssueProperty(as, issue.key, PROFILE_PROPERTY);
  } catch (err) {
    logError('profile.get', err, { issueKey: issue.key });
  }
  if (!stored || typeof stored !== 'object') return { profile: inferred, stored: false };
  try {
    const merged = sanitizeProfile({ ...inferred, ...stripEmpty(stored) }, { ecoKey: issue.key, source: 'profile' });
    if (!merged.description) merged.description = inferred.description;
    if (!merged.title) merged.title = inferred.title || issue.fields?.summary || issue.key;
    // Ratings are read from the live work item as well, so editing it after sign-off is noticed.
    merged.statedParts = statedPartsOf(inferred);
    merged.specText = `${inferred.specText}\n${stored.description && stored.description !== inferred.description ? stored.description : ''}`;
    return { profile: merged, stored: true };
  } catch (err) {
    logError('profile.sanitizeStored', err, { issueKey: issue.key });
    return { profile: inferred, stored: false };
  }
}

function stripEmpty(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined || v === '') continue;
    out[k] = v;
  }
  return out;
}

export async function saveProfile(as, issueKey, profileInput) {
  const profile = sanitizeProfile(profileInput, { ecoKey: issueKey, source: 'profile' });
  await setIssueProperty(as, issueKey, PROFILE_PROPERTY, profile);
  return profile;
}

/** Does the issue carry a stored profile? (cheap existence check) */
export async function hasStoredProfile(as, issueKey) {
  try {
    return !!(await getIssueProperty(as, issueKey, PROFILE_PROPERTY));
  } catch {
    return false;
  }
}
