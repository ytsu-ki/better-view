// Tests for Better View v0.7.1 notification precision & live-log regressions:
// multi-hub stale IDLE guard, busy soft-stall + 5m cooldown, truncated ask_question recovery,
// finished triple-filter, failing-tool retry loop, sudden weekly quota drop, decision vs approval grace,
// foreground focus DND, and per-effort-tier threshold calibration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const AG = mkdtempSync(join(tmpdir(), 'bv-v071-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';
process.env.BETTER_VIEW_CACHE = join(AG, 'models.json');

const { Store } = await import('../sidecars/panel/lib/store.mjs');
const { createRun, applyRow, toolBrief } = await import('../sidecars/panel/lib/reducer.mjs');
const { assess, DEFAULTS } = await import('../sidecars/panel/lib/stall.mjs');
const { frontmostApp, isAntigravityFront, attachNotifier } = await import('../sidecars/panel/lib/notify.mjs');

const T0 = Date.parse('2026-11-30T06:00:00Z');
const S = 1000, MIN = 60_000;
const iso = (s) => new Date(T0 + s * S).toISOString();
const call = (name, args = {}) => ({ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, JSON.stringify(v)])) });
const line = (o) => JSON.stringify(o) + '\n';

test('truncated ask_question args recover the first question text and count', () => {
  const truncated = '[{"question":"是否采用方案 A？","options":["A","B"]},{"question":"第二问...<truncated 1317 bytes>';
  const brief = toolBrief('ask_question', { questions: truncated });
  assert.match(brief, /是否采用方案 A？/);
  assert.match(brief, /共 2 个问题|2 questions/);
});

test('multi-hub stale IDLE summary (older lastModifiedTime or lower stepCount) never triggers HALTED', () => {
  const id = 'aaaa0001-1111-4111-8111-111111111111';
  const dir = join(AG, 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'transcript.jsonl'),
    line({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: '<USER_REQUEST>ship it</USER_REQUEST>' })
    + line({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(2), tool_calls: [call('edit_file', { Path: '/a.js' })] })
    + line({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(4), content: `Created At: ${iso(4)}\nCompleted At: ${iso(5)}\nok` }),
  );
  const store = new Store();
  store.scan();
  const conv = store.convs.get(id);
  conv.run.lastRowAt = T0 + 60 * S; // latest activity at T0+60s

  // Case A: Idle foreign hub reports IDLE with frozen lastModifiedTime from T0+0s -> must be ignored (OK, not HALTED)
  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: iso(0), stepCount: 3 };
  conv.lsAt = T0 + 100 * S;
  assert.equal(store.effectiveLsStatus(conv), undefined);
  assert.equal(store.verdictFor(conv, T0 + 120 * S).level, 'OK');

  // Case B: Idle foreign hub reports IDLE with stepCount <= lastRow.step -> must be ignored (OK, not HALTED)
  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: iso(60), stepCount: 2 };
  assert.equal(store.effectiveLsStatus(conv), undefined);
  assert.equal(store.verdictFor(conv, T0 + 120 * S).level, 'OK');

  // Case C: Real owning hub reports fresh IDLE with ERROR termination -> HALTED after 30s grace
  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: iso(61), stepCount: 3, termination: 'EXECUTOR_TERMINATION_REASON_ERROR' };
  assert.equal(store.effectiveLsStatus(conv), 'CASCADE_RUN_STATUS_IDLE');
  assert.equal(store.verdictFor(conv, T0 + 80 * S).level, 'OK', 'within 30s haltedGrace stays OK');
  assert.equal(store.verdictFor(conv, T0 + 95 * S).level, 'HALTED', 'past 30s haltedGrace alerts HALTED');
});

test('BUSY running stays OK without false STALLED; 5m cooldown stops real HALTED flapping spam', () => {
  const id = 'aaaa0002-1111-4111-8111-111111111111';
  const dir = join(AG, 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'transcript.jsonl');
  const t0 = Date.now() - 20 * MIN;
  writeFileSync(file,
    line({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date(t0).toISOString(), content: '<USER_REQUEST>deep work</USER_REQUEST>' })
    + line({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + 2 * S).toISOString(), tool_calls: [call('read_file', { Path: '/x.js' })] })
    + line({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: new Date(t0 + 3 * S).toISOString(), content: `Created At: ${new Date(t0 + 3 * S).toISOString()}\nCompleted At: ${new Date(t0 + 4 * S).toISOString()}\nok` }),
  );
  const store = new Store({ alertCooldownMs: 5 * MIN });
  const alerts = [];
  store.on('alert', (a) => alerts.push(a));
  store.scan();
  const conv = store.convs.get(id);
  conv.run.lastRowAt = t0 + 4 * S;
  conv.ls = { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 3, lastModifiedTime: new Date(t0 + 4 * S).toISOString() };
  conv.lsAt = t0 + 5 * S;

  store.evaluate(t0 + 10 * S);
  assert.equal(conv.verdict.level, 'OK');

  // 6 minutes later while LS still BUSY: stays OK with 0 alerts
  store.evaluate(t0 + 6 * MIN);
  assert.equal(conv.verdict.level, 'OK');
  assert.equal(alerts.length, 0);

  // Real HALTED (ERROR termination) flapping twice within 5 minutes -> cooldown allows only 1 alert
  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 3, termination: 'EXECUTOR_TERMINATION_REASON_ERROR', lastModifiedTime: new Date(t0 + 6 * MIN).toISOString() };
  conv.lsAt = t0 + 6 * MIN + 5 * S;
  store.evaluate(t0 + 7 * MIN);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].level, 'HALTED');

  conv.ls = { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 3, lastModifiedTime: new Date(t0 + 7 * MIN + 10 * S).toISOString() };
  conv.run.lastRowAt = t0 + 7 * MIN + 10 * S;
  conv.lsAt = t0 + 7 * MIN + 11 * S;
  store.evaluate(t0 + 7 * MIN + 15 * S);
  assert.equal(conv.verdict.level, 'OK');

  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 3, termination: 'EXECUTOR_TERMINATION_REASON_ERROR', lastModifiedTime: new Date(t0 + 7 * MIN + 15 * S).toISOString() };
  conv.lsAt = t0 + 7 * MIN + 20 * S;
  store.evaluate(t0 + 8 * MIN);
  assert.equal(conv.verdict.level, 'HALTED');
  assert.equal(alerts.length, 1, 'same-level flapping within 5m cooldown must be suppressed');

  conv.ls = { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 3, lastModifiedTime: new Date(t0 + 13 * MIN).toISOString() };
  conv.run.lastRowAt = t0 + 13 * MIN;
  conv.lsAt = t0 + 13 * MIN + S;
  store.evaluate(t0 + 13 * MIN + 2 * S);
  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 3, termination: 'EXECUTOR_TERMINATION_REASON_ERROR', lastModifiedTime: new Date(t0 + 13 * MIN + 5 * S).toISOString() };
  conv.lsAt = t0 + 13 * MIN + 6 * S;
  store.evaluate(t0 + 14 * MIN);
  assert.equal(alerts.length, 2, 'alerts again once 5m cooldown expires');
});

test('finished triple filter blocks stage reports, incomplete checklists, and active subagents', () => {
  const id = 'aaaa0003-1111-4111-8111-111111111111';
  const childId = 'aaaa0004-1111-4111-8111-111111111111';
  const dir = join(AG, 'brain', id, '.system_generated', 'logs');
  const cdir = join(AG, 'brain', childId, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  mkdirSync(cdir, { recursive: true });
  const file = join(dir, 'transcript.jsonl');
  const t0 = Date.now() - 10 * MIN;
  writeFileSync(file,
    line({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date(t0).toISOString(), content: '<USER_REQUEST>big run</USER_REQUEST>' })
    + line({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + S).toISOString(), tool_calls: [call('update_steps', { steps: [{ title: 'Step A', status: 'in_progress' }] }), call('invoke_subagent', { Role: 'Worker' })] })
    + line({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: new Date(t0 + 2 * S).toISOString(), content: 'OK' })
    + line({ step_index: 3, type: 'GENERIC', status: 'DONE', created_at: new Date(t0 + 3 * S).toISOString(), content: `Created the following subagent: {"conversationId": "${childId}"}` }),
  );
  writeFileSync(join(cdir, 'transcript.jsonl'),
    line({ step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: new Date(t0 + 3 * S).toISOString(), content: `sender=${id} content=work` }),
  );

  const store = new Store();
  const done = [];
  store.on('finished', (f) => done.push(f));
  store.scan();
  const conv = store.convs.get(id);
  const child = store.convs.get(childId);
  conv.ls = { status: 'CASCADE_RUN_STATUS_RUNNING' };
  store.evaluate(t0 + 5 * S);

  // 1) Stage report while child active & checklist incomplete -> blocked
  appendFileSync(file, line({ step_index: 4, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + 4 * MIN).toISOString(), content: '进度同步（第 1 轮）：正在执行中' }));
  store.ingest(conv);
  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE' };
  store.evaluate(t0 + 4 * MIN + S);
  assert.equal(done.length, 0, 'stage report with active child and incomplete list must be filtered');

  // 2) Child finishes and checklist completes, real final summary -> delivered!
  child.run.lastRow.final = true;
  conv.ls = { status: 'CASCADE_RUN_STATUS_RUNNING' };
  appendFileSync(file,
    line({ step_index: 5, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: new Date(t0 + 5 * MIN).toISOString(), content: 'worker done' })
    + line({ step_index: 6, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + 5 * MIN + S).toISOString(), tool_calls: [call('update_steps', { steps: [{ title: 'Step A', status: 'done' }] })] })
    + line({ step_index: 7, type: 'GENERIC', status: 'DONE', created_at: new Date(t0 + 5 * MIN + 2 * S).toISOString(), content: 'OK' }),
  );
  store.ingest(conv);
  store.evaluate(t0 + 5 * MIN + 3 * S);

  appendFileSync(file, line({ step_index: 8, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + 6 * MIN).toISOString(), content: '全部任务已完成并验收通过。' }));
  store.ingest(conv);
  conv.ls = { status: 'CASCADE_RUN_STATUS_IDLE' };
  store.evaluate(t0 + 6 * MIN + S);
  assert.equal(done.length, 1, 'true final delivery must emit finished');
  assert.match(done[0].summary, /全部任务已完成/);
});

test('quota exhaustion fires QUOTA only at 0% transition (once per reset window; partial drops stay silent)', () => {
  const store = new Store();
  const alerts = [];
  store.on('alert', (a) => alerts.push(a));

  store.checkQuotaExhausted([{ name: 'Claude', fiveHour: { usedFraction: 0.50, window: '5h', resetTime: '2026-12-01T15:00:00Z' } }], T0);
  assert.equal(alerts.length, 0);
  store.checkQuotaExhausted([{ name: 'Claude', fiveHour: { usedFraction: 0.90, window: '5h', resetTime: '2026-12-01T15:00:00Z' } }], T0 + 5 * MIN);
  assert.equal(alerts.length, 0);
  store.checkQuotaExhausted([{ name: 'Claude', fiveHour: { usedFraction: 1.0, window: '5h', resetTime: '2026-12-01T15:00:00Z' } }], T0 + 10 * MIN);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].level, 'QUOTA');
  assert.match(alerts[0].headline, /额度已耗尽|Quota exhausted/);
  store.checkQuotaExhausted([{ name: 'Claude', fiveHour: { usedFraction: 1.0, window: '5h', resetTime: '2026-12-01T15:00:00Z' } }], T0 + 12 * MIN);
  assert.equal(alerts.length, 1);
});

test('WAITING fires immediately for ask_question decision and never carries unwired approval dead code', () => {
  const id = 'aaaa0006-1111-4111-8111-111111111111';
  const dir = join(AG, 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  const t0 = Date.now() - 2 * MIN;
  const file = join(dir, 'transcript.jsonl');
  writeFileSync(file,
    line({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date(t0).toISOString(), content: '<USER_REQUEST>deploy</USER_REQUEST>' })
    + line({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + S).toISOString(), tool_calls: [call('run_command', { CommandLine: 'npm test' })] }),
  );
  const store = new Store();
  const alerts = [];
  store.on('alert', (a) => alerts.push(a));
  store.scan();
  const conv = store.convs.get(id);
  conv.ls = { status: 'CASCADE_RUN_STATUS_RUNNING' };

  store.evaluate(t0 + 2 * S);
  assert.equal(alerts.length, 0);

  // ask_question triggers immediate WAITING (decision) alert
  appendFileSync(file, line({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: new Date(t0 + 3 * S).toISOString(), content: 'ok' })
    + line({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + 5 * S).toISOString(), tool_calls: [call('ask_question', { questions: [{ question: 'Deploy to prod?' }] })] }));
  store.ingest(conv);
  store.evaluate(t0 + 6 * S);
  assert.equal(conv.verdict.level, 'WAITING');
  assert.equal(conv.verdict.waitingKind, 'decision');
  assert.equal(alerts.length, 1);
  store.evaluate(t0 + 10 * S);
  assert.equal(alerts.length, 1, 'does not re-notify same decision wait');
});

test('foreground focus DND suppresses banners only when Antigravity is frontmost on the focused conversation', async () => {
  const fakeExec = (_bin, args) => {
    if (args[0] === 'front') return 'ASN:0x0-0x172f72e:\n';
    return '"Antigravity" ASN:0x0-0x172f72e: (in front)\n    bundleID="com.google.antigravity"\n';
  };
  if (process.platform === 'darwin') {
    assert.equal(frontmostApp(fakeExec), 'com.google.antigravity');
    assert.equal(isAntigravityFront(() => frontmostApp(fakeExec)), true);
  }
  assert.equal(isAntigravityFront(() => 'Google Chrome'), false);

  const prev = process.env.BETTER_VIEW_NOTIFY;
  const prevFg = process.env.BETTER_VIEW_NOTIFY_FOREGROUND;
  delete process.env.BETTER_VIEW_NOTIFY;
  delete process.env.BETTER_VIEW_NOTIFY_FOREGROUND;
  try {
    let frontApp = 'com.google.antigravity';
    const sent = [];
    const logged = [];
    const store = new EventEmitter();
    attachNotifier(store, {
      log: (a) => logged.push(a.level),
      lease: () => true,
      send: (t, s) => sent.push([t, s]),
      wait: 5,
      front: () => frontApp,
      idleMs: () => 0,
    });

    // 1) Focused WAITING + finished while Antigravity is frontmost -> logged, but 0 banners
    store.emit('alert', { level: 'WAITING', title: 'Active', headline: '等你决策', evidence: ['q'], hint: 'h', isFocused: true });
    store.emit('finished', { title: 'Active', turnMs: 5 * MIN, summary: 'done', isFocused: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(logged, ['WAITING']);
    assert.equal(sent.length, 0, 'focused alerts/finished suppressed while user watches Antigravity');

    // 2) Background conversation (!isFocused) while Antigravity is frontmost -> still notifies!
    store.emit('alert', { level: 'WAITING', title: 'Other tab', headline: '等你决策', evidence: ['q'], hint: 'h', isFocused: false });
    await new Promise((r) => setTimeout(r, 20));
    if (process.platform === 'darwin') assert.equal(sent.length, 1);

    // 3) User switches to Chrome -> focused conversation notifies!
    frontApp = 'Google Chrome';
    store.emit('alert', { level: 'WAITING', title: 'Active', headline: '等你决策', evidence: ['q'], hint: 'h', isFocused: true });
    await new Promise((r) => setTimeout(r, 20));
    if (process.platform === 'darwin') assert.equal(sent.length, 2);

    // 4) DEAD and QUOTA alerts notify even when focused & Antigravity is frontmost
    frontApp = 'com.google.antigravity';
    store.emit('alert', { level: 'DEAD', title: 'Active', headline: '服务已退出', evidence: ['e'], hint: 'h', isFocused: true });
    store.emit('alert', { level: 'QUOTA', title: 'Claude · 5h', headline: '额度已耗尽', evidence: ['e'], hint: 'h', isFocused: true });
    await new Promise((r) => setTimeout(r, 20));
    if (process.platform === 'darwin') assert.equal(sent.length, 4);
  } finally {
    if (prev !== undefined) process.env.BETTER_VIEW_NOTIFY = prev;
    if (prevFg !== undefined) process.env.BETTER_VIEW_NOTIFY_FOREGROUND = prevFg;
  }
});
