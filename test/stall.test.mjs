import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRun, applyRow } from '../sidecars/panel/lib/reducer.mjs';
import { assess, DEFAULTS, ALERT_LEVELS } from '../sidecars/panel/lib/stall.mjs';
import { notify, alertText, groupText, finishedText } from '../sidecars/panel/lib/notify.mjs';

const T0 = Date.parse('2026-11-16T10:00:00Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const local = (s) => new Date(T0 + s * 1000).toISOString().replace('Z', '+00:00');
let step = 0;
const row = (type, s, extra = {}) => ({ step_index: step++, type, status: 'DONE', source: 'MODEL', created_at: at(s), ...extra });
const call = (name, args = {}) => ({ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, JSON.stringify(v)])) });
const tool = (s, dur, extra = {}) => row('GENERIC', s, { content: `Created At: ${local(s)}\nCompleted At: ${local(s + dur)}\nCommand exited with code 0.`, ...extra });
const S = 1000, MIN = 60_000;
const RUNNING = 'CASCADE_RUN_STATUS_RUNNING', IDLE = 'CASCADE_RUN_STATUS_IDLE';
const HOOK = 'EXECUTOR_TERMINATION_REASON_TERMINAL_CUSTOM_HOOK';

function build(rows, seenAtLast) {
  step = 0;
  const r = createRun('c1');
  rows.forEach((x, i) => applyRow(r, x, i === rows.length - 1 ? seenAtLast : undefined));
  return r;
}
const user = (s) => row('USER_INPUT', s, { content: '<USER_REQUEST>go</USER_REQUEST>' });
const planner = (s, calls = []) => row('PLANNER_RESPONSE', s, { input_tokens: 10, output_tokens: 5, tool_calls: calls, content: calls.length ? '' : 'done' });

test('row timing: GENERIC ends at Completed At, a pending tool starts when its planner row landed', () => {
  const r = build([user(0), planner(1, [call('run_command', { toolSummary: 'build' })]), tool(20, 30), planner(51, [call('run_command', { toolSummary: 'test' })])], T0 + 70 * S);
  assert.equal(r.steps.find((s) => s.brief === 'build').endedAt, T0 + 50 * S);
  assert.equal(r.pending[0].startedAt, T0 + 70 * S);
  assert.equal(r.lastRowAt, T0 + 70 * S);
});

test('CHECKPOINT and ERROR_MESSAGE rows become system steps; activeError clears on recovery', () => {
  const r = build([user(0), row('CHECKPOINT', 5, { source: 'SYSTEM', content: '# Resuming from a compaction\n...' }),
    row('ERROR_MESSAGE', 9, { content: 'Error: Malformed function call\nRetries remaining: 3' })]);
  assert.equal(r.steps.at(-2).brief, '上下文已压缩，从摘要继续');
  assert.deepEqual([r.lastError.brief, r.lastError.retriesLeft], ['Malformed function call', 3]);
  assert.ok(r.activeError);
  assert.equal(r.compactedAt, T0 + 5 * S);
  applyRow(r, planner(15, [call('read_file', { Path: '/a.js' })]));
  assert.equal(r.activeError, null, 'valid PLANNER_RESPONSE clears recovered activeError');
});

test('/compact ends the turn cleanly; custom hooks and normal running never trigger false alerts', () => {
  const compact = build([
    row('USER_INPUT', 0, { content: '<USER_REQUEST>\n/compact\n</USER_REQUEST>' }),
    row('SYSTEM_MESSAGE', 2, { content: '<SYSTEM_MESSAGE>[Message] sender=system content=[Notice] All your subagents and background tasks have been stopped due to server restart.</SYSTEM_MESSAGE>' }),
    row('CHECKPOINT', 2, { source: 'SYSTEM', content: '# Resuming from a compaction\n...' }),
  ]);
  assert.equal(compact.lastRow.final, true);
  assert.equal(assess(compact, { now: T0 + 90 * S, lsStatus: IDLE, termination: HOOK }).level, 'OK');

  const mid = build([user(0), planner(1, [call('run_command', { toolSummary: 'build' })]), tool(3, 5), row('CHECKPOINT', 9, { source: 'SYSTEM', content: '# Resuming from a compaction\n...' })]);
  assert.equal(assess(mid, { now: T0 + 90 * S, lsStatus: IDLE, termination: HOOK }).level, 'OK');
  assert.equal(assess(mid, { now: T0 + 90 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_ERROR' }).level, 'HALTED');
});

test('running tools, long thinking, and transient retries while RUNNING stay OK (zero speculative alerts)', () => {
  const r = build([user(0), planner(1, [call('run_command', { toolSummary: 'pnpm install' })])], T0 + 2 * S);
  assert.equal(assess(r, { now: T0 + 15 * MIN, lsStatus: RUNNING }).level, 'OK');
  const think = build([user(0), planner(1, [call('read_file', { Path: '/a' })]), tool(3, 1)]);
  assert.equal(assess(think, { now: T0 + 15 * MIN, lsStatus: RUNNING }).level, 'OK');
  const retry = build([user(0), planner(1, [call('read_file', { Path: '/a' })]), tool(3, 1), row('ERROR_MESSAGE', 10, { content: '' })]);
  assert.equal(assess(retry, { now: T0 + 5 * MIN, lsStatus: RUNNING }).level, 'OK');
  // Offline / no LS never fabricates HALTED or STALLED on old files
  assert.equal(assess(think, { now: T0 + 4 * 3600 * S }).level, 'OK');
});

test('hub idle with real error/restart → HALTED (or QUOTA on quota error); USER_CANCELED → STOPPED', () => {
  const r = build([user(0), planner(1, [call('run_command', { toolSummary: 'deploy' })])], T0 + 2 * S);
  assert.equal(assess(r, { now: T0 + 10 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_ERROR' }).level, 'OK', 'grace holds for 30s');
  const v = assess(r, { now: T0 + 60 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_ERROR', hubRestart: { at: T0 + 30 * S, from: 1, to: 2 } });
  assert.equal(v.level, 'HALTED');
  assert.match(v.evidence.join('\n'), /未返回的工具：命令 deploy[\s\S]*终止原因：ERROR[\s\S]*pid 1 → 2/);
  assert.equal(assess(r, { now: T0 + 60 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_USER_CANCELED' }).level, 'STOPPED');
  assert.equal(assess(r, { now: T0 + 60 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL' }).level, 'OK', 'benign NO_TOOL_CALL never HALTED');

  const qErr = build([user(0), planner(1, [call('read_file', { Path: '/a' })]), tool(2, 1), row('ERROR_MESSAGE', 5, { content: 'Error: 429 RESOURCE_EXHAUSTED quota exhausted' })]);
  assert.equal(assess(qErr, { now: T0 + 60 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_ERROR' }).level, 'QUOTA');
});

test('stop pressed before reply never alarms HALTED even with stale ERROR termination', () => {
  const noReply = build([user(0), planner(1), row('USER_INPUT', 100, { content: '<USER_REQUEST>next</USER_REQUEST>' })], T0 + 101 * S);
  const v = assess(noReply, { now: T0 + 200 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_ERROR' });
  assert.equal(v.level, 'STOPPED');
  assert.ok(!ALERT_LEVELS.has(v.level));
});

test('hub process gone mid-turn → DEAD; finished turn stays OK', () => {
  const open = build([user(0), planner(1, [call('run_command', { toolSummary: 'x' })])]);
  assert.equal(assess(open, { now: T0 + 5 * S, hubGone: true }).level, 'DEAD');
  const done = build([user(0), planner(1)]);
  for (const ctx of [{ hubGone: true }, { lsStatus: IDLE }, { lsStatus: RUNNING }, {}]) {
    assert.equal(assess(done, { now: T0 + 3 * 3600 * S, ...ctx }).level, 'OK', JSON.stringify(ctx));
  }
});

test('waiting on user decision is WAITING even when hub reports idle/waiting, unless canceled or killed', () => {
  const q = build([user(0), planner(1, [call('ask_question', { questions: [{ question: 'which?', options: ['a', 'b'] }] })])]);
  assert.equal(q.pending[0].brief, 'which?');
  assert.equal(assess(q, { now: T0 + 3600 * S, lsStatus: IDLE }).level, 'WAITING');
  assert.equal(assess(q, { now: T0 + 60 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_USER_CANCELED' }).level, 'STOPPED');
  assert.equal(assess(q, { now: T0 + 60 * S, lsStatus: IDLE, killed: true }).level, 'OK');
});

test('quiet background task and daemon restart after finished turn stay OK; mid-turn restart alerts HALTED', () => {
  const daemonRestart = build([
    user(0), planner(1, [call('run_command', { CommandLine: 'node src/server.mjs', IsDaemon: true })]),
    row('GENERIC', 2, { status: 'RUNNING', content: `Created At: ${local(2)}\nTool is running as a background task with task id: c1/task-2` }),
    planner(3),
    row('SYSTEM_MESSAGE', 10, { source: 'SYSTEM', content: '<SYSTEM_MESSAGE>\n[Message] sender=system priority=MESSAGE_PRIORITY_NORMAL content=[Notice] All your background tasks have been stopped due to server restart.\n</SYSTEM_MESSAGE>' }),
  ], T0 + 10 * S);
  assert.equal(daemonRestart.bg.get('c1/task-2').status, 'ORPHANED');
  assert.equal(daemonRestart.lastRow.final, true);
  assert.equal(assess(daemonRestart, { now: T0 + 200 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL' }).level, 'OK');

  const midTurnRestart = build([
    user(0), planner(1, [call('run_command', { CommandLine: 'node src/server.mjs', IsDaemon: true })]),
    row('GENERIC', 2, { status: 'RUNNING', content: `Created At: ${local(2)}\nTool is running as a background task with task id: c1/task-2` }),
    row('SYSTEM_MESSAGE', 10, { source: 'SYSTEM', content: '<SYSTEM_MESSAGE>\n[Message] sender=system priority=MESSAGE_PRIORITY_NORMAL content=[Notice] All your background tasks have been stopped due to server restart.\n</SYSTEM_MESSAGE>' }),
  ], T0 + 10 * S);
  assert.equal(assess(midTurnRestart, { now: T0 + 200 * S, lsStatus: IDLE, termination: 'EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL' }).level, 'HALTED');
});

test('native Better View notifier passes argv cleanly with sound & id, never invokes osascript', () => {
  const calls = [];
  const prev = process.env.BETTER_VIEW_NOTIFY;
  delete process.env.BETTER_VIEW_NOTIFY;
  try {
    const t = alertText({ id: 'c1', level: 'WAITING', waitingKind: 'decision', title: 'better-view / 调优', evidence: ['选 A 还是 B？'], hint: '去回答' });
    const sent = notify(t.title, t.subtitle, t.body, (...a) => calls.push(a), { id: t.id, ensure: () => '/mock/BetterViewNotify' });
    if (process.platform !== 'darwin') return assert.equal(sent, false);
    const [bin, args] = calls[0];
    assert.equal(bin, '/mock/BetterViewNotify');
    assert.doesNotMatch(bin, /osascript/);
    assert.deepEqual(args, ['--send', '需要决策', 'better-view / 调优', '选 A 还是 B？', '1', 'bv:WAITING:c1']);

    const q = alertText({ id: 'quota:Claude|5h', level: 'QUOTA', title: 'Claude · 5 小时', evidence: ['1h 20m 后重置'] });
    assert.deepEqual([q.title, q.subtitle, q.body], ['额度已耗尽', 'Claude · 5 小时', '1h 20m 后重置']);

    const g = groupText('DEAD', [{ level: 'DEAD', title: 'a', evidence: ['e'] }, { level: 'DEAD', title: 'b', evidence: ['e'] }]);
    assert.deepEqual([g.title, g.subtitle, g.body], ['Antigravity 已退出（2 个）', 'a、b', 'e']);

    const fin = finishedText({ id: 'c1', title: 'better-view', turnMs: 5 * MIN, summary: '测试全绿' });
    assert.deepEqual([fin.title, fin.subtitle, fin.body], ['任务已完成', 'better-view · 用时 5 分钟', '测试全绿']);
  } finally {
    if (prev !== undefined) process.env.BETTER_VIEW_NOTIFY = prev;
  }
});
