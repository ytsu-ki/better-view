// Contract & temporal-skew replay tests for Better View v0.9.1:
// level-driven alert/finished dispatch (zero swallow under active watchTeam),
// Read-Your-Writes causal barrier + 5s Pending-to-Firing hysteresis + Observed Generation restartAt,
// Antigravity 2.37 Tolerant Reader (row.error + Hub s.killed), notification readiness probe + 60s HID idle DND exemption,
// event-driven idle sleep + recursive FSEvents wake, working-set 24-handle budget, and UI progressive rollup / permission bar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const AG = mkdtempSync(join(tmpdir(), 'bv-v091-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';
process.env.BETTER_VIEW_NOTIFY = '0';

const { Store } = await import('../sidecars/panel/lib/store.mjs');
const { createRun, applyRow } = await import('../sidecars/panel/lib/reducer.mjs');
const { assess, DEFAULTS } = await import('../sidecars/panel/lib/stall.mjs');
const { attachNotifier, hidIdleMs, checkNotifyAuth, HID_IDLE_EXEMPT_MS } = await import('../sidecars/panel/lib/notify.mjs');
const { appHtml } = await import('../mcp/server.mjs');

const S = 1000, MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const line = (o) => JSON.stringify(o) + '\n';
const call = (name, args = {}) => ({ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, JSON.stringify(v)])) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = (n) => `99000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function writeConv(id, rows, title, viewedAt) {
  const dir = join(AG, 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'transcript.jsonl');
  writeFileSync(file, rows.map(line).join(''));
  if (title || viewedAt) {
    mkdirSync(join(AG, 'annotations'), { recursive: true });
    const sec = Math.floor((viewedAt || Date.now()) / 1000);
    writeFileSync(join(AG, 'annotations', `${id}.pbtxt`), `${title ? `title: "${title}"\n` : ''}last_user_view_time: { seconds: ${sec} nanos: 0 }\n`);
  }
  return file;
}

test('level-driven reconciliation: watchTeam never swallows focused ask_question alerts or long-turn finished notifications', async () => {
  const now = Date.now();
  const focId = uuid(1), finId = uuid(2), workerId = uuid(3);
  const focFile = writeConv(focId, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(now - 10 * S), content: '<USER_REQUEST>部署</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 9 * S), tool_calls: [call('read_file', { Path: '/tmp/x' })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(now - 8 * S), content: 'ok' },
  ], '焦点决策会话', now + 5000);
  const workerFile = writeConv(workerId, [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(now - 7 * S), content: `sender=${focId} content=[swarm] worker` },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 6 * S), tool_calls: [call('read_file', { Path: '/tmp/y' })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(now - 5 * S), content: 'ok' },
  ]);
  const subDir = join(AG, 'brain', focId, '.system_generated', 'subagents');
  mkdirSync(subDir, { recursive: true });
  writeFileSync(join(subDir, `${workerId}.json`), JSON.stringify({ conversationId: workerId, state: 'SUBAGENT_STATE_ALIVE', subagentDescriptor: { typeName: 'worker', role: 'Swarm Worker (core)' } }));

  const finFile = writeConv(finId, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(now - 4 * MIN), content: '<USER_REQUEST>长任务</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 3.9 * MIN), tool_calls: [call('run_command', { CommandLine: 'npm test' })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(now - 5 * S), content: 'passed' },
  ], '长任务会话', now);

  const store = new Store({ pollMs: 60_000, lsPollMs: 60_000, quotaPollMs: 60_000, evalMs: 60_000 });
  const alerts = [], finished = [];
  store.on('alert', (a) => alerts.push(a));
  store.on('finished', (f) => finished.push(f));
  try {
    store.start();
    store.scan();
    store.evaluate(now);
    store.state({ focusId: focId }); // activates watchTeam on focFile + workerFile
    assert.equal(store.teamWatchers.has(focFile), true);
    assert.equal(store.teamWatchers.has(workerFile), true);
    await sleep(40);

    // Focused root asks question while watchTeam is live -> immediate WAITING alert, not swallowed
    appendFileSync(focFile, line({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(Date.now()), tool_calls: [call('ask_question', { questions: [{ question: '选东京还是新加坡？' }] })] }));
    // Swarm worker also asks question -> alert emitted too
    appendFileSync(workerFile, line({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(Date.now()), tool_calls: [call('ask_question', { questions: [{ question: '允许覆盖配置？' }] })] }));
    await sleep(180);
    assert.equal(alerts.filter((a) => a.id === focId && a.level === 'WAITING').length, 1, 'focused ask_question must emit alert under watchTeam');
    assert.equal(alerts.filter((a) => a.id === workerId && a.level === 'WAITING').length, 1, 'swarm worker ask_question must emit alert under watchTeam');

    // Switch watchTeam to finId and complete >=3m turn -> finished emitted immediately
    store.state({ focusId: finId });
    assert.equal(store.teamWatchers.has(finFile), true);
    await sleep(40);
    appendFileSync(finFile, line({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(Date.now()), content: '全部重构已完成并验证通过。' }));
    await sleep(180);
    assert.equal(finished.filter((f) => f.id === finId).length, 1, 'focused long turn must emit finished under watchTeam');
  } finally {
    store.stop();
  }
});

test('temporal-skew replay: Observed Generation + causal read barrier + 5s Pending-to-Firing prevents de4e3aa4 false HALTED while detecting real halts', () => {
  const t0 = Date.now() - 2 * MIN;
  // 1) Stale server restart notice followed by healthy planner steps clears restartAt (Observed Generation)
  const r = createRun('de4-repro');
  [
    { step_index: 486, type: 'USER_INPUT', status: 'DONE', created_at: iso(t0), content: '<USER_REQUEST>只读调研</USER_REQUEST>' },
    { step_index: 487, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(t0 + S), content: '<SYSTEM_MESSAGE>[Message] priority=MESSAGE_PRIORITY_LOW content=[Notice] All your subagents and background tasks have been stopped due to server restart.</SYSTEM_MESSAGE>' },
    { step_index: 489, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(t0 + 2 * S), tool_calls: [call('read_file', { Path: '/tmp/a' })] },
    { step_index: 496, type: 'GENERIC', status: 'DONE', created_at: iso(t0 + 42 * S), content: `Created At: ${iso(t0 + 41 * S)}\nCompleted At: ${iso(t0 + 42 * S)}\nok` },
  ].forEach((row) => applyRow(r, row));
  assert.equal(Number.isNaN(r.restartAt), true, 'valid PLANNER_RESPONSE invalidates stale restartAt');
  assert.equal(assess(r, { now: t0 + 84 * S, lsStatus: 'CASCADE_RUN_STATUS_IDLE', termination: 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL' }).level, 'OK');

  // 2) Pending-to-Firing 5s hysteresis + Read-Your-Writes causal barrier on real ERROR + late disk flush
  const id = uuid(10);
  const file = writeConv(id, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(t0), content: '<USER_REQUEST>run</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(t0 + S), tool_calls: [call('read_file', { Path: '/x' })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(t0 + 2 * S), content: 'ok' },
  ]);
  const store = new Store();
  const alerts = [];
  store.on('alert', (a) => alerts.push(a));
  store.scan();
  const c = store.convs.get(id);
  c.ls = { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 3, lastModifiedTime: iso(t0 + 2 * S) };
  c.lsAt = t0 + 3 * S;
  store.evaluate(t0 + 5 * S);

  // Hub flips IDLE + ERROR at t0+50s with stepCount=4 while final row 3 is already written on disk (not yet tailed)
  appendFileSync(file, line({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(t0 + 50 * S), content: 'Recovered and done.' }));
  c.ls = { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 4, termination: 'EXECUTOR_TERMINATION_REASON_ERROR', lastModifiedTime: iso(t0 + 50 * S) };
  c.lsAt = t0 + 50 * S;
  c.idleSince = t0 + 40 * S;
  c._evalDirty = true;
  store.evaluate(t0 + 51 * S);
  assert.equal(c.verdict.level, 'OK', 'causal read barrier ingests final row before judging');
  assert.equal(alerts.length, 0);

  // 3) Real halt with idleSince < 5s stays pending (OK), then fires at >= 5s
  const r2 = createRun('halt-for');
  [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(t0), content: '<USER_REQUEST>go</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'ERROR', error: 'stream reading error: unexpected EOF', created_at: iso(t0 + 2 * S) },
  ].forEach((row) => applyRow(r2, row));
  assert.equal(assess(r2, { now: t0 + 40 * S, lsStatus: 'CASCADE_RUN_STATUS_IDLE', idleSince: t0 + 38 * S }).level, 'OK', 'within 5s haltFor stays pending');
  assert.equal(assess(r2, { now: t0 + 40 * S + DEFAULTS.haltFor, lsStatus: 'CASCADE_RUN_STATUS_IDLE', idleSince: t0 + 38 * S }).level, 'HALTED', 'fires after 5s continuous IDLE');
});

test('Tolerant Reader: Antigravity 2.37 row.error (ERROR_MESSAGE & failed PLANNER_RESPONSE) classifies 429 as QUOTA and reads Hub s.killed', () => {
  const t0 = Date.now() - 2 * MIN;
  const r = createRun('ag-237-err');
  applyRow(r, { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(t0), content: '<USER_REQUEST>work</USER_REQUEST>' });
  applyRow(r, { step_index: 1, type: 'PLANNER_RESPONSE', status: 'ERROR', error: 'API error: 429 RESOURCE_EXHAUSTED quota exhausted', created_at: iso(t0 + 2 * S) });
  applyRow(r, { step_index: 2, type: 'ERROR_MESSAGE', status: 'DONE', error: 'API error (attempt 1): 429 RESOURCE_EXHAUSTED quota exhausted', created_at: iso(t0 + 5 * S) });
  assert.match(r.activeError.brief, /429 RESOURCE_EXHAUSTED/);
  assert.doesNotMatch(r.activeError.brief, /无详情|no details/);
  const v = assess(r, { now: t0 + 50 * S, lsStatus: 'CASCADE_RUN_STATUS_IDLE', termination: 'EXECUTOR_TERMINATION_REASON_UNSPECIFIED' });
  assert.equal(v.level, 'QUOTA');

  // Hub top-level s.killed marks subagent killed even without subagents/*.json
  const kid = uuid(11);
  writeConv(kid, [{ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(t0), content: '<USER_REQUEST>k</USER_REQUEST>' }]);
  const store = new Store();
  store.scan();
  store._applySummary(store.convs.get(kid), { status: 'CASCADE_RUN_STATUS_IDLE', killed: true, trajectoryMetadata: {} }, Date.now());
  assert.equal(store._metaOf(store.convs.get(kid)).killed, true);
});

test('closed-loop notification probe, failure surfacing, and 60s HID idle DND exemption', async () => {
  assert.equal(HID_IDLE_EXEMPT_MS, 60_000);
  if (process.platform === 'darwin') {
    const ms = hidIdleMs(() => '    | | |   "HIDIdleTime" = 75000000000\n');
    assert.equal(ms, 75_000);
  }
  const prev = process.env.BETTER_VIEW_NOTIFY;
  delete process.env.BETTER_VIEW_NOTIFY;
  try {
    const probed = await checkNotifyAuth((_bin, _args, _opt, cb) => cb({ code: 2, message: 'denied' }, 'denied\n', 'notify-auth-denied'), { ensure: () => '/mock/BetterViewNotify' });
    if (process.platform === 'darwin') {
      assert.equal(probed.ok, false);
      assert.equal(probed.status, 'denied');
    }

    const store = new EventEmitter();
    let health = null;
    store.setNotifyHealth = (h) => { health = h; };
    const sent = [], diags = [];
    let fakeIdle = 10_000;
    attachNotifier(store, {
      log: () => {},
      diag: (m) => diags.push(m),
      lease: () => true,
      wait: 5,
      front: () => 'com.google.antigravity',
      idleMs: () => fakeIdle,
      probe: async () => ({ ok: false, status: 'denied', detail: 'notify-auth-denied' }),
      send: (title, sub, body, _r, opt) => { sent.push({ title, sub, body }); opt?.onResult?.(false, 'notify-auth-denied', 2); },
    });
    await sleep(20);
    if (process.platform === 'darwin') {
      assert.equal(health?.status, 'denied');
      assert.ok(diags.some((d) => /notify probe denied/.test(d)));

      // Active user (idle=10s < 60s) on focused session -> suppressed
      store.emit('alert', { level: 'WAITING', title: 'Focus', evidence: ['q?'], isFocused: true });
      await sleep(25);
      assert.equal(sent.length, 0);
      assert.ok(diags.some((d) => /notify suppressed/.test(d)));

      // Away user (idle=65s >= 60s) on focused session -> DND exempted & delivered!
      fakeIdle = 65_000;
      store.emit('alert', { level: 'WAITING', title: 'Focus', evidence: ['q?'], isFocused: true });
      await sleep(25);
      assert.equal(sent.length, 1);
      assert.ok(diags.some((d) => /notify failed \(2\)/.test(d)));
    }
  } finally {
    if (prev !== undefined) process.env.BETTER_VIEW_NOTIFY = prev;
  }
});

test('event-driven idle sleep suspends timers when idle and wakes via recursive FSEvents on new conversation; working-set watches newest active children', async () => {
  // Test working-set 24-handle priority on 27-member team directly on shared AG
  const now = Date.now(), bigRoot = uuid(50), staleId = uuid(49);
  // Real-world regression: a 5-day-old abandoned open turn without LS must NOT keep polling timers awake
  const staleAt = now - 5 * 86400 * S;
  const staleFile = writeConv(staleId, [{ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(staleAt), content: '<USER_REQUEST>abandoned 5d ago</USER_REQUEST>' }]);
  utimesSync(staleFile, staleAt / 1000, staleAt / 1000);
  writeConv(bigRoot, [{ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(now - 90 * S), content: '<USER_REQUEST>big</USER_REQUEST>' }], 'Big Team', now + 20_000);
  const subDir = join(AG, 'brain', bigRoot, '.system_generated', 'subagents');
  mkdirSync(subDir, { recursive: true });
  let activeNewestFile;
  for (let i = 1; i <= 26; i++) {
    const cid = uuid(50 + i);
    const active = i === 26;
    const f = writeConv(cid, [
      { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(now - 90 * S + i * S), content: `sender=${bigRoot} content=sub ${i}` },
      active
        ? { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 1000), tool_calls: [call('run_command', { CommandLine: 'npm test' })] }
        : { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 89 * S + i * S), content: 'done' },
    ]);
    writeFileSync(join(subDir, `${cid}.json`), JSON.stringify({ conversationId: cid, state: i <= 10 ? 'SUBAGENT_STATE_KILLED' : 'SUBAGENT_STATE_ALIVE', subagentDescriptor: { typeName: 'image-generator', role: `Artist ${i}` } }));
    if (active) activeNewestFile = f;
  }
  const store = new Store({ idleUiMs: 80 });
  try {
    store.start();
    store.scan();
    store.state({ focusId: bigRoot });
    assert.equal(store.teamWatchers.has(activeNewestFile), true, 'working-set 24-handle budget must watch newest active child #26');
    assert.ok(store.timers.length > 0, 'active turn keeps timers running');

    // Close all active turns EXCEPT the 5-day-old abandoned staleId -> timers still sleep once idleUiMs expires
    for (const c of store.convs.values()) if (c.id !== staleId && c.run.lastRow) c.run.lastRow.final = true;
    store._lastUiAt = 0;
    store._syncTimers();
    assert.equal(store.timers.length, 0, 'idle mode with no panel & only stale open turns must suspend all polling timers');

    // On macOS, creating a brand-new nested transcript wakes Store via recursive FSEvents!
    if (process.platform === 'darwin') {
      const freshId = uuid(99);
      writeConv(freshId, [{ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(Date.now()), content: '<USER_REQUEST>wake up</USER_REQUEST>' }]);
      for (let i = 0; i < 20 && !store.convs.has(freshId); i++) await sleep(25);
      assert.equal(store.convs.has(freshId), true, 'recursive FSEvents must discover new nested transcript while idle');
      assert.ok(store.timers.length > 0, 'new open turn wakes active timers immediately');
    }
  } finally {
    store.stop();
  }
});

test('UI bundle includes dismissible notification permission bar (.nbar) and progressive subagent rollup (.fold-pill)', () => {
  const html = appHtml();
  assert.match(html, /nbar/);
  assert.match(html, /nh-dismiss/);
  assert.match(html, /系统通知未开启|Notifications off/);
  assert.match(html, /fold-pill/);
  assert.match(html, /foldedGroups/);
  assert.match(html, /<span class="qlbl"><\/span><span class="qrst num"><\/span><b class="num"><\/b>/);
  assert.match(html, /data-reset/);
});
