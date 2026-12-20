/**
 * Text understanding for ECOs: part numbers, change intent, safety signals, FFF hints, document kind,
 * and the EcoProfile inference fallback. Deterministic regex/heuristics only (the LLM is optional elsewhere).
 */
import { DEFAULT_CONFIG, KNOWN_FRAMEWORKS, normaliseFramework } from './config.js';
import { adfToText } from './adf.js';
import { arr, obj, str, uniq } from './util.js';

/** Prefixes of standards references (ISO 9001, IEC-62133, UL2271, AS9100, IATF16949, EN 50604, IPC-A-610 ...). */
export const STANDARD_PREFIXES = Object.freeze([
  'ISO', 'IEC', 'UL', 'AS', 'IATF', 'EN', 'IPC', 'ASTM', 'ANSI', 'DIN', 'JIS', 'SAE', 'MIL', 'NFPA', 'EIA', 'IEEE',
  'CFR', 'AMS', 'UN', 'BS', 'GB', 'CISPR', 'AEC', 'JEDEC', 'ASME', 'NEMA', 'JESD',
]);

/**
 * Other token prefixes that look like part numbers but almost never are: document ids, change records,
 * purchase orders, serial/lot numbers, ingress ratings, calendar references.
 */
export const NON_PART_PREFIXES = Object.freeze([
  'SOP', 'WI', 'DOC', 'DWG', 'IFU', 'RCA', 'ECO', 'ECR', 'ECN', 'DCN', 'NCR', 'CAPA', 'RFC', 'CVE', 'REV', 'PO', 'PR', 'SN', 'LOT',
  'IP', 'FY', 'CW', 'KW', 'WK', 'Q', 'PPAP', 'FAI', 'APQP', 'FMEA', 'PFMEA', 'DFMEA', 'HTTP', 'UTF',
  'SHA', 'MD', 'COVID', 'USB', 'RS', 'XP', 'CAN', 'I2C', 'SPI', 'GPIO', 'WIFI', 'BT', 'LTE', 'IEEE', 'RFID', 'NFC', 'PCIE', 'SATA', 'DDR', 'LPDDR', 'HDMI',
]);

/** Canonical safety signal labels, in reporting order. */
export const SAFETY_SIGNALS = Object.freeze([
  'high voltage',
  'lithium battery',
  'thermal runaway',
  'torque',
  'ESD',
  'flammability',
  'crimp/pull test',
  'critical-to-quality',
  'safety-critical',
  'UL/IEC 62133',
  'PPE',
  'lockout/tagout',
]);

const SAFETY_RULES = [
  ['high voltage', [/\bhigh[\s-]?voltage\b/i, /\bHV\b/, /\b(?:[6-9]\d|[1-9]\d{2,3})(?:\.\d+)?\s?V(?:DC|dc)?\b/, /\b(?:[6-9]\d|[1-9]\d{2,3})\s?volts?\b/i, /\bisolation\s+(?:test|resistance)|\binsulation\s+resistance|\bhi-?pot\b/i]],
  ['lithium battery', [/\blithium\b/i, /\bli[\s-]?ion\b/i, /\bLiFePO4\b/i, /\bbattery\b/i, /\bbatteries\b/i]],
  ['thermal runaway', [/\bthermal[\s-]runaway\b/i, /\boverheat/i, /\bvent(?:ing)?\s+gas/i]],
  ['torque', [/\btorque\b/i, /\b\d+(?:\.\d+)?\s?N[·.\s-]?m\b/, /\bNm\b/]],
  ['ESD', [/\bESD\b/, /\belectro[\s-]?static\b/i]],
  ['flammability', [/\bflammab/i, /\bUL\s?-?94\b/i, /\bV-0\b/, /\bfire\b/i]],
  ['crimp/pull test', [/\bcrimp/i, /\bpull[\s-]?(?:test|force)\b/i]],
  ['critical-to-quality', [/\bCTQ\b/, /\bcritical[\s-]to[\s-]quality\b/i, /\bkey\s+characteristic/i]],
  ['safety-critical', [/\bsafety[\s-]critical\b/i, /\b(?:flight|life|mission)[\s-]critical\b/i, /\bsafety\s+(?:characteristic|item|part|function)\b/i]],
  ['UL/IEC 62133', [/\b(?:UL|IEC)\s?-?\s?62133\b/i, /\bUL\s?-?\s?(?:2271|2580|1642|2849)\b/i, /\bUN\s?38\.3\b/i]],
  ['PPE', [/\bPPE\b/, /\binsulated\s+gloves\b/i, /\bsafety\s+glasses\b/i, /\bface\s+shield\b/i, /\barc[\s-]flash\b/i]],
  ['lockout/tagout', [/\block[\s-]?out\b/i, /\btag[\s-]?out\b/i, /\bLOTO\b/]],
];

/**
 * Detect safety-relevant signals in free text (SOP bodies, ECO descriptions).
 * @param {unknown} text
 * @returns {string[]} canonical labels from SAFETY_SIGNALS, in that order
 */
const SAFETY_NEGATION = /\b(?:no|not|non|without|never|isn't|is\s+not|nor)\s+(?:a\s+|an\s+|any\s+|the\s+)?$/i;
function hasUnnegatedSafety(text, re) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let m;
  while ((m = g.exec(text)) !== null) {
    if (m[0].length === 0) {
      g.lastIndex++;
      continue;
    }
    if (!SAFETY_NEGATION.test(text.slice(Math.max(0, m.index - 20), m.index))) return true;
  }
  return false;
}

export function detectSafetySignals(text) {
  const t = str(text);
  if (!t) return [];
  // "no high voltage", "not safety-critical", "Safety critical: no" must not raise a flag.
  const stripped = t.replace(/\bsafety[\s-]critical\s*[:=]\s*(?:no|none|n\/a|false)\b/gi, ' ');
  return SAFETY_RULES.filter(([, res]) => res.some((re) => hasUnnegatedSafety(stripped, re))).map(([label]) => label);
}

// ---------------------------------------------------------------- part numbers

function patternSource(pattern) {
  if (pattern instanceof RegExp) return pattern.source;
  const s = str(pattern);
  if (s) {
    try {
      new RegExp(s);
      return s;
    } catch {
      /* fall through to default */
    }
  }
  return DEFAULT_CONFIG.partNumberPattern;
}

/** Standard fasteners ordered as parts: DIN933-M8X20, ISO4017-M8x20. A bare "M8x20" stays a dimension. */
const FASTENER = '\\b(?:DIN|ISO)\\d{2,5}-M\\d{1,2}[xX]\\d{1,3}\\b';
const FASTENER_TOKEN = new RegExp(`^${FASTENER}$`, 'i');
/**
 * More default formats: Molex 43025-0400, Toyota-style 90119-08A41, VW 5Q0-611-701-B, bearings 6205-2Z/C3,
 * firmware FW-3.2.1, Siemens 6ES7315-2EH14-0AB0, airframe 114A5528-1 and M83461/1-214, LT3045EDD#PBF,
 * 12401610E4#2A, 0734.319.812, 11-0442-B. Kept out of DEFAULT_CONFIG because a site's saved settings hold a copy of that pattern.
 */
const MORE_FORMATS =
  '\\b(?:\\d{2}[A-Z](?:-\\d{3}){2}(?:-[A-Z]{1,2})?|\\d{6,10}-\\d{4}[A-Z]{2}|\\d{5}-\\d{4,5}|\\d[A-Z]{2}\\d{4}-\\d[A-Z]{2}\\d{2}-\\d[A-Z]{2}\\d|\\d{2,3}[A-Z]\\d{4,6}-\\d{1,4}|[A-Z]\\d{4,6}\\/\\d{1,2}-\\d{1,4}|[A-Z]{2,4}\\d{3,5}[A-Z0-9]*(?:-\\d(?:\\.\\d)?)?#[A-Z]{2,6}|\\d{6,10}[A-Z]\\d(?:#\\d?[A-Z]{1,2})?|\\d{4}\\.\\d{3}\\.\\d{3}|\\d{2,4}-\\d{3,5}-[A-Z]{1,2}|\\d{4,6}-[A-Z]\\d{1,3}|\\d{4,6}-\\d{2,3}[A-Z]\\d{1,4}|\\d[A-Z]\\d(?:-\\d{3}){2}(?:-[A-Z]{1,2})?|\\d{4,5}-\\d?[A-Z]{1,3}\\d?\\/[A-Z]\\d{1,2}|FW-\\d+(?:\\.\\d+){1,3})(?![A-Za-z0-9_]|[-.][A-Z0-9])';
const withFasteners = (source) => (source === DEFAULT_CONFIG.partNumberPattern ? `(?:${FASTENER}|${MORE_FORMATS}|${source})` : source);

function tokenPrefix(token) {
  const m = /^[A-Z]+/.exec(token);
  return m ? m[0] : '';
}

function buildExcludedSet(excludeKeys) {
  const keys = new Set();
  const projects = new Set();
  for (const k of arr(typeof excludeKeys === 'string' ? [excludeKeys] : excludeKeys)) {
    const v = str(k).trim().toUpperCase();
    if (!v) continue;
    if (v.startsWith('PROJECT:')) projects.add(v.slice(8));
    else keys.add(v);
  }
  return { keys, projects };
}

/**
 * Whether an upper-case token should be rejected as a part number.
 * @param {string} token
 * @param {{keys:Set<string>, projects:Set<string>}} excluded
 */
function isExcludedToken(token, excluded) {
  if (!token) return true;
  if (excluded.keys.has(token)) return true;
  if (FASTENER_TOKEN.test(token)) return false;
  const prefix = tokenPrefix(token);
  if (prefix === 'SN' && /^SN\d{2}[A-Z]/.test(token)) return false; // TI parts (SN74LVC1G08), not serial numbers
  if (/^H\d{3,4}$/.test(token)) return true; // heat-treat condition (H1025)
  if (/^[1-8]\d{3}-T\d{1,4}$/.test(token)) return true; // aluminium alloy and temper (6061-T6)
  if (STANDARD_PREFIXES.includes(prefix) || NON_PART_PREFIXES.includes(prefix)) return true;
  if (/^MY\d{2}$/.test(token) || /^[1-4]Q\d{2}$/.test(token) || /^TP-?\d{1,3}$/.test(token)) return true; // model year, cure date, test point
  if (/^M\d{2}$/.test(token)) return true; // metric thread designations (M10, M12)
  if (/^\d{4}-\d{2}-\d{2}$/.test(token) || /^\d{2}-\d{2}-\d{4}$/.test(token)) return true; // ISO and day-first dates
  if (/^(?:TO|SOT|SOD|SOIC|SOP|SSOP|TSSOP|QFN|DFN|LQFP|TQFP|QFP|BGA|DIP|SMA|SMB|SMC)-?\d+[A-Z]?$/.test(token)) return true; // package names
  if (/^(?:R|C|L|D|Q|U|J|Y|F)\d{1,4}$/.test(token)) return true; // reference designators (R15, C102)
  if (excluded.projects.has(prefix) && /^[A-Z][A-Z0-9_]*-\d+$/.test(token)) return true; // sibling Jira keys
  return false;
}

// Part numbers written with spaces: "SPB 2240", "0 986 494 123", "A 000 180 26 09", "06E 103 801 J".
// Two words and a number look like this everywhere ("HALL 100"), so they are only read where a change names both sides.
const JOIN = '\uE000';
const JOINED = `[A-Z0-9]+(?:${JOIN}[A-Z0-9]+)+`;
const SPACED_CODE = '[A-Z]{2,5} (?=[A-Z]*\\d)[A-Z0-9]{3,10}';
const SPACED_DIGITS = '(?:[A-Z] )?\\d{1,4}[A-Z]?(?: \\d{2,4}){1,5}(?: [A-Z]{1,2})?';
const SPACED = `(?<![\\w.,/+-])(?:${SPACED_CODE}|${SPACED_DIGITS})(?![\\w]|[-.,/]\\w)`;
/** Words that stand before a number without being part of a part number. */
const COUNTED = new Set(('JAN FEB MAR APR MAY JUN JUL AUG SEP SEPT OCT NOV DEC MAX MIN RPM RAL USD EUR INR GBP JPY CNY CHF HALL LINE CELL ROOM BAY DOCK GATE SITE PLANT AREA ZONE SHIFT ' +
  'SIZE TYPE CLASS GRADE LEVEL STEP STAGE PHASE PAGE NOTE ITEM PART TABLE SHEET MODEL YEAR WEEK DAY DATE TIME LOAD SPEED RATE COUNT TOTAL QTY FROM TO WITH BY FOR AND THE NEW OLD ' +
  'ROHS REACH VDE VDI VDA API TLS OSHA STEEL ALLOY GRIT MESH PPM PSI HV HRC SIL ASIL TRL').split(' '));

function isSpacedPart(token, excluded) {
  const words = token.split(' ');
  if (/^[A-Z]{2,5}$/.test(words[0])) return !COUNTED.has(words[0]) && !isExcludedToken(words.join('-'), excluded);
  if (/^\d+$/.test(words.join(''))) {
    const digits = words.join('').length;
    if (/^[1-9]\d{0,2}(?: \d{3})+$/.test(token) && digits < 10) return false; // 1 250 000
    if (/^(?:\d{1,2} \d{1,2} (?:19|20)\d\d|(?:19|20)\d\d \d{1,2} \d{1,2})$/.test(token)) return false; // 01 02 2026
    return digits >= 7;
  }
  return words.length >= 3;
}

/** Join the words of spaced part numbers with a private character, so the rules below see one token. */
function joinSpaced(text, P, excluded) {
  if (phraseIntent(text, P, excluded)) return text; // both parts are already readable
  const pair = phraseIntent(text, SPACED, excluded, (tok) => isSpacedPart(tok, excluded));
  if (!pair || !pair.proposedPart) return text;
  return [pair.currentPart, pair.proposedPart].reduce(
    (t, token) => t.replace(new RegExp(`(?<![\\w-])${token.split(' ').join('[ -]?')}(?![\\w-])`, 'g'), token.replace(/ /g, JOIN)),
    text
  );
}
const unjoin = (token) => (token ? token.replaceAll(JOIN, ' ') : token);

/**
 * Extract part numbers from text.
 * Unique, upper-case normalised, in order of first appearance. Ignores standards references
 * (ISO/IEC/UL/AS/IATF/EN/IPC + digits), suffixes of longer document ids (ASM-014 inside SOP-ASM-014),
 * common non-part tokens (PO-, RFC-, IP67, M10 ...) and any key listed in excludeKeys.
 * @param {unknown} text
 * @param {string|RegExp} [pattern] part number regex (defaults to DEFAULT_CONFIG.partNumberPattern)
 * @param {string[]} [excludeKeys] keys to ignore (e.g. the ECO's own key); "PROJECT:ENG" excludes every ENG-<n>
 * @returns {string[]}
 */
/** Remove lot/serial numbers and "ASTM A276"-style standard references, which are not parts. */
function stripNonPartText(text) {
  return text
    .replace(/(?<![\w-])M\d{1,2}[xX]\d{1,3}(?:\s+A[24]-\d{2})?(?![\w-])/g, ' ') // a screw size, not a part
    .replace(/\b(?:lot|batch|serial(?:\s*(?:no\.?|number))?|s\/n)\s*[:#]?\s*[A-Z0-9][A-Z0-9-]*/gi, ' ')
    .replace(/\b(?:conveyor|machine(?:\s+type)?|station|test\s+point|complaint|cure\s+date)\s*[:#]*\s*[A-Z0-9]+(?:-[A-Z0-9]+)*\d\b/gi, ' ')
    .replace(/\b(?:ASTM|ASME|SAE|DIN|ANSI|JIS|JESD|UL|IEC|ISO|EN)\s+[A-Z]?\d[A-Za-z0-9./-]*/g, ' ');
}

export function extractParts(text, pattern, excludeKeys = []) {
  const excluded = buildExcludedSet(excludeKeys);
  const P = withFasteners(patternSource(pattern));
  const t = joinSpaced(stripNonPartText(str(text)), P, excluded);
  if (!t) return [];
  return tokensOf(t, P, excluded).map(unjoin);
}

function tokensOf(t, P, excluded) {
  const re = new RegExp(`${JOINED}|${P}`, 'g');
  const out = [];
  const seen = new Set();
  let m;
  let guard = 0;
  while ((m = re.exec(t)) !== null && guard++ < 10000) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    const before = t.slice(Math.max(0, m.index - 2), m.index);
    if (/[A-Za-z0-9][-_]$/.test(before)) continue;
    const token = m[0].toUpperCase();
    if (isExcludedToken(token, excluded)) continue;
    if (!seen.has(token)) {
      seen.add(token);
      out.push(token);
    }
  }
  return out;
}

// ---------------------------------------------------------------- change intent

const GAP = '[^\\n;]{0,40}?';
const SHORT = '[^\\n;]{0,25}?';
const ARROWS = '(?:-{1,2}>|={1,2}>|\\u2192|\\u21D2|\\u2794|\\u279C|\\u27F6|\\u21E8|\\u2799|\\u279D|\\u27A1)';

function intentRules(P) {
  const cur = `(?<cur>${P})`;
  const nw = `(?<nw>${P})`;
  return [
    // "old one = X, new one = Y", "Current pouch PN X, new pouch PN Y"
    ['replace', new RegExp(`\\b(?:old|current|existing)\\b[^\\n;,.]{0,30}?\\s${cur}[\\s\\S]{0,60}?\\b(?:new|proposed)\\b[^\\n;,.]{0,30}?\\s${nw}`, 'i')],
    // "X out / Y in"
    ['replace', new RegExp(`${cur}\\s+out\\b[^\\n]{0,10}?${nw}\\s+in\\b`, 'i')],
    // "X is obsolete ... use Y", "X is phased out. Replace with Y"
    ['replace', new RegExp(`${cur}[^\\n]{0,40}?\\b(?:obsolete|discontinued|end[\\s-]of[\\s-]life|EOL|phased\\s+out|no\\s+longer\\s+(?:made|available))\\b[^\\n]{0,40}?\\b(?:use|replaced?\\s+(?:with|by)|successor(?:\\s+is)?|go\\s+with)\\s+(?:the\\s+)?${nw}`, 'i')],
    // "bracket X ... P/N rolls to Y"
    ['change', new RegExp(`${cur}[\\s\\S]{0,120}?\\b(?:P\\/N|PN|part\\s+(?:number|no\\.?))\\s+(?:rolls|changes|becomes|goes|moves)\\s+(?:to\\s+)?${nw}`, 'i')],
    // German: "X (wird) ersetzt durch Y", "X durch Y ersetzen"
    ['replace', new RegExp(`${cur}${SHORT}\\sdurch\\s${SHORT}${nw}`, 'i')],
    // "BC-Y350 instead of / in place of BC-X200"
    ['replace', new RegExp(`${nw}${SHORT}\\s(?:instead\\s+of|in\\s+place\\s+of|in\\s+lieu\\s+of|rather\\s+than)\\s${SHORT}${cur}`, 'i')],
    // "BC-Y350 (was BC-X200)"
    ['replace', new RegExp(`${nw}[\\s,]*\\(?\\s*(?:was|formerly|previously)\\s*:?\\s+${cur}`, 'i')],
    // "switch to BC-Y350 from BC-X200"
    ['change', new RegExp(`\\b(?:chang|switch|migrat|mov)\\w*\\s(?:over\\s+)?to\\s${SHORT}${nw}${SHORT}\\sfrom\\s${SHORT}${cur}`, 'i')],
    // "Replace O-ring 10045678 with 10045912": digits only, so both sides must be there
    ['replace', /\b(?:replac|swap|substitut|chang)\w*\s[^\n;.]{0,40}?\b(?<cur>\d{6,14})\s+(?:with|by|for|to)\s+[^\n;.]{0,25}?\b(?<nw>\d{6,14})\b(?!\s*(?:pcs|pieces|units|ea)\b)/i],
    ['supersede', /\b(?<cur>\d{6,14})\s+(?:(?:is|was|will\s+be|to\s+be)\s+)?(?:replaced|superseded)\s+(?:by|with)\s+(?<nw>\d{6,14})\b(?!\s*(?:pcs|pieces|units|ea)\b)/i],
    // "BC-X200 -> BC-Y350", "=>", "→", "⇒", "➔"
    ['replace', new RegExp(`${cur}\\s*${ARROWS}\\s*${nw}`, 'i')],
    // "BC-Y350 replaces / supersedes BC-X200"
    ['supersede', new RegExp(`${nw}${SHORT}\\s(?:supersedes|replaces|(?:will|shall|to)\\s+(?:supersede|replace))\\s${SHORT}${cur}`, 'i')],
    // "BC-X200 is replaced / superseded by BC-Y350"
    ['supersede', new RegExp(`${cur}${SHORT}\\s(?:is\\s+|will\\s+be\\s+|to\\s+be\\s+|shall\\s+be\\s+)?(?:replaced|superseded|substituted)\\s+(?:by|with)\\s${SHORT}${nw}`, 'i')],
    // "supersede BC-X200 by/with BC-Y350"
    ['supersede', new RegExp(`\\bsupersed\\w*\\s${GAP}${cur}${SHORT}\\s(?:by|with)\\s${SHORT}${nw}`, 'i')],
    // "replace BC-X200 with/by BC-Y350"
    ['replace', new RegExp(`\\breplac\\w*\\s${GAP}${cur}${SHORT}\\s(?:with|by|for)\\s${SHORT}${nw}`, 'i')],
    // "substitute BC-X200 with BC-Y350"
    ['substitute', new RegExp(`\\bsubstitut\\w*\\s${GAP}${cur}${SHORT}\\s(?:with|by)\\s${SHORT}${nw}`, 'i')],
    // "substitute BC-Y350 for BC-X200"
    ['substitute', new RegExp(`\\bsubstitut\\w*\\s${GAP}${nw}${SHORT}\\sfor\\s${SHORT}${cur}`, 'i')],
    // "swap BC-X200 for/with BC-Y350"
    ['replace', new RegExp(`\\bswap\\w*\\s${GAP}${cur}${SHORT}\\s(?:for|with|to)\\s${SHORT}${nw}`, 'i')],
    // "from BC-X200 to BC-Y350"
    ['change', new RegExp(`\\bfrom\\s${SHORT}${cur}${SHORT}\\sto\\s${SHORT}${nw}`, 'i')],
    // "change / upgrade / switch / migrate BC-X200 to BC-Y350"
    ['change', new RegExp(`\\b(?:chang|upgrad|switch|migrat|mov|convert|updat|revis)\\w*\\s${GAP}${cur}${SHORT}\\s(?:to|with|for|into)\\s${SHORT}${nw}`, 'i')],
    // bare "BC-X200 to BC-Y350"
    ['change', new RegExp(`${cur}\\s+to\\s+${nw}`, 'i')],
  ];
}

const LABELED_CUR = '(?:current|old|existing|original|present|outgoing)';
const LABELED_NEW = '(?:proposed|new|replacement|target|incoming)';
const LABEL_TAIL = '\\s*(?:part(?:\\s*(?:no\\.?|number|#))?|p\\/n|pn|component|item)\\s*[:#=\\-\\u2013]?\\s*';

/**
 * Parse the intended change: which part is being replaced by which.
 * Understands "replace X with Y", "X -> Y" / "X → Y" / "X => Y", "X to Y", "from X to Y",
 * "Current part: X / Proposed part: Y", "supersede X by Y", "Y supersedes X", "substitute Y for X",
 * "remove X" and "add Y"; falls back to order of appearance.
 * @param {unknown} text
 * @param {string|RegExp} [pattern]
 * @param {string[]} [excludeKeys] extension: same semantics as extractParts
 * @returns {{currentPart: string|null, proposedPart: string|null, verb: string|null}}
 */
export function parseChangeIntent(text, pattern, excludeKeys = []) {
  const found = parseIntent(text, pattern, excludeKeys);
  if (found.currentPart || found.proposedPart) return found;
  // People also type part numbers in lower case ("bc-x200"). Only tried when nothing else was found.
  const lower = str(text).replace(/\b[a-z]{1,6}-[a-z]{0,2}\d{2,}[a-z0-9]*(?:-[a-z0-9]+)*\b/g, (m) => m.toUpperCase());
  return lower === str(text) ? found : parseIntent(lower, pattern, excludeKeys);
}

/** "Successor is BC-Y350", "use BC-Y350 instead": the replacement named in a sentence of its own. */
function namedSuccessor(t, P, current, ok) {
  const res = [
    new RegExp(`\\b(?:successor|replacement|substitute|alternative)\\b(?:\\s+(?:part|is|will\\s+be|p\\/n))*\\s*[:=]?\\s*(?<nw>${P})`, 'i'),
    new RegExp(`\\b(?:use|go\\s+with|switch\\s+to|move\\s+to)\\s(?<nw>${P})`, 'i'),
  ];
  for (const re of res) {
    const tok = re.exec(t)?.groups?.nw;
    if (tok && ok(tok) && tok.toUpperCase() !== current) return tok.toUpperCase();
  }
  return null;
}

function parseIntent(text, pattern, excludeKeys) {
  const none = { currentPart: null, proposedPart: null, verb: null };
  const base = withFasteners(patternSource(pattern));
  const excluded = buildExcludedSet(excludeKeys);
  const t = joinSpaced(stripNonPartText(str(text)), base, excluded);
  if (!t.trim()) return none;
  const P = `(?:${JOINED}|${base})`;
  const found = phraseIntent(t, P, excluded) || looseIntent(t, P, excluded) || none;
  return { ...found, currentPart: unjoin(found.currentPart), proposedPart: unjoin(found.proposedPart) };
}

const partCheck = (excluded) => (tok) => !!tok && !isExcludedToken(tok.toUpperCase(), excluded);

/** A change that the text states outright: labelled fields or a phrase such as "replace X with Y". */
function phraseIntent(t, P, excluded, ok = partCheck(excluded)) {
  // 1. labelled fields: "Current part: X" + "Proposed part: Y"
  const curLab = new RegExp(`\\b${LABELED_CUR}${LABEL_TAIL}(?<cur>${P})`, 'i').exec(t);
  const newLab = new RegExp(`\\b${LABELED_NEW}${LABEL_TAIL}(?<nw>${P})`, 'i').exec(t);
  if (curLab && ok(curLab.groups.cur)) {
    const cur = curLab.groups.cur.toUpperCase();
    const nwTok = newLab && ok(newLab.groups.nw) ? newLab.groups.nw.toUpperCase() : null;
    if (nwTok !== cur) return { currentPart: cur, proposedPart: nwTok, verb: nwTok ? 'replace' : 'modify' };
  }

  // 2. phrase rules
  for (const [verb, re] of intentRules(P)) {
    const m = re.exec(t);
    if (!m || !m.groups) continue;
    const { cur, nw } = m.groups;
    if (ok(cur) && ok(nw) && cur.toUpperCase() !== nw.toUpperCase()) {
      return { currentPart: cur.toUpperCase(), proposedPart: nw.toUpperCase(), verb };
    }
  }

  return null;
}

/** Removal, addition, or else the order in which the parts appear. */
function looseIntent(t, P, excluded) {
  const ok = partCheck(excluded);
  const parts = tokensOf(t, P, excluded);

  // 3. removal / addition
  const rm = new RegExp(`\\b(?:remov|delet|obsolet|discontinu|eliminat|retir|phas\\w*[\\s-]?out)\\w*[ \\t]${GAP}(?<cur>${P})`, 'i').exec(t);
  if (rm && ok(rm.groups.cur)) {
    const cur = rm.groups.cur.toUpperCase();
    const next = namedSuccessor(t, P, cur, ok);
    return { currentPart: cur, proposedPart: next, verb: next ? 'replace' : 'remove' };
  }
  const add = new RegExp(`\\b(?:add|introduc|insert)\\w*\\s${GAP}(?<nw>${P})`, 'i').exec(t);
  if (add && ok(add.groups.nw) && parts.length <= 1) return { currentPart: null, proposedPart: add.groups.nw.toUpperCase(), verb: 'add' };

  // 4. fallback on order of appearance
  if (parts.length >= 2) return { currentPart: parts[0], proposedPart: parts[1], verb: 'change' };
  if (parts.length === 1) return { currentPart: parts[0], proposedPart: null, verb: 'modify' };
  return null;
}

// ---------------------------------------------------------------- ratings and dimensions

const SPEC_RE = /(?<![\w.,-])[±+-]?\d+(?:[.,]\d+)*\s?(?:(?:[kmµu]?A|[km]?V|[kmM]?W|[km]?Ah|[km]?Wh|[kmM]?Ω|[kM]?ohms?|mm|cm|µm|um|mils?|inch(?:es)?|k?N·?m|k?N|[kM]Pa|bar|psi|[kMG]?Hz|kg|mg|lbs?)(?![A-Za-z0-9])|°\s?[CF]|%)|\b[1-8]\d{3}-T\d{1,4}\b/g;

/**
 * Ratings, dimensions, tolerances and alloys stated in a change, in order ("40A", "60A", "+1.2mm", "6061-T6").
 * Part of the change revision: editing "60 A" to "20 A" after sign-off is a different change.
 * @param {unknown} text
 * @returns {string[]}
 */
export function extractSpecs(text) {
  return (str(text).match(SPEC_RE) || []).slice(0, 200).map((s) => s.replace(/\s+/g, ''));
}

// ---------------------------------------------------------------- materials

const MATERIAL =
  '(?:EPDM|H?NBR|FKM|FFKM|Viton|silicone|neoprene|PTFE|Delrin|POM|PEEK|nylon|PA\\s?66|PA\\s?6|ABS|polycarbonate|polypropylene|PVC|LFP|LiFePO4|NMC|NCA|LCO|LTO|SAC\\s?305|SnPb|tin|gold|cadmium|zinc|nickel|silver|chrom(?:e|ium)|copper|brass|bronze|titanium|alumini?um|(?:3(?:03|04|16|21)L?|4(?:10|30|40)C?|17-4\\s?PH)(?:\\s+(?:stainless|SS|steel))|3(?:04|16)L|(?:stainless|carbon|mild|galvani[sz]ed)\\s+steel)';
const MATERIAL_RE = new RegExp(`(?<![\\w-])${MATERIAL}(?![\\w-])`, 'gi');
const MATERIAL_SWAP_RE = new RegExp(`(?<![\\w-])(${MATERIAL})(?![\\w-])[^\\n.;]{0,25}?(?:\\b(?:to|with|by)\\b|->|=>|→)[^\\n.;]{0,20}?(?<![\\w-])(${MATERIAL})(?![\\w-])`, 'gi');
const normMaterial = (s) => s.toLowerCase().replace(/\s+/g, ' ');

/**
 * Materials, platings and chemistries named in a change, unique and sorted. Part of the change revision:
 * "gold plating" edited to "cadmium plating" after sign-off is a different change.
 * @param {unknown} text
 * @returns {string[]}
 */
export function extractMaterials(text) {
  return uniq((str(text).match(MATERIAL_RE) || []).map(normMaterial)).sort();
}

/** "from EPDM to NBR", "316L to 304 stainless", "LFP -> NMC". */
function swapsMaterial(t) {
  return [...t.matchAll(MATERIAL_SWAP_RE)].some((m) => normMaterial(m[1]) !== normMaterial(m[2]));
}

// ---------------------------------------------------------------- FFF

const NEGATION_BEFORE = /(?:\bsame|\bidentical|\bunchanged|\bno\s+change\s+(?:to|in)|\bnot\s+(?:affect\w*|chang\w*)|\bwithout\s+(?:changing|affecting|any\s+change\s+(?:to|in))|\bequivalent|\bmatching|\bretain\w*|\bkeep\w*|\bno\s+impact\s+(?:on|to))[^.;\n]{0,25}$/i;
const NEGATION_AFTER = /^[^.;\n]{0,20}?(?:\bunchanged|\bis\s+(?:identical|the\s+same|unchanged|equivalent)|\bremains?\b|\bnot\s+affected|\bno\s+change)/i;

function hasUnnegated(text, re) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let m;
  while ((m = g.exec(text)) !== null) {
    if (m[0].length === 0) {
      g.lastIndex++;
      continue;
    }
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (!NEGATION_BEFORE.test(before) && !NEGATION_AFTER.test(after)) return true;
  }
  return false;
}

const FORM_RE = /\b(?:dimension\w*|footprint|envelope|outline|shape|geometry|size|weight|mass|housing|colou?r|finish|appearance|height|width|length|thickness|pinout|pin-out)\b/i;
const FIT_RE = /\b(?:footprint|pinout|pin-out|pin\s+assignment|mating|interface|mounting|hole\s+pattern|bolt\s+pattern|keying|thread|tolerance|clearance|dimension\w*|connector\s+(?:type|family|series)|harness\s+length)\b/i;
const FUNCTION_RE = /\b(?:rating|rated|current|ampacity|voltage|material|alloy|performance|capacity|resistance|impedance|temperature\s+range|efficiency|torque\s+(?:spec|value|limit)|firmware|software|function(?:al|ality)?|output|power|strength|durability|ip\s?\d{2})\b/i;
/** "Drop-in replacement" vouches for form and fit only, never for function (rating, voltage...). */
const DROP_IN_RE = /\bdrop[\s-]?in\s+replacement\b/i;
const NO_FFF_RE = /(?:\bno\s+(?:change|impact)\s+(?:to|on|in)\s+(?:form|fff)\b|\bform[\s,/-]+fit[\s,/-]+(?:and\s+|&\s+)?function\s+(?:unchanged|equivalent|identical|not\s+affected)|\bfff[\s-]+(?:equivalent|unchanged|neutral)\b|\btypo\b|\bspelling\b|\beditorial\b)/i;

/**
 * Heuristic Form/Fit/Function impact hints.
 * dimension/footprint/pinout -> form/fit; rating/current/voltage/material/performance -> function.
 * Negations such as "same footprint" or "form, fit and function unchanged" are honoured.
 * @param {unknown} text
 * @returns {{form:boolean, fit:boolean, function:boolean}}
 */
export function detectFffHints(text) {
  const t = str(text);
  const res = { form: false, fit: false, function: false };
  if (!t.trim()) return res;
  if (NO_FFF_RE.test(t) && !/\bnot\s+(?:a\s+)?drop[\s-]?in\b/i.test(t) &&
      !/\b(?:different|new|larger|smaller|changed)\s+(?:footprint|pinout|dimensions?)\b/i.test(t)) {
    return res;
  }
  const dropIn = DROP_IN_RE.test(t) && !/\bnot\s+(?:a\s+)?drop[\s-]?in\b/i.test(t);
  res.form = !dropIn && hasUnnegated(t, FORM_RE);
  res.fit = !dropIn && hasUnnegated(t, FIT_RE);
  // A different material, plating or cell chemistry changes behaviour even when the text doesn't say so.
  res.function = hasUnnegated(t, FUNCTION_RE) || swapsMaterial(t);
  return res;
}

// ---------------------------------------------------------------- document kind

/**
 * Classify a Confluence document by title and labels.
 * @param {unknown} title
 * @param {Array<string|{name:string}>} [labels]
 * @returns {'sop'|'work-instruction'|'bom'|'test-procedure'|'spec'|'drawing'|'other'}
 */
export function classifyDocKind(title, labels = []) {
  const ls = arr(labels).map((l) => str(l && typeof l === 'object' ? l.name : l).toLowerCase());
  const has = (...names) => ls.some((l) => names.includes(l));
  if (has('sop', 'standard-operating-procedure')) return 'sop';
  if (has('work-instruction', 'wi')) return 'work-instruction';
  if (has('bom', 'bill-of-materials')) return 'bom';
  if (has('test-procedure', 'test', 'inspection')) return 'test-procedure';
  if (has('spec', 'specification', 'datasheet')) return 'spec';
  if (has('drawing', 'dwg')) return 'drawing';

  const t = str(title);
  if (/\bSOP\b|standard\s+operating\s+procedure/i.test(t)) return 'sop';
  if (/^\s*WI\b|\bWI[-_]\w|work\s+instruction/i.test(t)) return 'work-instruction';
  if (/\bBOM\b|bill\s+of\s+materials?|parts\s+list/i.test(t)) return 'bom';
  if (/\btest\b|\btesting\b|inspection|\bEOL\b|end[\s-]of[\s-]line|\bTP[-_]\d|validation\s+protocol|qualification/i.test(t)) return 'test-procedure';
  if (/\bspec\b|specification|datasheet|data\s+sheet/i.test(t)) return 'spec';
  if (/drawing|\bDWG\b|schematic/i.test(t)) return 'drawing';
  if (/assembly|procedure|process\s+sheet/i.test(t)) return 'sop';
  return 'other';
}

// ---------------------------------------------------------------- profile inference

const CHANGE_TYPE_RULES = {
  supplier: {
    strong: [/\b(?:change|switch|transfer|move|new|alternate|alternative|second|dual|additional)\s+(?:of\s+)?(?:supplier|vendor|source|manufacturer)\b/i, /\bre-?sourc/i, /\b(?:supplier|vendor|source)\s+(?:change|switch|transfer|qualification)\b/i, /\bsecond[\s-]source/i, /\bend[\s-]of[\s-]life\b|\bEOL\s+notice|\bobsolescence/i],
    weak: [/\bsupplier\b/i, /\bvendor\b/i, /\bsourc(?:e|ing)\b/i, /\bmanufacturer\b/i],
  },
  material: {
    strong: [/\bmaterial\s+(?:change|substitution)\b/i, /\b(?:change|switch)\s+(?:the\s+)?(?:material|alloy|resin|plating)\b/i],
    weak: [/\bmaterial\b/i, /\balloy\b/i, /\bplating\b/i, /\bresin\b/i, /\bpolymer\b/i, /\bcoating\b/i, /\bsteel\b|\balumin(?:i)?um\b|\bcopper\b/i],
  },
  process: {
    strong: [/\bprocess\s+change\b/i, /\b(?:change|update)\s+(?:the\s+)?(?:process|torque|cure|tooling|fixture)\b/i],
    weak: [/\bprocess\b/i, /\btorque\b/i, /\bcur(?:e|ing)\b/i, /\btooling\b/i, /\bfixture\b/i, /\bjig\b/i, /\boven\b|\breflow\b|\bweld/i, /\bcycle\s+time\b/i],
  },
  documentation: {
    strong: [/\bdocumentation[\s-]only\b/i, /\btypo\b/i, /\bdrawing\s+(?:correction|update|error)\b/i, /\bclerical\b|\beditorial\b/i],
    weak: [/\bdocument(?:ation)?\b/i, /\bdrawing\b/i, /\bspelling\b/i],
  },
  labeling: {
    strong: [/\blabel(?:l?ing)?\s+change\b/i, /\b(?:update|change)\s+(?:the\s+)?(?:label|IFU|marking)/i],
    weak: [/\blabel(?:s|l?ing)?\b/i, /\bIFU\b/, /\bmarking\b/i, /\binstructions\s+for\s+use\b/i, /\bnameplate\b/i, /\bUDI\b/],
  },
  software: {
    strong: [/\bfirmware\s+(?:update|change|release|version)\b/i, /\bsoftware\s+(?:update|change|release)\b/i],
    weak: [/\bfirmware\b/i, /\bsoftware\b/i, /\bbootloader\b/i, /\bcalibration\s+table\b/i],
  },
  design: {
    strong: [/\bredesign\b/i, /\bdesign\s+change\b/i, /\b(?:new|different)\s+(?:footprint|pinout|geometry)\b/i],
    weak: [/\bconnector\b/i, /\bfootprint\b/i, /\bpinout\b/i, /\bgeometry\b/i, /\bdimension/i, /\brating\b/i, /\bPCBA?\b/i, /\bhousing\b/i, /\benclosure\b/i],
  },
};
const CHANGE_TYPE_PRIORITY = ['supplier', 'material', 'process', 'documentation', 'labeling', 'software', 'design'];

/**
 * Infer the change type from free text using weighted keyword evidence (strong phrases 3 points, keywords 1).
 * supplier/vendor/source -> supplier; material/alloy/plating/resin -> material; process/torque/cure/tooling/fixture
 * -> process; drawing/typo/document -> documentation; label/IFU/marking -> labeling; firmware -> software; else design.
 * @param {unknown} text
 * @returns {'design'|'material'|'supplier'|'process'|'documentation'|'labeling'|'software'}
 */
export function inferChangeType(text) {
  const t = str(text);
  let best = 'design';
  let bestScore = 0;
  for (const type of CHANGE_TYPE_PRIORITY) {
    const rule = CHANGE_TYPE_RULES[type];
    let score = 0;
    for (const re of rule.strong) if (re.test(t)) score += 3;
    for (const re of rule.weak) if (re.test(t)) score += 1;
    if (score > bestScore) {
      best = type;
      bestScore = score;
    }
  }
  return best;
}

const FRAMEWORK_RULES = [
  ['ISO9001', /\bISO\s?-?9001\b/i],
  ['ISO13485', /\bISO\s?-?13485\b|\bmedical\s+device\b/i],
  ['QMSR', /\bQMSR\b|\b21\s?CFR\s?(?:part\s?)?820\b|\bFDA\b/i],
  ['AS9100', /\bAS\s?-?9100\w*\b|\bAS\s?-?9102\b|\baerospace\b/i],
  ['IATF16949', /\bIATF\s?-?16949\b|\bIATF\b|\bPPAP\b|\bautomotive\b/i],
];

const LOCATION_ALIASES = [
  ['stores', '(?:stores?|stock(?:room)?|warehouse|on[\\s-]hand)'],
  ['wip', '(?:WIP|work[\\s-]in[\\s-](?:progress|process)|line[\\s-]side)'],
  ['finished-goods', '(?:finished[\\s-]goods|FG|finished\\s+units)'],
  ['supplier', '(?:supplier|vendor|in[\\s-]transit|on\\s+order)'],
  ['field', '(?:field|installed\\s+base|in[\\s-]service|fleet)'],
];
const LOCATION_ORDER = ['stores', 'wip', 'finished-goods', 'supplier', 'field'];

function parseInventory(text) {
  const found = {};
  for (const line of str(text).split(/\n|;/)) {
    for (const [loc, src] of LOCATION_ALIASES) {
      if (found[loc] !== undefined) continue;
      // "Stores: 1,200" | "WIP - 300 pcs"
      const a = new RegExp(`\\b${src}\\s*(?:stock|qty|quantity|inventory)?\\s*[:=\\-\\u2013]\\s*~?\\s*(\\d[\\d,]*)`, 'i').exec(line);
      // "1,200 pcs in stores" | "4,300 units in the field"
      const b = new RegExp(`(\\d[\\d,]*)\\s*(?:pcs|pieces|units|ea|parts|connectors|packs|scooters|vehicles)?\\s+(?:in|at|on|with)\\s+(?:the\\s+)?${src}\\b`, 'i').exec(line);
      const m = a || b;
      if (m) {
        const qty = Number(m[1].replace(/,/g, ''));
        if (Number.isFinite(qty)) found[loc] = qty;
      }
    }
  }
  return LOCATION_ORDER.filter((l) => found[l] !== undefined).map((location) => ({ location, qty: found[location] }));
}

function parseEffectivity(text, interchangeable) {
  const t = str(text);
  const lab = /\beffectivity\s*[:=\-–]?\s*([^\n]{0,80})/i.exec(t);
  if (lab) {
    const scope = lab[1];
    if (/\bimmediate|\bretrofit|\bstop[\s-]ship/i.test(scope)) return { type: 'immediate', value: null };
    if (/\buse[\s-]?up/i.test(scope)) return { type: 'use-up', value: null };
    const serial = /\b(?:serial(?:\s*(?:number|no\.?|#))?|S\/?N)\s*(?:from|starting(?:\s+at)?|>=|≥|:|#)?\s*([A-Z0-9][A-Z0-9-]{2,})/i.exec(scope);
    if (serial) return { type: 'serial', value: serial[1].toUpperCase() };
    const lot = /\b(?:lot|batch)\s*(?:number|no\.?|#)?\s*(?:from|:)?\s*([A-Z0-9][A-Z0-9-]{1,})/i.exec(scope);
    if (lot) return { type: 'lot', value: lot[1].toUpperCase() };
    const date = /\b(20\d\d-[01]\d-[0-3]\d)\b/.exec(scope);
    if (date) return { type: 'date', value: date[1] };
  }
  if (/\b(?:effective\s+)?immediately\b|\bimmediate\s+(?:effectivity|cut[\s-]?in|implementation)|\bstop[\s-]ship\b|\bretrofit\b/i.test(t)) return { type: 'immediate', value: null };
  if (/\buse[\s-]?up\b|\bexhaust\s+(?:existing\s+)?stock\b/i.test(t)) return { type: 'use-up', value: null };
  const sTxt = /\b(?:from|starting(?:\s+at)?|effective\s+(?:at|from))\s+serial\s*(?:number|no\.?|#)?\s*([A-Z0-9][A-Z0-9-]{2,})/i.exec(t);
  if (sTxt) return { type: 'serial', value: sTxt[1].toUpperCase() };
  const lTxt = /\b(?:from|starting(?:\s+at)?|effective\s+(?:at|from))\s+(?:lot|batch)\s*(?:number|no\.?|#)?\s*([A-Z0-9][A-Z0-9-]{1,})/i.exec(t);
  if (lTxt) return { type: 'lot', value: lTxt[1].toUpperCase() };
  const dTxt = /\beffective\s+(?:from\s+|on\s+|date\s*:?\s*)?(20\d\d-[01]\d-[0-3]\d)\b/i.exec(t);
  if (dTxt) return { type: 'date', value: dTxt[1] };
  return interchangeable === true ? { type: 'use-up', value: null } : { type: 'date', value: null };
}

// End products first (a "Scooter" beats a "battery pack" sub-assembly), then sub-assemblies.
const PRODUCT_NOUN_TIERS = [
  'scooter|e-?bike|bike|vehicle|drone|robot|device|pump|monitor|machine|charger|platform|system',
  'battery\\s+pack|pack|controller|unit|module|inverter|motor|kit',
];

function parseProductLine(text) {
  const t = str(text);
  const lab = /\b(?:product(?:\s*line)?|model|platform)\s*[:=]\s*([^\n,;]{2,60})/i.exec(t);
  if (lab) return lab[1].trim().replace(/[.\s]+$/, '');
  for (const nouns of PRODUCT_NOUN_TIERS) {
    const m = new RegExp(`\\b([A-Z]{1,5}-?\\d{2,5}[A-Z]?)\\s+(${nouns})\\b`, 'i').exec(t);
    if (m) {
      const noun = m[2].toLowerCase().replace(/\s+/g, ' ');
      return `${m[1].toUpperCase()} ${noun.charAt(0).toUpperCase()}${noun.slice(1)}`;
    }
  }
  return null;
}

function parseReason(text) {
  const t = str(text);
  const lab = /\b(?:reason(?:\s+for\s+change)?|justification|rationale)\s*[:=]\s*([^\n]{3,300})/i.exec(t);
  if (lab) return lab[1].trim();
  const m = /\b(?:because|due\s+to|to\s+address|in\s+order\s+to|driven\s+by)\s+[^.\n]{3,240}/i.exec(t);
  return m ? m[0].trim() : '';
}

/**
 * Infer an EcoProfile from an issue's summary/description/labels (the fallback when no stored profile exists).
 * @param {{key?:string, summary?:string, description?:string|object, labels?:string[]}} issue description may be ADF
 * @param {object} [config] merged config (partNumberPattern, frameworks)
 * @returns {object} EcoProfile with source 'inferred'
 */
export function inferProfile(issue, config) {
  const i = obj(issue);
  const cfg = obj(config);
  const key = str(i.key).trim() || null;
  const summary = str(i.summary).trim();
  const description = i.description && typeof i.description === 'object' ? adfToText(i.description) : str(i.description);
  const labels = arr(i.labels).map((l) => str(l).toLowerCase());
  const text = [summary, description].filter(Boolean).join('\n');
  const pattern = cfg.partNumberPattern || DEFAULT_CONFIG.partNumberPattern;

  const productLine = parseProductLine(text);
  const exclude = [];
  if (key) {
    exclude.push(key);
    const proj = /^([A-Z][A-Z0-9_]*)-\d+$/i.exec(key);
    if (proj) exclude.push(`PROJECT:${proj[1].toUpperCase()}`);
  }
  if (productLine) {
    const code = /^[A-Z]{1,5}-?\d{2,5}[A-Z]?/i.exec(productLine);
    if (code) exclude.push(code[0].toUpperCase());
  }
  const intent = parseChangeIntent(text, pattern, exclude);
  const allParts = extractParts(text, pattern, exclude);
  const additionalParts = allParts.filter((p) => p !== intent.currentPart && p !== intent.proposedPart);

  const changeType = labels.includes('documentation-only') ? 'documentation' : inferChangeType(text);
  let fff = detectFffHints(text);
  if (changeType === 'documentation' || changeType === 'labeling') fff = { form: false, fit: false, function: false };

  let interchangeable = null;
  if (/\bnon[\s-]?interchangeable\b|\bnot\s+(?:fully\s+)?interchangeable\b|\bnot\s+(?:backwards?\s+)?compatible\b|\bnot\s+a\s+drop[\s-]?in\b|\bno\s+longer\s+interchangeable\b/i.test(text)) interchangeable = false;
  else if (/\binterchangeable\b|\bdrop[\s-]?in\b|\bbackwards?\s+compatible\b/i.test(text)) interchangeable = true;
  else if (fff.fit || fff.form) interchangeable = false;
  else if (changeType === 'documentation') interchangeable = true;

  const signals = detectSafetySignals(text);
  const safetyCritical =
    labels.some((l) => ['safety-critical', 'safety', 'ctq'].includes(l)) ||
    signals.some((s) => ['safety-critical', 'critical-to-quality', 'high voltage', 'thermal runaway', 'UL/IEC 62133'].includes(s));

  const detected = FRAMEWORK_RULES.filter(([, re]) => re.test(text)).map(([f]) => f);
  const fromLabels = labels.map(normaliseFramework).filter(Boolean);
  const fromConfig = arr(cfg.frameworks).map(normaliseFramework).filter(Boolean);
  const all = new Set([...fromConfig, ...detected, ...fromLabels]);
  const regulatoryFrameworks = KNOWN_FRAMEWORKS.filter((f) => all.has(f));
  const regulated =
    regulatoryFrameworks.some((f) => f !== 'ISO9001') || labels.includes('regulated') || /\bregulated\s+(?:product|device)\b/i.test(text);

  return {
    ecoKey: key,
    title: summary,
    currentPart: intent.currentPart,
    proposedPart: intent.proposedPart,
    additionalParts,
    description,
    productLine,
    changeType,
    fff,
    interchangeable,
    safetyCritical,
    regulated,
    regulatoryFrameworks,
    effectivity: parseEffectivity(text, interchangeable),
    inventory: parseInventory(text),
    reason: parseReason(text),
    source: 'inferred',
  };
}

/**
 * Normalise any (possibly partial or user-edited) profile into a complete EcoProfile. Never throws.
 * Extension: used by the other domain functions so they tolerate missing fields.
 * @param {object} profile
 * @returns {object} EcoProfile
 */
export function normalizeProfile(profile) {
  const p = obj(profile);
  const fff = obj(p.fff);
  const eff = obj(p.effectivity);
  const types = ['design', 'material', 'supplier', 'process', 'documentation', 'labeling', 'software'];
  const effTypes = ['immediate', 'date', 'serial', 'lot', 'use-up'];
  const up = (v) => (str(v).trim() ? str(v).trim().toUpperCase() : null);
  const fw = arr(p.regulatoryFrameworks).map(normaliseFramework);
  return {
    ecoKey: str(p.ecoKey).trim() || null,
    title: str(p.title),
    currentPart: up(p.currentPart),
    proposedPart: up(p.proposedPart),
    additionalParts: uniq(arr(p.additionalParts).map(up).filter(Boolean)),
    description: str(p.description),
    productLine: str(p.productLine).trim() || null,
    changeType: types.includes(p.changeType) ? p.changeType : 'design',
    fff: { form: fff.form === true, fit: fff.fit === true, function: fff.function === true },
    interchangeable: p.interchangeable === true ? true : p.interchangeable === false ? false : null,
    safetyCritical: p.safetyCritical === true,
    regulated: p.regulated === true,
    regulatoryFrameworks: KNOWN_FRAMEWORKS.filter((f) => fw.includes(f)),
    effectivity: { type: effTypes.includes(eff.type) ? eff.type : 'date', value: str(eff.value).trim() || null },
    inventory: arr(p.inventory)
      .filter((x) => x && LOCATION_ORDER.includes(x.location))
      .map((x) => ({ location: x.location, qty: Math.max(0, Number(x.qty) || 0) })),
    reason: str(p.reason),
    source: p.source === 'inferred' ? 'inferred' : 'profile',
  };
}
