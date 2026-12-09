/**
 * Forge LLM wrapper. Every call has a timeout and a deterministic fallback; nothing leaves Atlassian.
 */
import { chat as forgeChat } from '@forge/llm';
import { templateNarrative, buildNarrativeMessages } from '../domain/index.js';
import { withTimeout, logError, log } from './http.js';
import { kvSet, kvGet } from './storage.js';

let chatImpl = forgeChat;
/** Replace the chat implementation (smoke scripts). */
export function setChat(fn) {
  chatImpl = fn || forgeChat;
}

const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';
// claude-haiku-5-5 reasons before answering and can spend the whole budget with no visible text.
const NO_REASONING_MODEL = 'claude-haiku-4-5-20251001';

/** Normalise `choices[0].message.content` (string or content parts) to text. */
export function responseText(res) {
  const content = res?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((c) => (typeof c === 'string' ? c : c?.type === 'text' ? c.text : ''))
      .join('')
      .trim();
  }
  return '';
}

async function recordStatus(ok, detail) {
  try {
    await kvSet('llmstatus', { ok, detail: String(detail || '').slice(0, 200), at: new Date().toISOString() });
  } catch {
    /* non-critical */
  }
}

export async function lastLlmStatus() {
  return kvGet('llmstatus');
}

/** Low-level chat with timeout. Throws on failure. */
export async function complete(messages, { model = DEFAULT_MODEL, maxTokens = 400, timeoutMs = 12000 } = {}) {
  const res = await withTimeout(chatImpl({ model, messages, max_completion_tokens: maxTokens }), timeoutMs, 'forge-llm chat');
  const text = responseText(res);
  if (!text) {
    // Usually the token budget was spent before any visible text (finish_reason "length"); keep the shape for diagnosis.
    const choice = res?.choices?.[0];
    const finish = choice?.finish_reason || 'unknown';
    log('llm.empty', { model, maxTokens, finish, usage: res?.usage || null, contentType: Array.isArray(choice?.message?.content) ? 'parts' : typeof choice?.message?.content });
    const err = new Error(`LLM returned an empty response (finish_reason: ${finish})`);
    err.emptyResponse = true;
    err.finishReason = finish;
    throw err;
  }
  return text;
}

/** Chat that retries once with a larger token budget when the first answer comes back empty. */
async function completeWithRetry(messages, opts = {}) {
  const total = opts.timeoutMs || 12000;
  const started = Date.now();
  try {
    return await complete(messages, opts);
  } catch (err) {
    if (!err.emptyResponse) throw err;
    // The retry shares the caller's deadline; it never extends it.
    const left = total - (Date.now() - started);
    if (left < 2500) throw err;
    const model = opts.model && opts.model !== NO_REASONING_MODEL ? NO_REASONING_MODEL : opts.model;
    return complete(messages, { ...opts, model, maxTokens: Math.min((opts.maxTokens || 400) * (model === opts.model ? 3 : 1), 3000), timeoutMs: left });
  }
}

/**
 * Narrative for an analysis: LLM when enabled, otherwise (or on any failure) the deterministic template.
 * @returns {Promise<{ text: string, source: 'llm'|'template', warning?: string }>}
 */
export async function generateNarrative(analysis, config, { timeoutMs = 12000 } = {}) {
  const fallback = () => {
    try {
      return templateNarrative(analysis);
    } catch (err) {
      logError('llm.templateNarrative', err);
      return `${analysis.ecoKey || 'This change'} affects ${analysis.impacts?.documents?.length || 0} document(s) and ${analysis.impacts?.tickets?.length || 0} open ticket(s); risk ${analysis.risk?.score ?? '?'} (${analysis.risk?.band || 'unknown'}).`;
    }
  };
  if (!config?.ai?.narratives) return { text: fallback(), source: 'template' };
  try {
    const messages = buildNarrativeMessages(analysis);
    const text = await completeWithRetry(messages, { model: config.ai.model || DEFAULT_MODEL, maxTokens: 1000, timeoutMs });
    await recordStatus(true, 'narrative ok');
    return { text: text.slice(0, 3000), source: 'llm' };
  } catch (err) {
    logError('llm.narrative', err);
    await recordStatus(false, err.message);
    return { text: fallback(), source: 'template', warning: `AI narrative unavailable (${err.message}); used the deterministic template.` };
  }
}

/**
 * Optional fallback to extract the change intent when deterministic parsing found no current part.
 * The model may only return part numbers that literally occur in the text - anything else is discarded.
 */
export async function extractIntentWithLlm(text, config, { timeoutMs = 8000 } = {}) {
  if (!config?.ai?.narratives || !text || text.length < 10) return null;
  const messages = [
    {
      role: 'system',
      content:
        'You extract engineering change intent. Reply with ONLY compact JSON: {"currentPart": string|null, "proposedPart": string|null}. Use part numbers exactly as written in the text. If unsure, use null. Never invent part numbers.'
    },
    { role: 'user', content: text.slice(0, 4000) }
  ];
  try {
    const out = await completeWithRetry(messages, { model: config.ai.model || DEFAULT_MODEL, maxTokens: 300, timeoutMs });
    const json = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    const upper = text.toUpperCase();
    const ok = (p) => (typeof p === 'string' && p.trim() && upper.includes(p.trim().toUpperCase()) ? p.trim().toUpperCase() : null);
    const result = { currentPart: ok(json.currentPart), proposedPart: ok(json.proposedPart) };
    log('llm.intent', { found: !!result.currentPart });
    return result.currentPart ? result : null;
  } catch (err) {
    logError('llm.intent', err);
    return null;
  }
}

/** Tiny health probe for diagnostics. */
export async function probe(config) {
  if (!config?.ai?.narratives) return { status: 'warn', detail: 'AI narratives disabled in settings (template fallback in use)' };
  try {
    await complete([{ role: 'user', content: 'Reply with the single word: ok' }], { model: config.ai.model || DEFAULT_MODEL, maxTokens: 5, timeoutMs: 8000 });
    await recordStatus(true, 'probe ok');
    return { status: 'ok', detail: `Forge LLM reachable (${config.ai.model || DEFAULT_MODEL})` };
  } catch (err) {
    await recordStatus(false, err.message);
    return { status: 'warn', detail: `Forge LLM unavailable: ${err.message}. Deterministic template is used.` };
  }
}
