// Tests for Better View v0.7.0: concentric weekly/5h dual quota rings (no bogus Shared pool),
// same-ms focus() tie-breaking for conversation switching, project resolution, and Aurora Glass UI bundle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AG = mkdtempSync(join(tmpdir(), 'bv-v070-'));
process.env.BETTER_VIEW_AG_DIR = AG;
process.env.BETTER_VIEW_NO_HUB = '1';
process.env.BETTER_VIEW_CACHE = join(AG, 'models.json');

const { Store, normalizeQuota, modelQuotas, quotaFamilies, convLabel } = await import('../sidecars/panel/lib/store.mjs');
const { loadProjects, convSummaries, workspaceName, resolveProjectName } = await import('../sidecars/panel/lib/ctxdb.mjs');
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

test('v0.7.0 config & Aurora UI bundle keep lean read-only core and exclude removed features', () => {
  const mcpCfg = JSON.parse(readFileSync(join(ROOT, 'mcp_config.json'), 'utf8'));
  assert.equal(mcpCfg.mcpServers.view.tools, undefined, 'no eager open hook needed');

  const html = appHtml();
  assert.match(html, /class="dual-ring"|dual-ring/);
  assert.match(html, /quotaCardCache/);
  assert.match(html, /ensureCtxDom/);
  assert.match(html, /id="conv-title"/);
  assert.match(html, /teamLabel/);
  assert.doesNotMatch(html, /copy_compact|triggerQuickCompact|effortJump|bgQuiet|sendMessage|updateModelContext|X-Sidecar-Token|EventSource|id="picker"|preview-bar|共享额度/, 'removed features must stay out of UI bundle');

  // State-gated Gemini cosmic aura (0 idle animation, finite keyframes, hidden pause)
  assert.match(html, /data-cosmos="run"/);
  assert.match(html, /cosmosStarsRun 6\.8s ease-in-out 1 both/);
  assert.match(html, /data-hidden="1"/);
  assert.match(html, /syncCosmos/);
  assert.doesNotMatch(html, /auroraBreath/, 'no unconditional infinite idle aurora loop');
  assert.ok(Buffer.byteLength(html, 'utf8') < 140_000, 'single-file inline HTML stays compact (<140 KB)');
  const manifest = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
  assert.equal(manifest.author?.name, 'ytsu-ki');
  assert.equal(manifest.suggestedPrompts?.length, 3);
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

test('project resolution: loadProjects + conversation_summaries.db + workspace fallback + Store.state().project', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const projDir = join(AG, 'projects-test');
  mkdirSync(projDir, { recursive: true });
  writeFileSync(join(projDir, 'p1.json'), JSON.stringify({ id: 'p-1', name: 'better-view/panel' }));
  writeFileSync(join(projDir, 'p2.json'), JSON.stringify({ id: 'p-2', name: 'google-workflow' }));

  const dbFile = join(AG, 'conversation_summaries.db');
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE IF NOT EXISTS conversation_summaries (conversation_id TEXT PRIMARY KEY, project_id TEXT, workspace_uris TEXT)');
  const c1 = 'aaaa1111-1111-4111-8111-111111111111';
  const c2 = 'bbbb2222-2222-4222-8222-222222222222';
  const c3 = 'cccc3333-3333-4333-8333-333333333333';
  db.prepare('INSERT OR REPLACE INTO conversation_summaries VALUES (?, ?, ?)').run(c1, 'p-1', '[]');
  db.prepare('INSERT OR REPLACE INTO conversation_summaries VALUES (?, ?, ?)').run(c2, 'p-2', '["file:///Users/me/work/google-workflow"]');
  db.prepare('INSERT OR REPLACE INTO conversation_summaries VALUES (?, ?, ?)').run(c3, '', '[]');
  db.close();

  const mkConv = (id, title) => {
    const dir = join(AG, 'brain', id, '.system_generated', 'logs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'transcript.jsonl'), JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-29T08:00:00Z', content: `<USER_REQUEST>${title}</USER_REQUEST>` }) + '\n');
    mkdirSync(join(AG, 'annotations'), { recursive: true });
    writeFileSync(join(AG, 'annotations', `${id}.pbtxt`), `title:"${title}" last_user_view_time:{seconds:1795900000}\n`);
  };
  mkConv(c1, '三轮｜debug');
  mkConv(c2, '三轮｜debug');
  mkConv(c3, '全局闲聊');

  const projectsMap = loadProjects(projDir);
  assert.equal(projectsMap.get('p-1'), 'better-view/panel');
  const dbMap = convSummaries(dbFile);
  assert.equal(dbMap.get(c2).projectId, 'p-2');
  assert.equal(workspaceName('file:///Users/me/My%20App/'), 'My App');
  assert.equal(resolveProjectName(dbMap.get(c1), projectsMap), 'better-view/panel');
  assert.equal(resolveProjectName({ projectId: 'missing', workspaceUri: 'file:///Users/me/repo-x' }, projectsMap), 'repo-x');

  const store = new Store();
  store.scan();
  store.convs.get(c2).ls = { status: 'CASCADE_RUN_STATUS_IDLE', workspaceUri: 'file:///Users/me/work/google-workflow' };
  const s = store.state({ focusId: c2 });
  const t2 = s.teams.find((t) => t.rootId === c2);
  const t3 = s.teams.find((t) => t.rootId === c3);
  assert.equal(t2.project, 'google-workflow');
  assert.equal(s.runs[0].project, 'google-workflow');
  assert.equal(t3.project, null);
  assert.equal(convLabel(t2.project, t2.title), 'google-workflow / 三轮｜debug');
  assert.equal(convLabel(t3.project, t3.title), '全局闲聊');
  assert.equal(convLabel('game', 'game'), 'game');
});
