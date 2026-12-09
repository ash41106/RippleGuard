/**
 * Forge LLM wrapper: an empty first answer (token budget spent before any text) is retried once with a larger
 * budget; a persistent failure falls back to the deterministic template with a readable warning.
 */
import { installFakeSite } from './helpers/fakeForge.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setChat, generateNarrative } from '../src/services/llm.js';

const analysis = {
  ecoKey: 'ENG-1',
  parts: { current: 'BC-X200', proposed: 'BC-Y350' },
  risk: { score: 80, band: 'critical', factors: [] },
  impacts: { documents: [], tickets: [], conflicts: [] },
  classification: { class: 'I', reasons: [] },
  approvals: [],
  schedule: { totalDays: 3, steps: [] }
};
const config = { ai: { narratives: true, model: 'claude-haiku-5-5' } };
const reply = (content, finish = 'stop') => ({ choices: [{ finish_reason: finish, message: { content } }] });

test('empty first answer is retried on the non-reasoning model', async () => {
  installFakeSite();
  const budgets = [];
  const models = [];
  setChat(async ({ model, max_completion_tokens }) => {
    models.push(model);
    budgets.push(max_completion_tokens);
    return budgets.length === 1 ? reply('', 'length') : reply('Grounded narrative.');
  });
  const n = await generateNarrative(analysis, config, { timeoutMs: 12000 });
  assert.equal(n.source, 'llm');
  assert.equal(n.text, 'Grounded narrative.');
  assert.equal(budgets.length, 2);
  assert.equal(models[0], 'claude-haiku-5-5');
  assert.equal(models[1], 'claude-haiku-4-5-20251001');
});

test('persistent empty answers fall back to the template and name the finish reason', async () => {
  installFakeSite();
  setChat(async () => reply('', 'length'));
  const n = await generateNarrative(analysis, config, { timeoutMs: 12000 });
  assert.equal(n.source, 'template');
  assert.match(n.warning, /empty response \(finish_reason: length\)/);
});
