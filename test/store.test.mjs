// Store-level behaviour against a throwaway Antigravity data dir (no hub, no real data).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const AG = mkdtempSync(join(tmpdir(), 'bv-ag-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';
const { Store } = await import('../sidecars/panel/lib/store.mjs');

const ID = '11111111-2222-4333-8444-555555555555';
const dir = join(AG, 'brain', ID, '.system_generated', 'logs');
mkdirSync(dir, { recursive: true });
const file = join(dir, 'transcript.jsonl');
const line = (o) => JSON.stringify(o) + '\n';

test('alerts fire on deterministic transitions after startup, not for state found at startup', () => {
  const t0 = Date.now();
  writeFileSync(file, line({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date(t0 - 5000).toISOString(), content: '<USER_REQUEST>build it</USER_REQUEST>' })
    + line({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 - 4000).toISOString(), tool_calls: [{ name: 'run_command', args: { toolSummary: '"long build"' } }] }));
  const store = new Store();
  const alerts = [];
  store.on('alert', (a) => alerts.push(a));
  store.scan();
  const conv = store.convs.get(ID);
  conv.ls = { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 2, lastModifiedTime: new Date(t0 - 4000).toISOString() };
  conv.lsAt = t0;
  store.evaluate(t0);
  assert.equal(conv.verdict.level, 'OK');
  // Even 9 minutes into a running build: stays OK, zero speculative alerts
  store.evaluate(t0 + 9 * 60_000);
  assert.equal(conv.verdict.level, 'OK');
  assert.equal(alerts.length, 0);

  // Now hub stops with a real ERROR termination -> HALTED fires once
  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 2, termination: 'EXECUTOR_TERMINATION_REASON_ERROR', lastModifiedTime: new Date(t0).toISOString() };
  conv.lsAt = t0 + 9 * 60_000;
  conv._evalDirty = true;
  store.evaluate(t0 + 10 * 60_000);
  assert.equal(alerts.length, 1);
  assert.deepEqual([alerts[0].level, alerts[0].title], ['HALTED', 'build it']);
  store.evaluate(t0 + 11 * 60_000);
  assert.equal(alerts.length, 1, 'no repeat while the level holds');

  // Tool returns and agent finishes -> back to OK
  appendFileSync(file, line({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: new Date(t0 + 11 * 60_000).toISOString(), content: `Created At: ${new Date(t0).toISOString()}\nCompleted At: ${new Date(t0 + 11 * 60_000).toISOString()}\nok` })
    + line({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + 11 * 60_000 + 1000).toISOString(), content: 'done' }));
  store.ingest(conv);
  store.evaluate(t0 + 12 * 60_000);
  assert.equal(conv.verdict.level, 'OK');
});

test('a conversation already waiting/halted at startup is shown but not notified', () => {
  const store = new Store();
  const alerts = [];
  store.on('alert', (a) => alerts.push(a));
  const now = Date.now();
  writeFileSync(file, line({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date(now - 60_000).toISOString(), content: '<USER_REQUEST>pick</USER_REQUEST>' })
    + line({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(now - 55_000).toISOString(), tool_calls: [{ name: 'ask_question', args: { questions: '[{"question":"A or B?"}]' } }] }));
  store.scan();
  store.evaluate(now);
  assert.equal(store.convs.get(ID).verdict.level, 'WAITING');
  store.evaluate(now + 1000);
  assert.equal(alerts.length, 0);
});

test('per-model quotas: vendors sharing a pool merge; Gemini skipped when the summary covers it; 0 omitted = used up', async () => {
  const { modelQuotas } = await import('../sidecars/panel/lib/store.mjs');
  const status = { userStatus: { cascadeModelConfigData: { clientModelConfigs: [
    { label: 'Claude Opus 5.5', quotaInfo: { remainingFraction: 0.4, resetTime: '2026-11-20T00:00:00Z' } },
    { label: 'Claude Sonnet 5.5', quotaInfo: { remainingFraction: 0.4, resetTime: '2026-11-20T00:00:00Z' } },
    { label: 'GPT-6', quotaInfo: { resetTime: '2026-11-18T00:00:00Z' } },
    { label: 'Gemini 4 Hydrogen (High)', quotaInfo: { remainingFraction: 0.9, resetTime: '2026-11-21T00:00:00Z' } },
    { label: 'Old model', disabled: true, quotaInfo: { remainingFraction: 1 } },
  ] } } };
  const q = modelQuotas(status, { skipFamilies: ['Gemini'] });
  assert.deepEqual(q.map((b) => [b.label, Math.round(b.usedFraction * 100), b.models.length]), [['Claude', 60, 2], ['GPT', 100, 1]]);
  assert.equal(modelQuotas(status).length, 3);
  status.userStatus.cascadeModelConfigData.clientModelConfigs[2].quotaInfo = { remainingFraction: 0.4, resetTime: '2026-11-20T00:00:00Z' };
  assert.deepEqual(modelQuotas(status, { skipFamilies: ['Gemini'] }).map((b) => [b.label, b.models.length]), [['Claude · GPT', 3]]);
});

test('transient single-poll hub outage does not mark busy runs DEAD', async () => {
  const store = new Store();
  writeFileSync(file, line({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date().toISOString(), content: '<USER_REQUEST>work</USER_REQUEST>' })
    + line({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(), tool_calls: [{ name: 'run_command', args: { toolSummary: '"build"' } }] }));
  store.scan();
  const conv = store.convs.get(ID);
  conv.ls = { status: 'CASCADE_RUN_STATUS_RUNNING' };

  await store.pollLs();
  assert.equal(!!conv.hubGone, false, 'single missed poll must not trigger DEAD');
  await store.pollLs();
  assert.equal(conv.hubGone, true, 'two consecutive missed polls confirm hubGone');
});
