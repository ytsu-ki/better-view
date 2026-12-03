// Hardening & regression suite for Better View v0.9.2:
// F1 hub SSRF/PID guard, F2 checklist traversal/unapproved/symlink/size guard, F3 0o700/0o600 permissions,
// F4 protobuf varint/truncation bounds, F6 baseline halt silence, F7 cross-session WAITING, F8 stale BG_TASK expiry,
// F10 lazy relang + buildFail negative cache, F11 topoKey DB mtime stamp, superseded subagent clearing, and floor countdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, statSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';

const AG = mkdtempSync(join(tmpdir(), 'bv-v092-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';
process.env.BETTER_VIEW_PREFS = join(AG, 'prefs.json');
process.env.BETTER_VIEW_QUOTA_CACHE = join(AG, 'quota.json');
process.env.BETTER_VIEW_LEASE = join(AG, 'lease.json');

const { findEndpoint, isAlive } = await import('../sidecars/panel/lib/hub.mjs');
const { createRun, applyRow, phaseOf } = await import('../sidecars/panel/lib/reducer.mjs');
const { readProgress } = await import('../sidecars/panel/lib/checklist.mjs');
const { fields, convSummaries } = await import('../sidecars/panel/lib/ctxdb.mjs');
const { Store } = await import('../sidecars/panel/lib/store.mjs');
const { ensureNotifierApp, takeLease, openNotifySettings, NOTIFY_SETTINGS_URL } = await import('../sidecars/panel/lib/notify.mjs');
const { setLang } = await import('../sidecars/panel/lib/i18n.mjs');
const { appHtml, handle } = await import('../mcp/server.mjs');

const S = 1000, iso = (t) => new Date(t).toISOString();
const uuid = (n) => `00000000-0000-4000-9200-${String(n).padStart(12, '0')}`;
const writeConv = (id, rows, title = `Conv ${id.slice(-2)}`, viewedAt = Date.now(), mtimeMs = null) => {
  const dir = join(AG, 'brain', id, '.system_generated', 'logs'), f = join(dir, 'transcript.jsonl');
  mkdirSync(dir, { recursive: true });
  writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  if (mtimeMs != null) utimesSync(f, mtimeMs / 1000, mtimeMs / 1000);
  mkdirSync(join(AG, 'annotations'), { recursive: true });
  writeFileSync(join(AG, 'annotations', `${id}.pbtxt`), `title: "${title}" last_user_view_time: { seconds: ${Math.floor(viewedAt / 1000)} nanos: ${(viewedAt % 1000) * 1e6} }\n`);
};

test('F1: hub.mjs rejects non-positive PIDs, malformed/SSRF httpPort, and non-loopback env LS address', () => {
  assert.equal(isAlive(0), false);
  assert.equal(isAlive(-1), false);
  assert.equal(isAlive(NaN), false);
  assert.equal(isAlive(process.pid), true);

  const prevNoHub = process.env.BETTER_VIEW_NO_HUB;
  delete process.env.BETTER_VIEW_NO_HUB;
  try {
    const cases = [
      { pid: process.pid, httpPort: '80@evil.example:443/pwn#', csrfToken: 'tok' },
      { pid: process.pid, httpPort: -1, csrfToken: 'tok' },
      { pid: process.pid, httpPort: 70000, csrfToken: 'tok' },
      { pid: 0, httpPort: 8080, csrfToken: 'tok' },
      { pid: -1, httpPort: 8080, csrfToken: 'tok' },
    ];
    for (const [i, obj] of cases.entries()) {
      const d = join(AG, `hub-bad-${i}`); mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'hub_1.json'), JSON.stringify(obj));
      assert.equal(findEndpoint({ dir: d }), null);
    }
    const okDir = join(AG, 'hub-ok'); mkdirSync(okDir, { recursive: true });
    writeFileSync(join(okDir, 'hub_1.json'), JSON.stringify({ pid: process.pid, httpPort: 18080, csrfToken: 'tok' }));
    assert.equal(findEndpoint({ dir: okDir })?.base, 'http://127.0.0.1:18080');

    process.env.ANTIGRAVITY_LS_ADDRESS = 'https://evil.example:8443';
    process.env.ANTIGRAVITY_CSRF_TOKEN = 'tok';
    assert.equal(findEndpoint(), null);
    process.env.ANTIGRAVITY_LS_ADDRESS = 'http://127.0.0.1:18081/ignored';
    assert.equal(findEndpoint()?.base, 'http://127.0.0.1:18081');
  } finally {
    delete process.env.ANTIGRAVITY_LS_ADDRESS;
    delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    process.env.BETTER_VIEW_NO_HUB = prevNoHub;
  }
});

test('F2: reducer + checklist reject .. traversal, unapproved writes, symlinks, and oversized files', () => {
  const dir = join(AG, 'ck-sec');
  mkdirSync(join(dir, '.agents'), { recursive: true });
  mkdirSync(join(dir, 'outside'), { recursive: true });
  writeFileSync(join(dir, 'outside', 'task.md'), '- [x] secret\n');
  symlinkSync(join(dir, 'outside', 'task.md'), join(dir, '.agents', 'task.md'));
  writeFileSync(join(dir, '.agents', 'plan.md'), '- [ ] big\n'.repeat(60_000)); // > 512 KB

  // Path traversal rejected
  const r1 = createRun(uuid(1));
  applyRow(r1, { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(Date.now()), tool_calls: [{ name: 'write_file', args: { Path: `${dir}/.agents/../outside/task.md` } }] });
  applyRow(r1, { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(Date.now()), content: 'ok' });
  assert.equal(r1.checklistFile, null);

  // Unapproved/errored write does not persist checklistFile or step.path
  const r2 = createRun(uuid(2));
  const okPath = join(dir, '.agents', 'ok.md');
  writeFileSync(okPath, '- [x] valid\n');
  applyRow(r2, { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(Date.now()), tool_calls: [{ name: 'write_file', args: { Path: join(dir, '.agents', 'todo.md') } }] });
  assert.equal(r2.checklistFile, null, 'checklistFile must not be trusted before GENERIC succeeds');
  applyRow(r2, { step_index: 2, type: 'GENERIC', status: 'ERROR', created_at: iso(Date.now()), content: 'Tool execution was canceled' });
  assert.equal(r2.checklistFile, null);
  assert.equal(r2.steps.at(-1).path, undefined);

  // Symlink and >512 KB files rejected by readProgress
  assert.equal(readProgress(join(dir, '.agents', 'task.md')), null, 'symlink must not be followed');
  assert.equal(readProgress(join(dir, '.agents', 'plan.md')), null, '>512 KB checklist must be rejected');
  assert.equal(readProgress(okPath)?.items.length, 1);
});

test('F3 & F4: protobuf bounds checks throw cleanly; state files created with 0o600/0o700', () => {
  assert.throws(() => fields(Buffer.from([0x09, 0x01, 0x02])), /truncated/);
  assert.throws(() => fields(Buffer.from([0x0d, 0xaa])), /truncated/);
  assert.throws(() => fields(Buffer.concat([Buffer.from([0x08]), Buffer.alloc(12, 0x80), Buffer.from([0x00])])), /overlong/);
  assert.throws(() => fields(Buffer.concat([Buffer.from([0x0a]), Buffer.alloc(12, 0x80), Buffer.from([0x00]), Buffer.from('AA')])), /overlong/);

  const privPrefs = join(AG, 'priv', 'prefs.json');
  setLang('zh', privPrefs);
  assert.equal(statSync(join(AG, 'priv')).mode & 0o777, 0o700);
  assert.equal(statSync(privPrefs).mode & 0o777, 0o600);

  const privLease = join(AG, 'priv-lease', 'lease.json');
  takeLease(privLease);
  assert.equal(statSync(join(AG, 'priv-lease')).mode & 0o777, 0o700);
  assert.equal(statSync(privLease).mode & 0o777, 0o600);
});

test('F6, F7, F8, F10, F11 & Master bugs: baseline silence, superseded subagent clearing, stale BG_TASK expiry, lazy relang, buildFail negative cache & topoKey stamp', () => {
  const now = Date.now();
  // F8: stale 3h BG_TASK expires to IDLE when LS is not busy
  const bgRun = createRun(uuid(10));
  applyRow(bgRun, { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(now - 3 * 3600 * S), content: '<USER_REQUEST>bg</USER_REQUEST>' });
  applyRow(bgRun, { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 3 * 3600 * S), tool_calls: [{ name: 'run_command', args: { CommandLine: 'sleep 1' } }] });
  applyRow(bgRun, { step_index: 2, type: 'GENERIC', status: 'RUNNING', created_at: iso(now - 3 * 3600 * S), content: 'background task with task id: c/task-1' });
  applyRow(bgRun, { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 3 * 3600 * S + 2000), content: 'done', tool_calls: [] });
  assert.equal(phaseOf(bgRun, now, 'CASCADE_RUN_STATUS_IDLE'), 'IDLE');

  // F6 + Superseded subagent (carbon-audit regression):
  // Parent started a new turn at now-60s AFTER child halted at now-600s -> child alert must clear to OK & activeChildren === 0!
  const rootId = uuid(20), subId = uuid(21), oldHaltId = uuid(22);
  writeConv(rootId, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(now - 900 * S), content: '<USER_REQUEST>first turn</USER_REQUEST>' },
    { step_index: 1, type: 'USER_INPUT', status: 'DONE', created_at: iso(now - 60 * S), content: '<USER_REQUEST>second turn</USER_REQUEST>' },
    { step_index: 2, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 50 * S), content: 'all good', tool_calls: [] },
  ], 'Carbon Audit', now - 50 * S);
  writeConv(subId, [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: iso(now - 890 * S), content: `sender=${rootId} content=sub` },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 610 * S), tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(now - 600 * S), content: 'ok' },
  ], 'Sub Reviewer', now - 600 * S, now - 600 * S);
  // Pre-existing 20m-old halted standalone session must NOT fire a spurious startup alert after 5s!
  writeConv(oldHaltId, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: iso(now - 1200 * S), content: '<USER_REQUEST>old halt</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(now - 1190 * S), tool_calls: [{ name: 'run_command', args: { CommandLine: 'x' } }] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: iso(now - 1180 * S), content: 'ok' },
  ], 'Old Halt', now - 1180 * S, now - 1180 * S);

  const store = new Store();
  const alerts = [];
  store.on('alert', (a) => alerts.push(a));
  store.scan();
  store._applySummary(store.convs.get(subId), { status: 'CASCADE_RUN_STATUS_IDLE', latestExecutorTerminationReason: 'EXECUTOR_TERMINATION_REASON_ERROR', trajectoryMetadata: { parentConversationId: rootId } }, now);
  store._applySummary(store.convs.get(oldHaltId), { status: 'CASCADE_RUN_STATUS_IDLE', latestExecutorTerminationReason: 'EXECUTOR_TERMINATION_REASON_ERROR', trajectoryMetadata: {} }, now);
  store.evaluate(now); // baseline
  assert.equal(store.convs.get(subId).verdict.level, 'OK', 'superseded subagent from earlier turn must clear to OK');
  assert.equal(store.activeChildren(store.convs.get(rootId)), 0, 'idle subagent must not count as active child');
  assert.equal(store.convs.get(oldHaltId).verdict.level, 'HALTED', 'pre-existing 20m halt classified on baseline immediately');
  store.evaluate(now + 6000); // 6s later: zero spurious startup alerts!
  assert.equal(alerts.length, 0, 'pre-existing halt must never fire spurious startup alert 6s after boot');

  // F10: lazy relang marks convs dirty without eagerly reading every file, and re-ingests focused conv on state()
  const prevEnvLang = process.env.BETTER_VIEW_LANG;
  delete process.env.BETTER_VIEW_LANG;
  try {
    const nextLang = store.lang === 'zh' ? 'en' : 'zh';
    store.setLang(nextLang);
    assert.equal(store.convs.get(oldHaltId)._langDirty, true, 'non-focused conv remains lazily dirty');
    store.state({ focusId: rootId });
    assert.equal(store.convs.get(rootId)._langDirty, false, 'focused conv re-ingested on demand');
    assert.equal(store.convs.get(oldHaltId)._langDirty, true, 'untouched conv stays lazy');
  } finally {
    if (prevEnvLang !== undefined) process.env.BETTER_VIEW_LANG = prevEnvLang;
  }

  // F10: ensureNotifierApp negative-caches build failure (missing CLT) so it tries only once
  if (process.platform === 'darwin') {
    let calls = 0;
    const missPath = join(AG, 'NoClt.app');
    const badExec = () => { calls++; throw new Error('ENOENT'); };
    ensureNotifierApp(missPath, badExec);
    ensureNotifierApp(missPath, badExec);
    assert.equal(calls, 1, 'failed swiftc build must be negative-cached');
  }

  // F11: convSummaries attaches _stamp mtime to Map
  const sdbFile = join(AG, 'conversation_summaries.db');
  const sdb = new DatabaseSync(sdbFile);
  sdb.exec('CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, parent_conversation_id TEXT)');
  sdb.prepare('INSERT INTO conversation_summaries VALUES (?, ?)').run(rootId, null);
  sdb.close();
  const dbMap = convSummaries(sdbFile);
  assert.ok(typeof dbMap._stamp === 'number' && dbMap._stamp > 0);
  store.stop();
});

test('UI bundle v0.9.2 includes Option B switcher, alert dropdown, quota ring zero-track, expand-to-copy, and floor countdown', () => {
  const html = appHtml();
  assert.match(html, /id="sw-btn"/);
  assert.match(html, /sess-menu/);
  assert.match(html, /others-menu/);
  assert.match(html, /OTHER_ALERT/);
  assert.match(html, /trk-in/);
  assert.match(html, /Math\.floor\(ms \/ 60_000\)/);
  assert.match(html, /renderTip/);
  assert.match(html, /keepRise/);
  assert.match(html, /open_notify_settings/);
  assert.match(html, /nbar-go/);
  assert.ok(Buffer.byteLength(html, 'utf8') < 100_000);
  let openedArgs = null;
  const opened = openNotifySettings((bin, args) => { openedArgs = { bin, args }; });
  if (process.platform === 'darwin') {
    assert.equal(opened, true);
    assert.deepEqual(openedArgs, { bin: '/usr/bin/open', args: [NOTIFY_SETTINGS_URL] });
  }
  assert.equal(handle('tools/call', { name: 'open_notify_settings', arguments: {} }, { openNotifySettings: () => true }).structuredContent.ok, true);
});
