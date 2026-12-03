// Tests for Better View v0.8.0: lazy-first startup, pre-hydrated open, async long-poll waitMs
// & waiter replacement, team-wide watchTeam, inlinePage compatibility, bridge pre-hydration/fallback,
// clickable cross-session alert pin/unpin, Esc navigation, and LOC/bundle budgets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AG = mkdtempSync(join(tmpdir(), 'bv-v080-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';
process.env.BETTER_VIEW_CACHE = join(AG, 'models.json');
process.env.BETTER_VIEW_CALIB_CACHE = join(AG, 'calib.json');
process.env.BETTER_VIEW_NOTIFY = '0';

const { Store } = await import('../sidecars/panel/lib/store.mjs');
const { inlinePage, UI_DIR } = await import('../sidecars/panel/lib/page.mjs');
const { handle, appHtml } = await import('../mcp/server.mjs');

const line = (o) => JSON.stringify(o) + '\n';
const mkConv = (ag, id, rows) => {
  const dir = join(ag, 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'transcript.jsonl');
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return file;
};
const writeAnn = (ag, id, sec, title = id) => {
  const dir = join(ag, 'annotations');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, `${id}.pbtxt`);
  writeFileSync(p, `title:"${title}" last_user_view_time:{seconds:${sec} nanos:100000000}\n`);
  utimesSync(p, new Date(sec * 1000), new Date(sec * 1000));
};
const settleStore = async (store, minConvs = 1) => {
  for (let i = 0; i < 60 && (!store._hydrated || store.convs.size < minConvs || !store.evaluated); i++) {
    await new Promise((r) => setTimeout(r, 15));
  }
  await new Promise((r) => setTimeout(r, 25)); // clear any 16ms tail-coalesce timer
};

test('lazy-first boot: start() ingests only focused conversation synchronously and hydrates history asynchronously', async () => {
  const baseSec = Math.floor(Date.now() / 1000);
  const focusId = '10000000-0000-4000-8000-000000000001';
  mkConv(AG, focusId, [{ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date().toISOString(), content: '<USER_REQUEST>Focused task</USER_REQUEST>' }]);
  writeAnn(AG, focusId, baseSec, 'Focused task');
  for (let i = 2; i <= 20; i++) {
    const id = `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    mkConv(AG, id, [{ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date(Date.now() - i * 60_000).toISOString(), content: `<USER_REQUEST>History ${i}</USER_REQUEST>` }]);
    writeAnn(AG, id, baseSec - i * 60, `History ${i}`);
  }

  const store = new Store();
  try {
    store.start();
    assert.ok(store.convs.has(focusId), 'focused conversation must be loaded synchronously');
    assert.ok(store.convs.size <= 3, `lazy-first boot must not synchronously scan all 20 convs (loaded ${store.convs.size})`);
    const first = store.state();
    assert.equal(first.focusedTeamId, focusId);
    assert.equal(first.runs[0].id, focusId);

    // Wait for non-blocking background hydration to finish
    for (let i = 0; i < 40 && store.convs.size < 20; i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(store.convs.size, 20, 'background hydration must load all remaining conversations');
  } finally {
    store.stop();
  }
});

test('pre-hydrated open + async long-poll waitMs immediate wake, timeout, and single-slot waiter replacement', async () => {
  const store = new Store();
  const rootId = '20000000-0000-4000-8000-000000000001';
  const rootFile = mkConv(AG, rootId, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date().toISOString(), content: '<USER_REQUEST>Long-poll root</USER_REQUEST>' },
  ]);
  writeAnn(AG, rootId, Math.floor(Date.now() / 1000) + 50, 'Long-poll root');

  try {
    store.start();
    const ctx = {
      state: (o) => store.state(o),
      waitState: (o) => store.waitState(o),
      html: () => appHtml(),
      setLang: (l) => store.setLang(l),
    };

    // 1) open returns pre-hydrated state + opened: true immediately before background hydration finishes
    const opened = handle('tools/call', { name: 'open', arguments: {} }, ctx);
    assert.equal(opened.structuredContent.opened, true);
    assert.ok(Array.isArray(opened.structuredContent.runs) && opened.structuredContent.runs.length >= 1);
    assert.equal(opened.structuredContent.focusedTeamId, rootId);

    // Let initial 15ms pollLs + background hydration settle before testing steady-state long-poll
    await settleStore(store, 21);
    const baseState = handle('tools/call', { name: 'state', arguments: { focusId: rootId } }, ctx);
    const rev0 = baseState.structuredContent.rev;

    // 2) waitMs: 0 stays synchronous and returns { unchanged: true }
    const syncRes = handle('tools/call', { name: 'state', arguments: { focusId: rootId, sinceRev: rev0, waitMs: 0 } }, ctx);
    assert.equal(typeof syncRes.then, 'undefined', 'waitMs=0 must return synchronously');
    assert.equal(syncRes.structuredContent.unchanged, true);

    // 3) Single-slot waiter replacement: second waiter immediately supersedes first
    const w1 = handle('tools/call', { name: 'state', arguments: { focusId: rootId, sinceRev: rev0, waitMs: 5000 } }, ctx);
    assert.equal(typeof w1.then, 'function', 'waitMs>0 must return a Promise');
    const w2 = handle('tools/call', { name: 'state', arguments: { focusId: rootId, sinceRev: rev0, waitMs: 50 } }, ctx);
    const r1 = await w1;
    assert.equal(r1.structuredContent.unchanged, true, 'superseded waiter must resolve immediately as unchanged');
    const r2 = await w2;
    assert.equal(r2.structuredContent.unchanged, true, 'expired waitMs resolves cleanly as unchanged');

    // 4) Immediate wake on transcript append (well under waitMs)
    const revBefore = store.rev;
    const t0 = Date.now();
    const w3 = handle('tools/call', { name: 'state', arguments: { focusId: rootId, sinceRev: revBefore, waitMs: 5000 } }, ctx);
    await new Promise((r) => setTimeout(r, 20));
    appendFileSync(rootFile, line({
      step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(),
      tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/wake.mjs"' } }],
    }));
    const r3 = await w3;
    const elapsed = Date.now() - t0;
    assert.notEqual(r3.structuredContent.unchanged, true, 'transcript change must wake waiter with fresh state');
    assert.ok(r3.structuredContent.rev > revBefore);
    assert.ok(elapsed < 1000, `long-poll wake should be near-instant, took ${elapsed}ms`);
  } finally {
    store.stop();
  }
});

test('team-wide watchTeam watches subagent transcript and checklist files for instant wake', async () => {
  const rootId = '30000000-0000-4000-8000-000000000001';
  const childId = '30000000-0000-4000-8000-000000000002';
  const taskFile = join(AG, 'brain', rootId, 'task.md');
  const rootFile = mkConv(AG, rootId, [
    { step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: new Date().toISOString(), content: '<USER_REQUEST>Team run</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(), tool_calls: [{ name: 'invoke_subagent', args: { Role: '"Worker"' } }] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', created_at: new Date().toISOString(), content: `Created the following subagent: {"conversationId": "${childId}"}` },
  ]);
  const childFile = mkConv(AG, childId, [
    { step_index: 0, type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: new Date().toISOString(), content: `sender=${rootId} content=execute task` },
  ]);
  writeFileSync(taskFile, '- [x] Step 1\n- [ ] Step 2\n');
  writeAnn(AG, rootId, Math.floor(Date.now() / 1000) + 120, 'Team run');

  const store = new Store();
  try {
    store.start();
    await settleStore(store, 23);
    const s0 = store.state({ focusId: rootId });
    assert.equal(s0.runs.length, 2, 'focused team includes root and subagent');
    assert.equal(store.teamWatchers.has(rootFile), true, 'root transcript must be watched');
    assert.equal(store.teamWatchers.has(childFile), true, 'subagent transcript must be watched');
    assert.equal(store.teamWatchers.has(taskFile), true, 'team checklist task.md must be watched');

    // Append to subagent transcript -> wakes waitState immediately
    const wSub = store.waitState({ focusId: rootId, sinceRev: s0.rev, waitMs: 3000 });
    await new Promise((r) => setTimeout(r, 20));
    appendFileSync(childFile, line({
      step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(),
      tool_calls: [{ name: 'edit_file', args: { Path: '"/repo/sub.mjs"' } }],
    }));
    const s1 = await wSub;
    assert.notEqual(s1.unchanged, true, 'subagent transcript write must wake long-poll');
    const subRun = s1.runs.find((r) => r.id === childId);
    assert.equal(subRun?.current?.tool, 'edit_file');

    // Clear 16ms coalesce window, then update checklist task.md -> wakes waitState immediately
    await new Promise((r) => setTimeout(r, 25));
    const wCk = store.waitState({ focusId: rootId, sinceRev: s1.rev, waitMs: 3000 });
    await new Promise((r) => setTimeout(r, 20));
    writeFileSync(taskFile, '- [x] Step 1\n- [x] Step 2\n');
    const s2 = await wCk;
    assert.notEqual(s2.unchanged, true, 'checklist update must wake long-poll');
    assert.equal(s2.runs.find((r) => r.id === rootId)?.checklist?.done, 2);
  } finally {
    store.stop();
  }
});

test('real stdio MCP server pre-hydrates open and pushes long-poll updates over JSON-RPC', async () => {
  const child = spawn(process.execPath, [join(ROOT, 'mcp/server.mjs')], {
    env: { ...process.env, BETTER_VIEW_AG_DIR: AG, BETTER_VIEW_NO_HUB: '1', BETTER_VIEW_NOTIFY: '0' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = createInterface({ input: child.stdout });
  const pending = new Map();
  rl.on('line', (l) => {
    if (!l.trim()) return;
    const m = JSON.parse(l);
    if (m.id != null && pending.has(m.id)) { const r = pending.get(m.id); pending.delete(m.id); r(m); }
  });
  let seq = 1;
  const req = (method, params = {}) => new Promise((res, rej) => {
    const id = seq++;
    const t = setTimeout(() => rej(new Error(`timeout on ${method}`)), 5000);
    pending.set(id, (m) => { clearTimeout(t); res(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  try {
    const init = await req('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
    const pkgVer = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8')).version;
    assert.equal(init.result.serverInfo.version, pkgVer);
    const opened = await req('tools/call', { name: 'open', arguments: {} });
    const sc = opened.result.structuredContent;
    assert.equal(sc.opened, true);
    assert.ok(sc.runs.length >= 1, 'stdio open must carry pre-hydrated runs');
    assert.ok(sc.teams.length >= 1, 'stdio open must carry pre-hydrated teams');
  } finally {
    rl.close();
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
  }
});

test('mcp-bridge v0.8.0: pre-hydrates from tool-result, sends waitMs=12000, pauses waitMs when hidden, falls back on error', async () => {
  const src = readFileSync(join(ROOT, 'sidecars/panel/ui/mcp-bridge.js'), 'utf8');
  const listeners = [];
  const docListeners = {};
  const calls = [];
  let hidden = false;
  let failNext = false;
  const timers = [];

  const parent = {
    postMessage(msg) {
      if (msg.method === 'ui/initialize') {
        queueMicrotask(() => {
          listeners.forEach((fn) => fn({ source: parent, data: { jsonrpc: '2.0', id: msg.id, result: { hostCapabilities: {}, hostContext: { theme: 'dark', locale: 'en-US' } } } }));
          // Simulate host delivering pre-hydrated `open` tool-result immediately after initialize
          listeners.forEach((fn) => fn({ source: parent, data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { opened: true, rev: 7, now: 1000, runs: [{ id: 'r1' }], teams: [{ rootId: 'r1' }] } } } }));
        });
      } else if (msg.method === 'tools/call' && msg.params?.name === 'state') {
        calls.push(JSON.parse(JSON.stringify(msg.params.arguments || {})));
        queueMicrotask(() => {
          if (failNext) {
            failNext = false;
            listeners.forEach((fn) => fn({ source: parent, data: { jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'long-poll unsupported' } } }));
          } else {
            listeners.forEach((fn) => fn({ source: parent, data: { jsonrpc: '2.0', id: msg.id, result: { structuredContent: { unchanged: true, rev: 7, now: 2000 } } } }));
          }
        });
      }
    },
  };
  const win = { parent, addEventListener(ev, fn) { if (ev === 'message') listeners.push(fn); } };
  const doc = {
    get hidden() { return hidden; },
    documentElement: { dataset: {}, style: { setProperty() {} } },
    addEventListener(ev, fn) { (docListeners[ev] ??= []).push(fn); },
  };
  const ctx = {
    window: win, document: doc,
    setTimeout(fn, ms) { const id = timers.length + 1; timers.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout(id) { const t = timers.find((x) => x.id === id); if (t) t.cleared = true; },
  };
  vm.runInNewContext(src, ctx);

  const states = [];
  const errors = [];
  await win.BV_HOST.start((s) => states.push(s), (e) => errors.push(e));
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(states.length, 1, 'tool-result must deliver frame 0 immediately');
  assert.equal(states[0].rev, 7);
  assert.equal(calls[0].sinceRev, 7, 'first state poll after pre-hydration must send sinceRev from tool-result');
  assert.equal(calls[0].waitMs, 12000, 'visible long-poll must request waitMs=12000');

  // Hidden tab -> stops polling completely (0 RPCs while hidden)
  hidden = true;
  const callsBeforeHidden = calls.length;
  docListeners.visibilitychange?.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.length, callsBeforeHidden, 'hidden document must suspend polling completely');

  // Visible wake + long-poll error -> exponential backoff, then self-heals back to waitMs=12000 after 3 clean polls
  hidden = false;
  failNext = true;
  docListeners.visibilitychange?.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(errors.length, 1);
  const fbTimer = timers.findLast((t) => !t.cleared);
  assert.equal(fbTimer.ms, 1000, 'first fallback backoff must be 1000ms');
  for (let i = 0; i < 3; i++) {
    const t = timers.findLast((x) => !x.cleared);
    t.fn();
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.equal(calls.at(-2).waitMs, undefined, 'fallback poll omits waitMs during recovery');
  // 3rd clean poll flips useLongPoll back to true and schedules immediate (0ms) long-poll
  const healTimer = timers.findLast((x) => !x.cleared);
  assert.equal(healTimer.ms, 0, '3rd clean poll schedules immediate long-poll re-probe');
  healTimer.fn();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(calls.at(-1).waitMs, 12000, 'long-poll self-heals back to waitMs=12000');
});

test('inlinePage backwards-compat ({ bridge: true|false, uiDir }), UI UX contracts, bundle compactness & <=50% LOC budget', () => {
  const withBridge = inlinePage({ bridge: true });
  const withoutBridge = inlinePage({ bridge: false, uiDir: UI_DIR });
  const defaultHtml = appHtml();
  assert.equal(withBridge, defaultHtml, 'inlinePage({ bridge: true }) matches appHtml()');
  assert.match(withBridge, /window\.BV_HOST = host/);
  assert.doesNotMatch(withoutBridge, /window\.BV_HOST = host/, 'bridge: false omits mcp-bridge.js');

  // v0.8.0 UX & architecture invariants
  assert.match(defaultHtml, /id="pin-back"/);
  assert.match(defaultHtml, /pinSession/);
  assert.match(defaultHtml, /morphChildren/);
  assert.match(defaultHtml, /e\.key === 'Escape'/);
  assert.match(defaultHtml, /light-dark\(/);
  assert.match(defaultHtml, /--tone/);
  assert.doesNotMatch(defaultHtml, /dataSig|syncLoops|elementFromPoint/, 'removed legacy rebuild workarounds stay absent');
  assert.ok(Buffer.byteLength(defaultHtml, 'utf8') < 100_000, `inline bundle must stay <100 KB, got ${Buffer.byteLength(defaultHtml, 'utf8')}`);

  // LOC budget: <= 2,261 LOC (>= 50% cut from 4,522 baseline)
  const prodFiles = [
    'mcp/server.mjs',
    'mcp/run.sh',
    ...readdirSync(join(ROOT, 'sidecars/panel/lib')).filter((f) => f.endsWith('.mjs')).map((f) => `sidecars/panel/lib/${f}`),
    ...readdirSync(join(ROOT, 'sidecars/panel/ui')).map((f) => `sidecars/panel/ui/${f}`),
  ];
  const totalLoc = prodFiles.reduce((sum, rel) => {
    const raw = readFileSync(join(ROOT, rel), 'utf8');
    return sum + (raw.match(/\n/g) || []).length;
  }, 0);
  assert.ok(totalLoc <= 2261, `production LOC must be <= 2,261 (>=50% cut from 4,522), got ${totalLoc}`);
});
