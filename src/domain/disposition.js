/**
 * Inventory disposition per stock location and effectivity advice.
 */
import { normalizeProfile } from './extract.js';
import { obj } from './util.js';

const LOCATIONS = ['stores', 'wip', 'finished-goods', 'supplier', 'field'];
const LOCATION_LABELS = { stores: 'Stores', wip: 'WIP', 'finished-goods': 'Finished goods', supplier: 'Supplier stock', field: 'Field' };

/** Human labels for stock locations. */
export const STOCK_LOCATION_LABELS = Object.freeze({ ...LOCATION_LABELS });

function policy(mode, loc, cur, nw) {
  switch (mode) {
    case 'safety':
      return {
        stores: ['scrap', `Quarantine and scrap ${cur} stock; a safety-critical part may not be used once the change is approved.`],
        wip: ['scrap', `Stop the line, remove ${cur} from WIP and scrap it; rework is only acceptable with a documented safety concession.`],
        'finished-goods': ['rework', `Hold shipments; rework finished units to ${nw} and re-run the end-of-line test before release.`],
        supplier: ['return-to-vendor', `Cancel or return open supplier stock of ${cur}; place orders for ${nw}.`],
        field: ['rework', 'Field retrofit: run a safety assessment and plan a retrofit/recall campaign by serial range; notify customers as required.'],
      }[loc];
    case 'non-interchangeable':
      return {
        stores: ['scrap', `${cur} cannot be used in the new configuration; scrap (or return to vendor if the supplier accepts) once remaining old-configuration builds are covered.`],
        wip: ['rework', `Rework WIP to ${nw} at the cut-in point, or complete in the old configuration and record the as-built configuration.`],
        'finished-goods': ['use-as-is', 'Completed units are a consistent, approved configuration; ship as-is and record serials.'],
        supplier: ['return-to-vendor', `Return or cancel supplier stock and open orders of ${cur}; re-place orders for ${nw}.`],
        field: ['use-as-is', 'Units in the field remain conforming to their build configuration; no retrofit required. Spares must stay available.'],
      }[loc];
    case 'cautious':
      return {
        stores: ['use-up', `Interchangeable but elevated risk: inspect and use up ${cur} stock before cut-in to ${nw}.`],
        wip: ['use-as-is', 'Complete WIP as-is; parts are interchangeable.'],
        'finished-goods': ['use-as-is', 'Ship as-is; parts are interchangeable.'],
        supplier: ['return-to-vendor', `Stop further deliveries of ${cur}; return uncommitted supplier stock.`],
        field: ['use-as-is', 'No field action required; parts are interchangeable.'],
      }[loc];
    default:
      return {
        stores: ['use-up', `Use up ${cur} stock, then cut in ${nw}.`],
        wip: ['use-as-is', 'Complete WIP as-is; parts are interchangeable.'],
        'finished-goods': ['use-as-is', 'Ship as-is; parts are interchangeable.'],
        supplier: ['use-up', `Consume committed supplier stock of ${cur}; switch future orders to ${nw}.`],
        field: ['use-as-is', 'No field action required.'],
      }[loc];
  }
}

function effectivityAdvice(p, mode, band) {
  const { type, value } = p.effectivity;
  const nw = p.proposedPart || 'the new configuration';
  const cur = p.currentPart || 'the current part';
  const field = p.inventory.filter((x) => x.location === 'field').reduce((s, x) => s + x.qty, 0);
  const parts = [];
  switch (type) {
    case 'immediate':
      parts.push(`Immediate effectivity: stop using ${cur} now, quarantine stock and WIP, and cut in ${nw} on the next build.`);
      if (field > 0 && mode === 'safety') parts.push(`${field.toLocaleString('en-US')} field units require a retrofit decision.`);
      break;
    case 'date':
      parts.push(value ? `Date effectivity from ${value}: plan stock run-down and supplier deliveries to meet the cut-in date.` : 'Date effectivity: set a cut-in date aligned with stock run-down and supplier lead time for ' + nw + '.');
      break;
    case 'serial':
      parts.push(`Serial effectivity${value ? ` from ${value}` : ''}: record as-built configuration by serial so service can identify which units carry ${nw}.`);
      break;
    case 'lot':
      parts.push(`Lot effectivity${value ? ` from lot ${value}` : ''}: keep lot traceability so mixed lots are never combined in one build.`);
      break;
    case 'use-up':
      if (mode === 'safety' || mode === 'non-interchangeable') {
        parts.push(`Use-up effectivity is not appropriate: ${mode === 'safety' ? 'the item is safety-critical' : 'the parts are not interchangeable'}. Use date or serial effectivity instead.`);
      } else {
        parts.push(`Use-up effectivity: consume existing ${cur} stock, then switch to ${nw}.`);
      }
      break;
    default:
      break;
  }
  if (mode === 'safety' && type !== 'immediate') parts.push('Safety-critical change: consider immediate effectivity.');
  if (band === 'critical' && mode !== 'safety') parts.push('Risk is critical: confirm effectivity with the change board before release.');
  return parts.join(' ');
}

/**
 * Recommend disposition for each stock location and advise on effectivity.
 * Interchangeable and low/medium risk -> use-up / use-as-is; not interchangeable (or unknown) -> scrap or RTV for stock,
 * rework for WIP; safety-critical (Class I) -> scrap, plus field retrofit advice.
 * When the profile has no inventory, every standard location is listed with qty 0 so the policy is still visible.
 * @param {object} profile EcoProfile
 * @param {object} classification result of classifyChange
 * @param {object} risk result of scoreRisk
 * @returns {{effectivity:{type:string,value:string|null,advice:string}, items:Array<{location:string,qty:number,recommendation:string,rationale:string}>}}
 */
export function recommendDisposition(profile, classification, risk) {
  const p = normalizeProfile(profile);
  const c = obj(classification);
  const band = obj(risk).band || 'low';
  const cur = p.currentPart || 'the current part';
  const nw = p.proposedPart || 'the new part';

  let mode;
  if (p.safetyCritical && (c.changeClass === 'I' || p.interchangeable === false)) mode = 'safety';
  else if (p.interchangeable === false || (p.interchangeable === null && c.changeClass === 'I')) mode = 'non-interchangeable';
  else if (p.interchangeable === true && (band === 'high' || band === 'critical')) mode = 'cautious';
  else mode = 'interchangeable';

  const recorded = p.inventory.length > 0;
  const byLoc = new Map();
  for (const x of p.inventory) byLoc.set(x.location, (byLoc.get(x.location) || 0) + x.qty);
  const locs = recorded ? LOCATIONS.filter((l) => byLoc.has(l)) : LOCATIONS;

  const items = locs.map((location) => {
    const [recommendation, rationale] = policy(mode, location, cur, nw);
    return {
      location,
      qty: recorded ? byLoc.get(location) : 0,
      recommendation,
      rationale: recorded ? rationale : `No quantity recorded; confirm stock. ${rationale}`,
    };
  });

  return {
    effectivity: { type: p.effectivity.type, value: p.effectivity.value, advice: effectivityAdvice(p, mode, band) },
    items,
  };
}
