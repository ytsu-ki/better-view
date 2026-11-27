// Tests for Better View v0.6.0: state payload slimming, context rot & cache hit,
// thinking effort guard, runaway loop detection, native update_steps, file path capture,
// and SessionStart hook behavior under minimal PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AG = mkdtempSync(join(tmpdir(), 'bv-v060-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';
process.env.BETTER_VIEW_CACHE = join(AG, 'models.json');

const { Store, checklistOf } = await import('../sidecars/panel/lib/store.mjs');
const { createRun, applyRow, snapshot } = await import('../sidecars/panel/lib/reducer.mjs');
const { assess, ALERT_LEVELS } = await import('../sidecars/panel/lib/stall.mjs');
const { effortOf } = await import('../sidecars/panel/lib/ctxdb.mjs');

const T0 = Date.parse('2026-11-26T08:00:00Z');
const iso = (s) => new Date(T0 + s * 1000).toISOString();
const call = (name, args = {}) => ({ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, JSON.stringify(v)])) });

test('context rot & cache hit: counts compactions, computes cache hit %, captures file path & native update_steps', () => {
  const r = createRun('c1');
  applyRow(r, { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: '<USER_REQUEST>refactor auth</USER_REQUEST>' });
  applyRow(r, {
    step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(2),
    input_tokens: 2000, cache_read_tokens: 18000, output_tokens: 200,
    tool_calls: [
      call('update_steps', { steps: [{ title: 'Inspect', status: 'done' }, { title: 'Edit', status: 'in_progress' }, { title: 'Test', status: 'pending' }] }),
      call('edit_file', { Path: '/repo/src/auth.ts', Description: 'fix lock' }),
    ],
  });
  applyRow(r, { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(3), content: 'ok' });
  applyRow(r, { step_index: 3, type: 'GENERIC', status: 'DONE', created_at: iso(4), content: 'ok' });
  applyRow(r, { step_index: 4, type: 'CHECKPOINT', status: 'DONE', created_at: iso(10), content: '# Resuming from a compaction' });
  applyRow(r, { step_index: 5, type: 'CHECKPOINT', status: 'DONE', created_at: iso(20), content: '# Resuming from a compaction' });

  const snap = snapshot(r, T0 + 25_000);
  assert.equal(snap.compactions, 2);
  assert.equal(snap.cacheHitPct, 90);
  const editStep = snap.timeline.find((s) => s.tool === 'edit_file');
  assert.equal(editStep.path, '/repo/src/auth.ts');
  const ck = checklistOf(snap);
  assert.equal(ck.source, 'native');
  assert.deepEqual([ck.done, ck.total], [1, 3]);
});

test('thinking effort helper extracts normalized effort tiers from ids and labels', () => {
  assert.equal(effortOf('gemini-4-neon-xhigh'), 'xhigh');
  assert.equal(effortOf('Gemini 4 Neon · XHigh'), 'xhigh');
  assert.equal(effortOf('Gemini 4 Hydrogen (Medium)'), 'medium');
  assert.equal(effortOf('claude-opus-5-5-high'), 'high');
  assert.equal(effortOf('unknown-model'), null);
});

test('runaway detection catches tight repetitive loops and token burn storms without flagging normal work', () => {
  assert.ok(ALERT_LEVELS.has('RUNAWAY'));
  // 1) Normal heavy turn (8 diverse steps, 400k tokens): OK
  const normal = createRun('n1');
  applyRow(normal, { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: '<USER_REQUEST>build</USER_REQUEST>' });
  for (let i = 1; i <= 8; i++) {
    applyRow(normal, { step_index: i * 2 - 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(i * 5), input_tokens: 10_000, cache_read_tokens: 40_000, output_tokens: 200, tool_calls: [call('read_file', { Path: `/f/${i}.js` })] });
    applyRow(normal, { step_index: i * 2, type: 'GENERIC', status: 'DONE', created_at: iso(i * 5 + 1), content: 'ok' });
  }
  assert.equal(assess(normal, { now: T0 + 50_000, lsStatus: 'CASCADE_RUN_STATUS_RUNNING' }).level, 'OK');

  // 2) Tight repetitive loop (>=25 tool calls, >=6/10 identical in last 3m): RUNAWAY
  const loop = createRun('l1');
  applyRow(loop, { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: '<USER_REQUEST>fix</USER_REQUEST>' });
  for (let i = 1; i <= 26; i++) {
    applyRow(loop, { step_index: i * 2 - 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(i * 2), input_tokens: 1000, cache_read_tokens: 5000, output_tokens: 50, tool_calls: [call('run_command', { CommandLine: 'npm test' })] });
    applyRow(loop, { step_index: i * 2, type: 'GENERIC', status: 'DONE', created_at: iso(i * 2 + 1), content: 'Command exited with code 1.' });
  }
  const lvLoop = assess(loop, { now: T0 + 60_000, lsStatus: 'CASCADE_RUN_STATUS_RUNNING' });
  assert.equal(lvLoop.level, 'RUNAWAY');
  assert.match(lvLoop.title, /死循环/);

  // 3) Token burn storm (>=2.5M tokens in >=15 model calls in one turn): RUNAWAY
  const storm = createRun('s1');
  applyRow(storm, { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: '<USER_REQUEST>audit</USER_REQUEST>' });
  for (let i = 1; i <= 16; i++) {
    applyRow(storm, { step_index: i * 2 - 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(i * 10), input_tokens: 20_000, cache_read_tokens: 160_000, output_tokens: 1000, tool_calls: [call('read_file', { Path: `/r/${i}.ts` })] });
    applyRow(storm, { step_index: i * 2, type: 'GENERIC', status: 'DONE', created_at: iso(i * 10 + 1), content: 'ok' });
  }
  const lvStorm = assess(storm, { now: T0 + 170_000, lsStatus: 'CASCADE_RUN_STATUS_RUNNING' });
  assert.equal(lvStorm.level, 'RUNAWAY');
  assert.match(lvStorm.evidence[0], /2\.9M/);
});

test('state payload slimming: 50 heavy conversations stay under 40 KB and switch cleanly via focusId', () => {
  const ids = [];
  for (let i = 1; i <= 50; i++) {
    const id = `99999999-0000-4000-8000-${String(i).padStart(12, '0')}`;
    ids.push(id);
    const dir = join(AG, 'brain', id, '.system_generated', 'logs');
    mkdirSync(dir, { recursive: true });
    const rows = [JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(i * 10), content: `<USER_REQUEST>Task ${i}</USER_REQUEST>` })];
    for (let s = 1; s <= 40; s++) {
      rows.push(JSON.stringify({ step_index: s * 2 - 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(i * 10 + s), tool_calls: [call('read_file', { Path: `/workspace/module_${i}/file_${s}.ts` })] }));
      rows.push(JSON.stringify({ step_index: s * 2, type: 'GENERIC', status: 'DONE', created_at: iso(i * 10 + s), content: 'ok' }));
    }
    rows.push(JSON.stringify({ step_index: 99, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(i * 10 + 50), content: `Finished task ${i}` }));
    writeFileSync(join(dir, 'transcript.jsonl'), rows.join('\n') + '\n');
  }
  const store = new Store();
  store.scan();
  const slim = store.state();
  const full = store.state({ full: true });
  const slimBytes = Buffer.byteLength(JSON.stringify(slim), 'utf8');
  const fullBytes = Buffer.byteLength(JSON.stringify(full), 'utf8');
  assert.equal(slim.runs.length, 1, 'only the focused team carries full timelines');
  assert.equal(slim.teams.length, 30, 'teams capped to 30 when none are alerting');
  assert.equal(slim.totalConversations, 50);
  assert.ok(slimBytes < 40 * 1024, `expected slim payload < 40KB, got ${slimBytes}`);
  assert.ok(slimBytes < fullBytes * 0.15, `expected >85% reduction (${slimBytes} vs ${fullBytes})`);

  const switched = store.state({ focusId: ids[0] });
  assert.equal(switched.runs[0].id, ids[0]);
  assert.equal(switched.focusedTeamId, ids[0]);
});

test('SessionStart hook runs under minimal PATH, skips subagents & /compact, and never emits metadata', () => {
  const hook = join(ROOT, 'hooks/session-start.sh');
  const runHook = (payload, extraEnv = {}) => JSON.parse(execFileSync('/bin/sh', [hook], {
    input: JSON.stringify(payload),
    env: { PATH: '/usr/bin:/bin', ...extraEnv },
    encoding: 'utf8',
  }));

  const normal = runHook({ hookEventName: 'SessionStart', lastUserInput: 'Fix the failing build' });
  assert.equal(normal.injectSteps.length, 1);
  assert.match(normal.injectSteps[0].systemMessage.systemMessage, /better-view_view/);
  assert.equal(normal.injectSteps[0].systemMessage.metadata, undefined, 'no metadata key (avoids 2.35.2 protojson panic)');

  assert.deepEqual(runHook({ hookEventName: 'SessionStart', lastUserInput: '' }), {}, 'skip subagents');
  assert.deepEqual(runHook({ hookEventName: 'SessionStart', lastUserInput: '/compact' }), {}, 'skip /compact');
  assert.deepEqual(runHook({ hookEventName: 'SessionStart', lastUserInput: 'hello' }, { BETTER_VIEW_AUTO_OPEN: '0' }), {}, 'env kill switch');
});

test('redundant rules/AGENTS.md and sidecars/panel/sidecar.json are removed from repo', () => {
  assert.equal(existsSync(join(ROOT, 'rules/AGENTS.md')), false);
  assert.equal(existsSync(join(ROOT, 'sidecars/panel/sidecar.json')), false);
});
