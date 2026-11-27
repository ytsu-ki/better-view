// Tests for Better View v0.7.0: concentric weekly/5h dual quota rings (no bogus Shared pool),
// same-ms focus() tie-breaking for conversation switching, PreInvocation once-per-conversation hook,
// BetterViewNotify.app selection + osascript fallback, eager MCP config, and Aurora Glass UI structure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AG = mkdtempSync(join(tmpdir(), 'bv-v070-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';
process.env.BETTER_VIEW_CACHE = join(AG, 'models.json');

const { Store, normalizeQuota, modelQuotas, quotaFamilies } = await import('../sidecars/panel/lib/store.mjs');
const { notify } = await import('../sidecars/panel/lib/notify.mjs');
const { appHtml } = await import('../mcp/server.mjs');

test('dual quota rings: Orchestrator (Neon/Carbon) merges into Gemini, zero Shared pool, explicit weekly & fiveHour', () => {
  const summaryResp = {
    response: {
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [
            { bucketId: 'gemini-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', remainingFraction: 0.72, resetTime: '2026-12-03T07:50:55Z' },
            { bucketId: 'gemini-5h', displayName: 'Five Hour Limit Remaining', window: '5h', remainingFraction: 0.67, resetTime: '2026-11-26T17:50:55Z' },
          ],
        },
        {
          displayName: 'Claude and GPT models',
          buckets: [
            { bucketId: '3p-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', remainingFraction: 1 },
            { bucketId: '3p-5h', displayName: 'Five Hour Limit Remaining', window: '5h', resetTime: '2026-11-26T19:00:00Z' }, // proto3 omitted 0 => exhausted
          ],
        },
      ],
    },
  };
  const statusResp = {
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Orchestrator (Neon)', quotaInfo: { remainingFraction: 0.69, resetTime: '2026-11-26T17:50:55Z' } },
          { label: 'Orchestrator (Carbon)', quotaInfo: { remainingFraction: 0.69, resetTime: '2026-11-26T17:50:55Z' } },
          { label: 'Claude Opus 5.5 (High)', quotaInfo: { remainingFraction: 1, resetTime: '2026-11-26T19:00:00Z' } },
          { label: 'GPT-OSS 120B (Medium)', quotaInfo: { remainingFraction: 1, resetTime: '2026-11-26T19:00:00Z' } },
        ],
      },
    },
  };

  const summary = normalizeQuota(summaryResp);
  const perModel = modelQuotas(statusResp, { skipFamilies: ['Gemini'] });
  assert.equal(perModel.length, 1, 'Orchestrator (Neon/Carbon) must be skipped as Gemini');
  assert.equal(perModel[0].label, 'Claude · GPT');

  const fams = quotaFamilies([...summary, ...perModel]);
  assert.deepEqual(fams.map((f) => f.name), ['Gemini', 'Claude · GPT'], 'exact 2 vendor pools, no Shared pool');
  assert.equal(Math.round((1 - fams[0].weekly.usedFraction) * 100), 72);
  assert.equal(Math.round((1 - fams[0].fiveHour.usedFraction) * 100), 67);
  assert.equal(Math.round((1 - fams[1].weekly.usedFraction) * 100), 100);
  assert.equal(Math.round((1 - fams[1].fiveHour.usedFraction) * 100), 0, 'exhausted 5h bucket stays 0% remaining');

  // Even if an unexpected unnamed bucket sneaks in alongside named families, drop it instead of rendering "Shared".
  const withRogue = quotaFamilies([...summary, { group: 'model', label: 'MysteryAlias', short: 'MysteryAlias', window: null, usedFraction: 0.3 }]);
  assert.deepEqual(withRogue.map((f) => f.name), ['Gemini', 'Claude · GPT']);

  // Single-window fallback still works cleanly (weekly present, fiveHour null).
  const single = quotaFamilies([{ group: 'Gemini Models', label: 'Weekly', short: 'Weekly', window: 'weekly', usedFraction: 0.25 }]);
  assert.equal(single[0].weekly.usedFraction, 0.25);
  assert.equal(single[0].fiveHour, null);
});

test('focus() breaks Antigravity same-millisecond blur+focus timestamp ties cleanly without ping-pong', () => {
  const mkConv = (id, viewedAt, lsStatus, modIso) => {
    const dir = join(AG, 'brain', id, '.system_generated', 'logs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'transcript.jsonl'), JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: modIso, content: id }) + '\n');
    return { id, viewedAt, lsStatus, modIso };
  };
  const A = '04697206-b6a0-445f-ae13-d819698d3d26'; // sorts BEFORE B alphabetically
  const B = '4e3f9a12-a175-4418-b9f8-03e96906ef41';
  mkConv(A, 1000, 'CASCADE_RUN_STATUS_IDLE', '2026-11-26T14:17:22Z');
  mkConv(B, 1000, 'CASCADE_RUN_STATUS_RUNNING', '2026-11-26T14:18:28Z');

  const store = new Store();
  store.scan();
  const cA = store.convs.get(A);
  const cB = store.convs.get(B);

  // 1) Cold-start same-ms tie: BUSY conversation B beats IDLE A even though A sorts first.
  cA.viewedAt = 1795702251917; cA.ls = { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-26T14:17:22Z' };
  cB.viewedAt = 1795702251917; cB.ls = { status: 'CASCADE_RUN_STATUS_RUNNING', lastModifiedTime: '2026-11-26T14:18:28Z' };
  assert.equal(store.focus().id, B, 'cold start prefers RUNNING conv on same-ms tie');

  // 2) Repeated polls with unchanged timestamp stay sticky on B (zero ping-pong).
  assert.equal(store.focus().id, B);
  assert.equal(store.focus().id, B);

  // 3) User switches from B -> A (both now IDLE): Antigravity stamps BOTH with new identical ms T2.
  cB.ls = { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-11-26T14:19:00Z' };
  cA.viewedAt = 1795702300000;
  cB.viewedAt = 1795702300000;
  assert.equal(store.focus().id, A, 'same-ms live switch leaves previous focus B and picks A');
  assert.equal(store.focus().id, A, 'stays sticky on A across subsequent polls');

  // 4) User switches back A -> B: Antigravity stamps BOTH with T3.
  cA.viewedAt = 1795702400000;
  cB.viewedAt = 1795702400000;
  assert.equal(store.focus().id, B, 'same-ms switch back leaves A and picks B');
});

test('PreInvocation hook fires once per conversationId (new & existing), skips subagents & /compact', () => {
  const hook = join(ROOT, 'hooks/session-start.sh');
  const hookDir = join(AG, 'hook-markers');
  const runHook = (payload, extraEnv = {}) => JSON.parse(execFileSync('/bin/sh', [hook], {
    input: JSON.stringify(payload),
    env: { PATH: '/usr/bin:/bin', BETTER_VIEW_HOOK_DIR: hookDir, ...extraEnv },
    encoding: 'utf8',
  }));

  // Existing conversation conv-1: fires on first PreInvocation, silent on second
  const first = runHook({ hookEventName: 'PreInvocation', conversationId: 'conv-1', invocationNum: 7, lastUserInput: 'Fix bug' });
  assert.equal(first.injectSteps.length, 1);
  assert.match(first.injectSteps[0].systemMessage.systemMessage, /mcp_better-view_view_open/);
  assert.equal(first.injectSteps[0].systemMessage.metadata, undefined);
  assert.deepEqual(runHook({ hookEventName: 'PreInvocation', conversationId: 'conv-1', invocationNum: 8, lastUserInput: 'Next turn' }), {}, 'second turn in same conv is silent');

  // Another conversation conv-2: fires once independently
  const secondConv = runHook({ hookEventName: 'PreInvocation', conversationId: 'conv-2', invocationNum: 1, lastUserInput: 'Hello' });
  assert.equal(secondConv.injectSteps.length, 1);

  // Subagent & /compact & kill switch
  assert.deepEqual(runHook({ hookEventName: 'PreInvocation', conversationId: 'conv-3', lastUserInput: '' }), {});
  assert.deepEqual(runHook({ hookEventName: 'PreInvocation', conversationId: 'conv-4', lastUserInput: '/compact' }), {});
  assert.deepEqual(runHook({ hookEventName: 'PreInvocation', conversationId: 'conv-5', lastUserInput: 'Hi' }, { BETTER_VIEW_AUTO_OPEN: '0' }), {});
});

test('notify() prefers BetterViewNotify.app, falls back to osascript on exec error, respects macOS denial', { skip: process.platform !== 'darwin' }, () => {
  const calls = [];
  const fakeRunOk = (cmd, args, opts, cb) => { calls.push([cmd, args]); cb?.(null); };
  notify('Title', 'Sub', 'Body', fakeRunOk, { bin: '/fake/BetterViewNotify' });
  assert.deepEqual(calls, [['/fake/BetterViewNotify', ['Title', 'Sub', 'Body']]]);

  // Exec error -> falls back to osascript
  const fbCalls = [];
  const fakeRunFail = (cmd, args, opts, cb) => { fbCalls.push(cmd); if (cmd === '/fake/BetterViewNotify') cb?.(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })); else cb?.(null); };
  notify('Title', 'Sub', 'Body', fakeRunFail, { bin: '/fake/BetterViewNotify' });
  assert.deepEqual(fbCalls, ['/fake/BetterViewNotify', '/usr/bin/osascript']);

  // Permission denied (exit 2) -> does NOT spam osascript fallback
  const deniedCalls = [];
  const fakeRunDenied = (cmd, args, opts, cb) => { deniedCalls.push(cmd); cb?.(Object.assign(new Error('denied'), { code: 2 })); };
  notify('Title', 'Sub', 'Body', fakeRunDenied, { bin: '/fake/BetterViewNotify' });
  assert.deepEqual(deniedCalls, ['/fake/BetterViewNotify']);

  // Missing helper -> direct osascript
  const noBinCalls = [];
  notify('Title', 'Sub', 'Body', (cmd) => noBinCalls.push(cmd), { bin: null });
  assert.deepEqual(noBinCalls, ['/usr/bin/osascript']);
});

test('v0.7.0 config & Aurora UI bundle contain eager open, PreInvocation, dual rings, quick compact, and in-place patching', () => {
  const mcpCfg = JSON.parse(readFileSync(join(ROOT, 'mcp_config.json'), 'utf8'));
  assert.equal(mcpCfg.mcpServers.view.tools.open.eager, true);
  const hooksCfg = JSON.parse(readFileSync(join(ROOT, 'hooks.json'), 'utf8'));
  assert.ok(Array.isArray(hooksCfg['better-view-auto-open'].PreInvocation));

  const html = appHtml();
  assert.match(html, /class="dual-ring"|dual-ring/);
  assert.match(html, /compact-btn/);
  assert.match(html, /triggerQuickCompact/);
  assert.match(html, /quotaCardCache/);
  assert.match(html, /ensureCtxDom/);
  assert.match(html, /manualFocusId/);
  assert.doesNotMatch(html, /共享额度/, 'never show bogus Shared quota label');

  // State-gated Gemini cosmic aura (0 idle animation, finite keyframes, hidden pause, effortJump.to fix)
  assert.match(html, /data-cosmos="run"/);
  assert.match(html, /cosmosStarsRun 6\.8s ease-in-out 1 both/);
  assert.match(html, /data-hidden="1"/);
  assert.match(html, /syncCosmos/);
  assert.doesNotMatch(html, /auroraBreath/, 'no unconditional infinite idle aurora loop');
  assert.match(html, /root\.effortJump\.to\.toUpperCase\(\)/);
  assert.doesNotMatch(html, /root\.effortJump\.toUpperCase\(\)/, 'effortJump must read .to before .toUpperCase()');
  assert.ok(Buffer.byteLength(html, 'utf8') < 140_000, 'single-file inline HTML stays compact (<140 KB)');
  const manifest = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
  assert.equal(manifest.author?.name, 'ytsu-ki');
  assert.equal(manifest.suggestedPrompts?.length, 3);
});

test('mcp-bridge sends SEP-1865 array content for ui/message and rejects on {isError: true}', async () => {
  const vm = await import('node:vm');
  const src = readFileSync(join(ROOT, 'sidecars/panel/ui/mcp-bridge.js'), 'utf8');
  const listeners = [];
  const posted = [];
  let nextReply = () => ({ result: {} });
  const parent = {
    postMessage(msg) {
      posted.push(msg);
      if (msg.method === 'ui/initialize') {
        queueMicrotask(() => listeners.forEach((fn) => fn({
          source: parent,
          data: { jsonrpc: '2.0', id: msg.id, result: { hostCapabilities: { message: {}, updateModelContext: {} }, hostContext: { theme: 'dark' } } },
        })));
      } else if (msg.method === 'tools/call') {
        queueMicrotask(() => listeners.forEach((fn) => fn({
          source: parent,
          data: { jsonrpc: '2.0', id: msg.id, result: { structuredContent: { runs: [], teams: [] } } },
        })));
      } else if (msg.method === 'ui/message' || msg.method === 'ui/update-model-context') {
        const body = nextReply(msg);
        queueMicrotask(() => listeners.forEach((fn) => fn({ source: parent, data: { jsonrpc: '2.0', id: msg.id, ...body } })));
      }
    },
  };
  const win = {
    parent,
    addEventListener(ev, fn) { if (ev === 'message') listeners.push(fn); },
  };
  const ctx = {
    window: win,
    document: { documentElement: { dataset: {}, style: { setProperty() {} } } },
    setTimeout: (fn) => ({ fn }), // prevent background polling timer from keeping test alive
    clearTimeout() {},
  };
  vm.runInNewContext(src, ctx);
  await win.BV_HOST.start(() => {}, () => {});

  // 1) Normal ui/message sends ContentBlock[] array
  await win.BV_HOST.sendMessage('/compact');
  const m1 = posted.find((m) => m.method === 'ui/message');
  assert.deepEqual(JSON.parse(JSON.stringify(m1.params)), { role: 'user', content: [{ type: 'text', text: '/compact' }] });

  // 2) target:'new' preserves Antigravity _meta alongside ContentBlock[]
  await win.BV_HOST.sendMessage('handoff', { target: 'new' });
  const m2 = posted.filter((m) => m.method === 'ui/message')[1];
  assert.deepEqual(JSON.parse(JSON.stringify(m2.params)), {
    role: 'user',
    content: [{ type: 'text', text: 'handoff' }],
    _meta: { 'com.google.antigravity/message': { target: 'new' } },
  });

  // 3) Host returning { isError: true } rejects so UI falls back cleanly instead of falsely claiming success
  nextReply = () => ({ result: { isError: true } });
  await assert.rejects(() => win.BV_HOST.sendMessage('/compact'), /host rejected message/);
});

test('fast conversation switching: split-write focus, refreshHot + sinceRev, stale lsStatus override, and mcp-bridge repoll', async () => {
  const mkConv = (id, modIso) => {
    const dir = join(AG, 'brain', id, '.system_generated', 'logs');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'transcript.jsonl');
    writeFileSync(file, JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: modIso, content: `<USER_REQUEST>${id}</USER_REQUEST>` }) + '\n');
    return file;
  };
  const annDir = join(AG, 'annotations');
  mkdirSync(annDir, { recursive: true });
  const writeAnn = (id, sec, title = id) => {
    writeFileSync(join(annDir, `${id}.pbtxt`), `title:"${title}"  last_user_view_time:{seconds:${sec}  nanos:352000000}\n`);
  };

  const A = '11111111-1111-4111-8111-111111111111';
  const B = '22222222-2222-4222-8222-222222222222';
  const fileB = mkConv(B, '2026-11-26T18:00:00Z');
  mkConv(A, '2026-11-26T18:00:00Z');
  writeAnn(A, 1795730000, 'Conv A');
  writeAnn(B, 1795720000, 'Conv B');

  const store = new Store();
  store.scan();
  assert.equal(store.focus().id, A);

  // 1) Split-write ordering #1: outgoing A written first with T2, then incoming B 17ms later with same T2
  store.convs.get(A).viewedAt = 1795735000352;
  assert.equal(store.focus().id, A);
  store.convs.get(B).viewedAt = 1795735000352;
  assert.equal(store.focus().id, B, 'newcomer B in same-ms tie takes focus instead of locking on A');
  assert.equal(store.focus().id, B, 'stays sticky on B afterwards');

  // 2) Split-write ordering #2: incoming A written first with T3, then outgoing B 17ms later with same T3
  store.convs.get(A).viewedAt = 1795736000352;
  assert.equal(store.focus().id, A, 'immediately switches to incoming A');
  store.convs.get(B).viewedAt = 1795736000352;
  assert.equal(store.focus().id, A, 'delayed blur write on outgoing B does NOT bounce focus back');

  // 3) state({ sinceRev }) short-circuits when unchanged, then wakes immediately on disk annotation / transcript change
  const s1 = store.state();
  assert.equal(s1.focusedTeamId, A);
  assert.equal(typeof s1.rev, 'number');
  const noop = store.state({ sinceRev: s1.rev });
  assert.equal(noop.unchanged, true);
  assert.equal(noop.rev, s1.rev);

  // Switch annotation on disk to B -> refreshHot inside state() picks it up immediately without waiting for timers
  writeAnn(B, 1795739000, 'Conv B');
  const s2 = store.state({ sinceRev: s1.rev });
  assert.equal(s2.unchanged, undefined);
  assert.equal(s2.focusedTeamId, B);

  // Append a live tool step to B's transcript while B still has a stale IDLE lsStatus -> phase immediately becomes TOOL_RUNNING
  const cB = store.convs.get(B);
  const baseMs = Date.now() - 5000;
  cB.ls = { status: 'CASCADE_RUN_STATUS_IDLE' };
  cB.lsAt = baseMs;
  const freshIso = new Date(baseMs + 3000).toISOString();
  writeFileSync(fileB, JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: freshIso, tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/x.js"' } }] }) + '\n', { flag: 'a' });
  const s3 = store.state({ sinceRev: s2.rev });
  assert.equal(s3.runs[0].phase, 'TOOL_RUNNING', 'fresh transcript row overrides stale IDLE lsStatus');

  // Once pollLs catches up (lsAt >= lastRowAt) with IDLE, HALTED/IDLE is respected again
  cB.lsAt = Date.now() + 1000;
  assert.equal(store.effectiveLsStatus(cB), 'CASCADE_RUN_STATUS_IDLE');

  // 4) mcp-bridge: setFocus() invoked INSIDE onState() (while inFlight=true) triggers immediate repoll, never dropped!
  const vm = await import('node:vm');
  const src = readFileSync(join(ROOT, 'sidecars/panel/ui/mcp-bridge.js'), 'utf8');
  const listeners = [];
  const stateCalls = [];
  let switchedOnce = false;
  const parent = {
    postMessage(msg) {
      if (msg.method === 'ui/initialize') {
        queueMicrotask(() => listeners.forEach((fn) => fn({ source: parent, data: { jsonrpc: '2.0', id: msg.id, result: { hostCapabilities: {}, hostContext: { theme: 'dark' } } } })));
      } else if (msg.method === 'tools/call' && msg.params?.name === 'state') {
        stateCalls.push(JSON.parse(JSON.stringify(msg.params.arguments || {})));
        const resp = stateCalls.length === 1
          ? { rev: 10, runs: [], teams: [], focus: { id: B, at: 1 } }
          : { unchanged: true, rev: 11, now: 123456 };
        queueMicrotask(() => listeners.forEach((fn) => fn({ source: parent, data: { jsonrpc: '2.0', id: msg.id, result: { structuredContent: resp } } })));
      }
    },
  };
  const win = { parent, addEventListener(ev, fn) { if (ev === 'message') listeners.push(fn); } };
  let ticked = null;
  const ctx = {
    window: win,
    document: { hidden: false, documentElement: { dataset: {}, style: { setProperty() {} } }, addEventListener() {} },
    setTimeout: () => 1,
    clearTimeout() {},
  };
  vm.runInNewContext(src, ctx);
  win.BV_HOST.onTick = (t) => { ticked = t; };
  await win.BV_HOST.start(() => {
    if (!switchedOnce) { switchedOnce = true; win.BV_HOST.setFocus(B); }
  }, () => {});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(stateCalls.length, 2, 'setFocus() inside onState() must repoll immediately instead of waiting for POLL_MS');
  assert.deepEqual(stateCalls[1], { focusId: B }, 'repoll carries new focusId without stale sinceRev');
  assert.equal(ticked, 123456, 'unchanged fast-path updates clock tick without full re-render');
});
