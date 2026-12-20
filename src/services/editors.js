/**
 * Who wrote the change: people who edited what an ECO says (parts, ratings, materials...) can't approve it,
 * even when someone else raised it. Wording and typo edits don't count.
 */
import { canonicalJSON, changeSnapshot, inferProfile } from '../domain/index.js';
import * as jira from './jira.js';
import { unique } from './util.js';

/** Does this edit of the summary or description change the engineering content? */
function isMaterial(item, issue, config) {
  const field = item.fieldId || item.field;
  if (field !== 'summary' && field !== 'description') return false;
  const read = (text) => canonicalJSON(changeSnapshot(inferProfile({ key: issue.key, summary: '', description: String(text ?? '').slice(0, 20000), labels: [] }, config)));
  // `toString` is Jira's field name; only an own property holds the new text.
  return read(item.fromString) !== read(Object.hasOwn(item, 'toString') ? item.toString : '');
}

/**
 * Account ids of everyone who changed the content of an ECO, in its text or its saved profile.
 * @throws when the history can't be read
 */
export async function contentEditors(issue, { config, ecoIndex, timeoutMs } = {}) {
  const histories = await jira.fieldChanges('app', issue, ['summary', 'description'], { timeoutMs });
  const wrote = histories.filter((h) => (h.items || []).some((i) => isMaterial(i, issue, config))).map((h) => h.author?.accountId);
  return unique([...wrote, ...(ecoIndex?.profileEditors || [])].filter(Boolean));
}
