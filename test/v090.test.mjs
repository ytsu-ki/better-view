// Tests for Better View v0.9.0: universal host-native topology (Swarm, Teamwork, Browser, future plugins),
// killed subagent archiving, swarm_wait & TERMINAL_CUSTOM_HOOK parking, pending queue drift & stale error fixes,
// deterministic zero-noise alert contract, 0% quota exhaustion, and native macOS Better View notifier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';

const AG = mkdtempSync(join(tmpdir(), 'bv-v090-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';

const { createRun, applyRow, phaseOf, turnOpen } = await import('../sidecars/panel/lib/reducer.mjs');
const { assess, ALERT_LEVELS } = await import('../sidecars/panel/lib/stall.mjs');
const { familyOf, shortName } = await import('../sidecars/panel/lib/team.mjs');
const { Store } = await import('../sidecars/panel/lib/store.mjs');
const { notify, alertText, finishedText } = await import('../sidecars/panel/lib/notify.mjs');
const { appHtml } = await import('../mcp/server.mjs');

const T0 = Date.parse('2026-12-01T18:00:00Z');
const iso = (s) => new Date(T0 + s * 1000).toISOString();
const line = (o) => JSON.stringify(o) + '\n';
const call = (name, args = {}) => ({ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, JSON.stringify(v)])) });

function writeTranscript(id, rows) {
  const dir = join(AG, 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'transcript.jsonl'), rows.map(line).join(''));
}

test('swarm_wait + TERMINAL_CUSTOM_HOOK cleanly parks the turn and never triggers HALTED or STALLED', () => {
  const r = createRun('w-monitor');
  const rows = [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(0), content: '<SYSTEM_MESSAGE>\n[Message] sender=system content=[swarm] Monitor the board\n</SYSTEM_MESSAGE>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(5), tool_calls: [call('post_message', { text: 'watching' }), call('swarm_wait', { since: 1 })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(6), content: `Created At: ${iso(6)}\nCompleted At: ${iso(6)}\nposted` },
    { step_index: 3, type: 'GENERIC', status: 'DONE', created_at: iso(7), content: `Created At: ${iso(7)}\nCompleted At: ${iso(7)}\nparked` },
  ];
  rows.forEach((x) => applyRow(r, x));
  assert.equal(r.parked, true);
  assert.equal(turnOpen(r), false);
  assert.equal(phaseOf(r, T0 + 1800_000, 'CASCADE_RUN_STATUS_IDLE'), 'IDLE');
  assert.equal(phaseOf(r, T0 + 1800_000), 'IDLE', 'offline/evicted parked worker stays IDLE');
  assert.equal(assess(r, { now: T0 + 1800_000, lsStatus: 'CASCADE_RUN_STATUS_IDLE', termination: 'EXECUTOR_TERMINATION_REASON_TERMINAL_CUSTOM_HOOK' }).level, 'OK');
  assert.equal(assess(r, { now: T0 + 1800_000 }).level, 'OK');
});

test('failed PLANNER_RESPONSE, duplicate GENERIC step_index, and recovered ERROR_MESSAGE never drift pending or leak stale errors', () => {
  const r = createRun('w-core');
  [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(0), content: '<SYSTEM_MESSAGE>content=[swarm] build core</SYSTEM_MESSAGE>' },
    // Failed planner response whose tool_calls never ran (real 5da7553a / 75070afe bug)
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'ERROR', created_at: iso(10), tool_calls: [call('write_file', { Path: '/a.js' }), call('edit_file', { Path: '/b.js' })] },
    { step_index: 2, type: 'ERROR_MESSAGE', status: 'DONE', created_at: iso(11), content: '' },
    // Recovery planner response
    { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(20), tool_calls: [call('run_command', { CommandLine: 'npm test' })] },
    // Duplicate step_index GENERIC row (real 678b368b bug)
    { step_index: 4, type: 'GENERIC', status: 'RUNNING', created_at: iso(21), content: `Created At: ${iso(21)}\nTool is running as a background task with task id: w/task-1` },
    { step_index: 4, type: 'GENERIC', status: 'RUNNING', created_at: iso(21), content: `Created At: ${iso(21)}\nTool is running as a background task with task id: w/task-1` },
    { step_index: 5, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(30), tool_calls: [call('swarm_wait', { since: 5 })] },
    { step_index: 6, type: 'GENERIC', status: 'DONE', created_at: iso(31), content: `Created At: ${iso(31)}\nCompleted At: ${iso(31)}\nparked` },
  ].forEach((x) => applyRow(r, x));

  assert.equal(r.pending.length, 0, 'zero pending queue drift');
  assert.equal(r.activeError, null, 'recovered transient error does not leak');
  assert.equal(r.parked, true);
  assert.equal(assess(r, { now: T0 + 900_000, lsStatus: 'CASCADE_RUN_STATUS_IDLE', termination: 'EXECUTOR_TERMINATION_REASON_TERMINAL_CUSTOM_HOOK' }).level, 'OK');
});

test('universal host-native topology fuses subagents/*.json, conversation_summaries.db, and Hub trajectoryMetadata across Swarm & arbitrary plugins', () => {
  const ROOT = '90000001-1111-4111-8111-111111111111';
  const W_LIVE = '90000002-1111-4111-8111-111111111111';
  const W_KILLED = '90000003-1111-4111-8111-111111111111';
  const W_BROWSER = '90000004-1111-4111-8111-111111111111';

  writeTranscript(ROOT, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: '<USER_REQUEST>Build v0.9.0 with swarm</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(5), tool_calls: [call('swarm', { action: 'add', name: 'core-lib' })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(6), content: `Created At: ${iso(6)}\nCompleted At: ${iso(6)}\nspawned` },
  ]);
  writeTranscript(W_LIVE, [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(7), content: '<SYSTEM_MESSAGE>[Message] sender=system content=[swarm] Monitor progress</SYSTEM_MESSAGE>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(10), tool_calls: [call('swarm_wait', { since: 1 })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(11), content: `Created At: ${iso(11)}\nCompleted At: ${iso(11)}\nparked` },
  ]);
  writeTranscript(W_KILLED, [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(8), content: '<SYSTEM_MESSAGE>[Message] sender=system content=[swarm] Refactor core</SYSTEM_MESSAGE>' },
    // Intentionally left with pending tool call to prove killed subagent still resolves to IDLE/OK/archived
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(12), tool_calls: [call('run_command', { CommandLine: 'npm test' })] },
  ]);
  writeTranscript(W_BROWSER, [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(9), content: '<SYSTEM_MESSAGE>[Message] sender=system content=Verify page</SYSTEM_MESSAGE>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(15), content: 'Verified.' },
  ]);

  // Host-native .system_generated/subagents/*.json (covers Swarm + Browser + future plugins without text parsing)
  const subDir = join(AG, 'brain', ROOT, '.system_generated', 'subagents');
  mkdirSync(subDir, { recursive: true });
  writeFileSync(join(subDir, `${W_LIVE}.json`), JSON.stringify({ conversationId: W_LIVE, subagentDescriptor: { typeName: 'worker', role: 'Swarm Worker (monitor)' }, state: 'SUBAGENT_STATE_ALIVE' }));
  writeFileSync(join(subDir, `${W_KILLED}.json`), JSON.stringify({ conversationId: W_KILLED, subagentDescriptor: { typeName: 'worker', role: 'Swarm Worker (core-lib)' }, state: 'SUBAGENT_STATE_KILLED' }));

  // Host-native conversation_summaries.db carries W_BROWSER parent & W_KILLED killed=1
  const db = new DatabaseSync(join(AG, 'conversation_summaries.db'));
  db.exec(`CREATE TABLE conversation_summaries (
    conversation_id text PRIMARY KEY, title text, status text, project_id text, workspace_uris text,
    agent_name text, parent_conversation_id text, nesting_depth integer, not_fully_idle numeric, killed numeric, group_id text, last_modified_time text
  )`);
  const ins = db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  ins.run(ROOT, 'Swarm Run', 'CASCADE_RUN_STATUS_RUNNING', '', '["file:///Users/me/proj"]', '', '', 0, 1, 0, '', iso(20));
  ins.run(W_LIVE, '', 'CASCADE_RUN_STATUS_IDLE', '', '[]', 'monitor', ROOT, 1, 0, 0, '', iso(11));
  ins.run(W_KILLED, '', 'CASCADE_RUN_STATUS_IDLE', '', '[]', 'core-lib', ROOT, 1, 0, 1, '', iso(12));
  ins.run(W_BROWSER, '', 'CASCADE_RUN_STATUS_IDLE', '', '[]', 'browser_verifier', ROOT, 1, 0, 0, '', iso(15));
  db.close();

  const store = new Store();
  store.scan();
  store.evaluate(T0 + 600_000);
  const st = store.state({ focusId: ROOT });

  assert.equal(st.teams.length, 1, 'all 3 children unify into 1 team with 0 orphans');
  const team = st.teams[0];
  assert.equal(team.rootId, ROOT);
  assert.equal(team.isTeam, true);
  assert.equal(team.memberIds.length, 4);
  assert.equal(team.archived, 1, 'killed worker counted as archived');
  assert.equal(team.worst, 'OK', '0 false alerts across swarm/browser/killed members');

  const byId = new Map(st.runs.map((r) => [r.id, r]));
  assert.equal(byId.get(W_LIVE).team.name, 'monitor');
  assert.equal(byId.get(W_LIVE).team.family, 'lead');
  assert.equal(byId.get(W_LIVE).parked, true);
  assert.equal(byId.get(W_LIVE).killed, false);

  assert.equal(byId.get(W_KILLED).team.name, 'core-lib');
  assert.equal(byId.get(W_KILLED).team.family, 'build');
  assert.equal(byId.get(W_KILLED).killed, true);
  assert.equal(byId.get(W_KILLED).turnOpen, false);
  assert.equal(byId.get(W_KILLED).phase, 'IDLE');
  assert.equal(byId.get(W_KILLED).verdict.level, 'OK');

  assert.equal(byId.get(W_BROWSER).team.parentId, ROOT);
  assert.equal(byId.get(W_BROWSER).team.depth, 1);
  assert.equal(familyOf('worker', 'Swarm Worker (verifier)'), 'review');
  assert.equal(shortName('Swarm Worker (ui-ux)', 'ui-ux'), 'ui-ux');
});

test('UI bundle includes archive drawer, deterministic alert levels, and zero removed speculative labels', () => {
  const html = appHtml();
  assert.match(html, /arch-box/);
  assert.match(html, /arch-btn/);
  assert.match(html, /已归档|Archived/);
  assert.match(html, /QUOTA/);
  assert.match(html, /待命|Standby/);
  assert.doesNotMatch(html, /循环暴走|疑似卡住/, 'speculative runaway/stalled UI labels removed');
  assert.equal(ALERT_LEVELS.has('STALLED'), false);
  assert.equal(ALERT_LEVELS.has('RUNAWAY'), false);
  assert.equal(ALERT_LEVELS.has('QUOTA'), true);
  assert.equal(ALERT_LEVELS.has('HALTED'), true);
  assert.equal(ALERT_LEVELS.has('DEAD'), true);
});

test('concise glanceable notifications cover decision, 0% quota, halt, dead, and done without osascript', () => {
  const prev = process.env.BETTER_VIEW_NOTIFY;
  delete process.env.BETTER_VIEW_NOTIFY;
  try {
    const calls = [];
    const dec = alertText({ id: 'c1', level: 'WAITING', waitingKind: 'decision', title: 'proj / task', evidence: ['继续部署吗？'] });
    const quo = alertText({ id: 'q1', level: 'QUOTA', title: 'Gemini · 每周', evidence: ['2d 3h 后重置'] });
    const fin = finishedText({ id: 'c1', title: 'proj / task', turnMs: 4 * 60_000, summary: '已部署完成' });

    assert.match(dec.title, /需要决策|Decision needed/);
    assert.match(quo.title, /额度已耗尽|Quota exhausted/);
    assert.match(fin.title, /任务已完成|Task finished/);

    const ok = notify(quo.title, quo.subtitle, quo.body, (...a) => calls.push(a), { id: quo.id, ensure: () => '/app/BetterViewNotify' });
    if (process.platform === 'darwin') {
      assert.equal(ok, true);
      assert.equal(calls[0][0], '/app/BetterViewNotify');
      assert.equal(calls[0][1][4], '1', 'sound enabled by default');
    }
  } finally {
    if (prev !== undefined) process.env.BETTER_VIEW_NOTIFY = prev;
  }
});

test('checklistOwner ignores killed worker partial nativeSteps & finished incomplete nativeSteps, while preserving file checklists', () => {
  const ROOT = '91000001-1111-4111-8111-111111111111';
  const WORKER = '91000002-1111-4111-8111-111111111111';
  writeTranscript(ROOT, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: '<USER_REQUEST>ship</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(2), tool_calls: [call('update_steps', { steps: [{ title: 'A', status: 'done' }, { title: 'B', status: 'in_progress' }] })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(3), content: 'ok' },
    { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(10), content: 'All finished.' },
  ]);
  writeTranscript(WORKER, [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(4), content: `<SYSTEM_MESSAGE>sender=${ROOT} content=work</SYSTEM_MESSAGE>` },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(5), tool_calls: [call('update_steps', { steps: [{ title: '1', status: 'done' }, { title: '2', status: 'done' }, { title: '3', status: 'done' }, { title: '4', status: 'in_progress' }] })] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(6), content: 'ok' },
  ]);
  const subDir = join(AG, 'brain', ROOT, '.system_generated', 'subagents');
  mkdirSync(subDir, { recursive: true });
  writeFileSync(join(subDir, `${WORKER}.json`), JSON.stringify({ conversationId: WORKER, subagentDescriptor: { typeName: 'worker', role: 'Swarm Worker (ui-ux)' }, state: 'SUBAGENT_STATE_KILLED' }));

  const store = new Store();
  store.scan();
  const st = store.state({ focusId: ROOT });
  const team = st.teams.find((t) => t.rootId === ROOT);
  assert.equal(team.checklistOwner, null, 'finished team must not display stale 3/4 worker or 1/2 root nativeSteps');
  const rootRun = st.runs.find((r) => r.id === ROOT);
  assert.equal(rootRun.progress, 1, 'finished root resolves to 100% progress');
});

test('watching conversations/<id>.db-wal wakes long-poll waiter immediately for live context updates', async () => {
  const CID = '92000001-1111-4111-8111-111111111111';
  writeTranscript(CID, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: '<USER_REQUEST>ctx</USER_REQUEST>' },
  ]);
  const convDir = join(AG, 'conversations');
  mkdirSync(convDir, { recursive: true });
  const store = new Store();
  store.start();
  try {
    const s0 = store.state({ focusId: CID });
    const waitP = store.waitState({ focusId: CID, sinceRev: s0.rev, waitMs: 3000 });
    await new Promise((r) => setTimeout(r, 30));
    writeFileSync(join(convDir, `${CID}.db-wal`), 'wal-flush');
    const s1 = await waitP;
    assert.equal(s1.unchanged, undefined, 'db-wal flush must wake long-poll immediately');
    assert.ok(s1.rev > s0.rev);
  } finally {
    store.stop();
  }
});
