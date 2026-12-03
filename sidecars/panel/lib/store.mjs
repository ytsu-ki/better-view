// Store: host-native universal topology (Hub + subagents/*.json + SQLite + transcript),
// lazy-first discovery, team-wide fs.watch, async long-poll waitState, and deterministic alerts.
import { readdirSync, readFileSync, statSync, watch, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { JsonlTailer } from './transcript.mjs';
import { createRun, applyRow, snapshot, turnOpen, phaseOf } from './reducer.mjs';
import { assess, BUSY_RE, ALERT_LEVELS } from './stall.mjs';
import { buildTeams } from './team.mjs';
import { tr, currentLang, setLang, readPrefs, LANGS } from './i18n.mjs';
import { CONV_DB_DIR, convMeta, prettyModel, effortOf, loadProjects, convSummaries, resolveProjectName } from './ctxdb.mjs';
import { readProgress, summarizeItems } from './checklist.mjs';
import { AG_DIR, findEndpoint, unary, findAll } from './hub.mjs';

const BRAIN = join(AG_DIR, 'brain'), ANNOTATIONS = join(AG_DIR, 'annotations');
const QUOTA_CACHE = process.env.BETTER_VIEW_QUOTA_CACHE || join(homedir(), '.cache', 'better-view', 'quota.json');
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, AUTH_ERR_RE = /not logged into|UNAUTHENTICATED|\b401\b|\b403\b/i;
const BRAIN_EV_RE = /^([0-9a-f-]{36})(?:\/(?:\.system_generated\/(logs\/transcript\.jsonl|subagents\/[^/]+\.json)|(task\.md)))?$/;
const STAGE_REPORT_RE = /^(?:进度同步|阶段汇报|阶段性|已完成\s*worker|已派发|已启动|已将你的回答发送给|Your Teamwork run has started|Teamwork\s+(?:进度|progress)|Progress update)/i;
const LEVEL_RANK = { DEAD: 5, QUOTA: 4, HALTED: 4, WAITING: 3, STOPPED: 1, OK: 0 }, WINDOW_RANK = { '5h': 0, daily: 1, weekly: 2 };
const FAMILIES = [['Claude', /claude|anthropic|opus|sonnet|haiku/i], ['GPT', /\bgpt|openai|\bo[1-9]\b/i], ['Gemini', /gemini|argon|hydrogen|neon|carbon|orchestrator/i]];
const WIN_LABEL = { '5h': ['5 小时', '5h'], daily: ['每日', 'Daily'], weekly: ['每周', 'Weekly'] };
const PB_ESC = { n: '\n', t: '\t', r: '\r', '"': '"', "'": "'", '\\': '\\' }, unref = (t) => (t?.unref?.(), t);
const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
const readJson = (f) => safe(() => JSON.parse(readFileSync(f, 'utf8')), null), safeReaddir = (d) => safe(() => readdirSync(d), []), statOf = (p) => safe(() => statSync(p), null);
const remFrac = (b, allowId) => (typeof b.remainingFraction === 'number' ? b.remainingFraction : b.remainingAmount == null && (b.resetTime || (allowId && b.bucketId)) ? 0 : null);
const safeWatch = (p, fn, onErr, opts) => safe(() => { const w = watch(p, { persistent: false, ...opts }, fn); w.on('error', onErr || (() => {})); return w; }, null);
const transcriptOf = (id) => join(BRAIN, id, '.system_generated', 'logs', 'transcript.jsonl'), subagentsDirOf = (id) => join(BRAIN, id, '.system_generated', 'subagents');
const qItem = (label, rem, resetTime, extra) => ({ label, short: shortLabel(label), window: null, usedFraction: Math.min(1, Math.max(0, 1 - rem)), resetTime: resetTime || null, ...extra });

function fmtReset(resetTime, now) {
  const ms = Date.parse(resetTime || '') - now; if (!Number.isFinite(ms) || ms <= 0) return '';
  const m = Math.floor(ms / 60_000), hr = Math.floor(m / 60), d = Math.floor(hr / 24);
  const t = ms < 60_000 ? `${Math.ceil(ms / 1000)}s` : d ? `${d}d${hr % 24 ? ` ${hr % 24}h` : ''}` : hr ? `${hr}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
  return tr(`${t} 后重置`, `Resets in ${t}`);
}
export const convLabel = (project, title) => (project && title && project !== title ? `${project} / ${title}` : title || project || '');
export const shortLabel = (s) => String(s).replace(/\b(limit|remaining|quota)\b/gi, '').replace(/\s+/g, ' ').trim() || String(s);
export function normalizeQuota(resp) {
  const out = [], seen = new Set();
  const push = (b, group) => {
    const rem = remFrac(b, true); if (rem == null || b.disabled) return;
    const label = b.displayName || b.label || b.modelOrAlias?.model || b.bucketId || group || 'quota', win = b.window || b.refreshWindowLabel || null;
    const key = `${group ?? ''}|${b.bucketId || label}|${win ?? ''}`;
    if (!seen.has(key) && seen.add(key)) out.push(qItem(label, rem, b.resetTime, { group: group || null, id: b.bucketId || null, window: win }));
  };
  for (const h of findAll(resp, 'buckets'))
    for (const b of Array.isArray(h.buckets) ? h.buckets : []) if (b && typeof b === 'object') push(b, (typeof h.displayName === 'string' && h.displayName) || null);
  if (!out.length) {
    const owned = new Set();
    for (const c of findAll(resp, 'quotaInfo')) if (c.quotaInfo) { owned.add(c.quotaInfo); push({ ...c.quotaInfo, displayName: c.label || c.displayName || c.modelOrAlias?.model }, null); }
    for (const h of findAll(resp, 'remainingFraction')) if (!owned.has(h)) push({ ...h, displayName: h.displayName || h.label }, null);
  }
  return out;
}
export function quotaFamilies(buckets) {
  const fams = new Map(), ring = (b) => (b ? { usedFraction: b.usedFraction, resetTime: b.resetTime ?? null, window: b.window ?? null, label: b.label ?? null } : null);
  const rank = (b) => Math.round(b.usedFraction * 1e6) * 10 - (WINDOW_RANK[b.window] ?? 9);
  for (const b of buckets) {
    const g = b.group && b.group !== 'model' ? b.group : null, hit = FAMILIES.filter(([, re]) => re.test(g || b.label)).map(([f]) => f);
    const name = hit.length ? hit.join(' · ') : (g ? shortLabel(g.replace(/\bmodels?\b/gi, '')) : null);
    (fams.get(name) ?? fams.set(name, []).get(name)).push(b);
  }
  if (fams.size > 1) fams.delete(null);
  for (const [k, bs] of [...fams]) if (k && bs.every((b) => b.group === 'model')) {
    const p = [...fams.keys()].find((x) => x && x !== k && x.split(' · ').includes(k));
    if (p) { fams.get(p).push(...bs); fams.delete(k); }
  }
  return [...fams].map(([name, bs]) => {
    const { usedFraction, window, resetTime, label } = bs.reduce((a, b) => (rank(b) > rank(a) ? b : a));
    const wk = bs.find((b) => b.window === 'weekly'), fh = bs.find((b) => b.window === '5h') ?? bs.find((b) => b.window === 'daily') ?? (wk ? bs.find((b) => b.group === 'model' && !b.window) : null);
    return { name, usedFraction, window, resetTime, label, weekly: ring(wk), fiveHour: ring(fh), buckets: bs };
  });
}
export function modelQuotas(status, { skipFamilies = [] } = {}) {
  const pools = new Map(), perFam = {};
  for (const c of findAll(status, 'quotaInfo')) {
    const q = c.quotaInfo, label = c.label || c.displayName || c.modelOrAlias?.model, rem = q && label && !c.disabled ? remFrac(q, false) : null;
    const fam = rem == null ? null : (FAMILIES.find(([, re]) => re.test(label))?.[0] ?? label);
    if (!fam || skipFamilies.includes(fam)) continue;
    const k = `${rem.toFixed(4)}|${q.resetTime || ''}`, p = pools.get(k) ?? pools.set(k, { f: new Set(), l: new Set(), rem, resetTime: q.resetTime || null }).get(k);
    p.f.add(fam); p.l.add(label);
  }
  for (const p of pools.values()) for (const f of p.f) perFam[f] = (perFam[f] || 0) + 1;
  return [...pools.values()].map((p) => qItem([...p.f].every((x) => perFam[x] === 1) ? [...p.f].join(' · ') : [...p.l].join(' / '), p.rem, p.resetTime, { group: 'model', models: [...p.l] })).sort((a, b) => a.label.localeCompare(b.label));
}
export function checklistOf(r) {
  let path = r.checklistFile, prog = path ? readProgress(path) : null;
  if (!prog?.items.length && r.id) { const art = join(BRAIN, r.id, 'task.md'), p = art !== path ? readProgress(art) : null; if (p && (p.items.length || !prog)) { prog = p; path = art; } }
  const file = path ? path.split('/').slice(-2).join('/') : null;
  const src = prog?.items.length ? ['file', file, prog.items, prog.note, prog.mtimeMs] : r.nativeSteps?.items?.length ? ['native', null, r.nativeSteps.items, null, r.nativeSteps.updatedAt] : null;
  if (!src) return prog?.note ? { source: 'note', file, items: [], note: prog.note, done: 0, total: 0 } : null;
  const [source, f, items, note, updatedAt] = src, sum = summarizeItems(items);
  return sum.total && sum.done === sum.total && Number.isFinite(r.turnStartedAt) && updatedAt < r.turnStartedAt ? null : { source, file: f, items: items.slice(0, 80), note, updatedAt, ...sum };
}

export class Store extends EventEmitter {
  hubPid = null; hubRestart = null; evaluated = false; started = false; rev = 1; _topoRev = 1;
  convs = new Map(); teamWatchers = new Map(); timers = []; watchers = []; lang = currentLang();
  ls = { endpoint: null, ok: false, error: null, lsVersion: null }; quota = { buckets: [], at: null, error: null };
  notifyHealth = { ok: true, status: 'unknown', detail: null };
  _lsSummaries = new Map(); _subagentCache = new Map(); _subagentMeta = new Map(); _teamIds = new Set();
  _quotaSeen = new Map(); _quotaNotified = new Set(); _lsFailStreak = 0; _lastNotifyAt = 0; _lastUiAt = 0; _brainRec = false;
  constructor(opts = {}) { super(); this.opts = { pollMs: 10_000, lsPollMs: 4000, quotaPollMs: 60_000, evalMs: 2000, alertCooldownMs: 5 * 60_000, idleUiMs: 30_000, ...opts }; }
  setNotifyHealth(h) { const n = h && { ok: !!h.ok, status: h.status || 'unknown', detail: h.detail || null }; if (n && JSON.stringify(n) !== JSON.stringify(this.notifyHealth)) { this.notifyHealth = n; this.touch(); } }
  scanSubagents(parentId) {
    const dir = subagentsDirOf(parentId), st = statOf(dir); if (!st) return [];
    const files = safeReaddir(dir).filter((f) => f.endsWith('.json')).sort(), stamp = `${st.mtimeMs}|${files.map((f) => `${f}:${statOf(join(dir, f))?.mtimeMs || 0}`).join(',')}`;
    const hit = this._subagentCache.get(parentId); if (hit?.stamp === stamp) return hit.childIds;
    const childIds = []; let changed = false;
    for (const f of files) {
      const j = readJson(join(dir, f)), cid = j?.conversationId; if (!cid || !ID_RE.test(cid)) continue;
      childIds.push(cid);
      const next = { parentId, type: j.subagentDescriptor?.typeName || null, role: j.subagentDescriptor?.role || null, killed: j.state === 'SUBAGENT_STATE_KILLED' }, prev = this._subagentMeta.get(cid);
      if (!prev || prev.parentId !== next.parentId || prev.type !== next.type || prev.role !== next.role || prev.killed !== next.killed) {
        this._subagentMeta.set(cid, next); changed = true; const kid = this.convs.get(cid); if (kid) { kid._evalDirty = true; kid._stub = null; }
      }
    }
    this._subagentCache.set(parentId, { stamp, childIds }); if (changed) { this._topoRev++; this.touch(); }
    return childIds;
  }
  _metaOf(c, dbMap) {
    const sub = this._subagentMeta.get(c.id), db = dbMap?.get(c.id);
    return { parentId: c.ls?.parentId || sub?.parentId || db?.parentId || c.run.parentId || null, rootId: c.ls?.rootId || null, agentName: c.ls?.agentScript || db?.agentName || c.run.agentName || null,
      role: c.ls?.subagentRole || sub?.role || null, subagentType: c.ls?.subagentType || sub?.type || null, killed: Boolean(c.ls?.killed || sub?.killed || db?.killed), title: c.title || c.ls?.summary || db?.title || c.run.prompt || c.id.slice(0, 8) };
  }
  _loadConv(id, ann) {
    if (this.convs.has(id)) return this.convs.get(id);
    const file = transcriptOf(id); if (!statOf(file)) return null;
    const a = ann ?? readAnnotation(id), p = this._lsSummaries.get(id), c = { id, file, tailer: new JsonlTailer(file), run: createRun(id), title: a.title, viewedAt: a.viewedAt, annMtime: a.mtimeMs, ls: null, lsAt: null, _evalDirty: true };
    this.convs.set(id, c); this._topoRev++; this.touch(); this.ingest(c); this.scanSubagents(id);
    if (p) this._applySummary(c, p.s, p.at);
    return c;
  }
  bootstrapFocused() {
    const dbMap = convSummaries(), dbKids = new Map(), q = [];
    for (const [cid, row] of dbMap) if (row.parentId) (dbKids.get(row.parentId) ?? dbKids.set(row.parentId, []).get(row.parentId)).push(cid);
    const rank = (dir, toPath) => safeReaddir(dir).map((f) => f.replace(/\.pbtxt$/, '')).filter((id) => ID_RE.test(id)).map((id) => [statOf(toPath(id))?.mtimeMs || 0, id]).filter(([m]) => m).sort((a, b) => b[0] - a[0]);
    for (const [m, id] of rank(ANNOTATIONS, (i) => join(ANNOTATIONS, `${i}.pbtxt`))) { if (q.length && (q[0].annMtime || 0) - m > 150) break; const c = this._loadConv(id); if (c && q.push(c) >= 2) break; }
    if (!q.length) for (const [, id] of rank(BRAIN, transcriptOf)) { const c = this._loadConv(id); if (c) { q.push(c); break; } }
    for (let i = 0; i < q.length && q.length < 16; i++) {
      const cur = q[i], p = dbMap.get(cur.id)?.parentId || this._subagentMeta.get(cur.id)?.parentId || cur.run.parentId;
      for (const rel of [p, ...cur.run.children.keys(), ...(i === 0 ? [...this.scanSubagents(cur.id), ...(dbKids.get(cur.id) || [])] : [])])
        if (rel && !this.convs.has(rel) && !dbMap.get(rel)?.killed && !this._subagentMeta.get(rel)?.killed) { const c = this._loadConv(rel); if (c) q.push(c); }
    }
  }
  _hasOpenTurn(now = Date.now(), dbMap) { for (const c of this.convs.values()) if (!this._metaOf(c, dbMap).killed && (BUSY_RE.test(c.ls?.status || '') || c.hubGone || (turnOpen(c.run) && !c.run.parked && now - c.run.lastRowAt < 3600_000 && (!c.ls || now - c.run.lastRowAt <= 45_000 || (c.idleSince && now - c.idleSince < 10_000))))) return true; return false; }
  _syncTimers() {
    if (!this.started) return;
    const o = this.opts, uiAlive = Boolean(this._waiter) || (this._lastUiAt > 0 && Date.now() - this._lastUiAt < o.idleUiMs), active = uiAlive || this._hasOpenTurn();
    if (active && !this.timers.length) {
      const specs = [[() => { this.evaluate(Date.now(), { activeOnly: true }); this._syncTimers(); }, o.evalMs], [() => this.pollLs().then(() => this._syncTimers()), o.lsPollMs], [() => this.pollQuota(), o.quotaPollMs]];
      if (!this._brainRec) specs.push([() => this._hydrated && this.scan(), 15_000], [() => this.pollTranscripts(), o.pollMs]);
      this.timers = specs.map(([fn, ms]) => unref(setInterval(fn, ms)));
    } else if (!active && this.timers.length) this.timers.splice(0).forEach(clearInterval);
    if (uiAlive) { clearTimeout(this._idleTimer); this._idleTimer = unref(setTimeout(() => { this._idleTimer = null; this._syncTimers(); }, o.idleUiMs + 200)); }
  }
  _evalNow() { if (this.started && this.evaluated) this.evaluate(Date.now(), { activeOnly: true }); this._syncTimers(); }
  _onTranscript(c) { if (!this.ingest(c)) return; this._evalNow(); this.requestLsPoll(); if (c.run.lastRow?.type === 'PLANNER_RESPONSE') this.requestQuotaPoll(); }
  start() {
    if (this.started) return;
    this.started = true;
    const cachedQ = (!AG_DIR.startsWith(tmpdir()) || process.env.BETTER_VIEW_QUOTA_CACHE) ? readJson(QUOTA_CACHE)?.[AG_DIR] : null;
    if (cachedQ?.buckets?.length) this.quota = cachedQ;
    this.bootstrapFocused();
    const wAnn = safeWatch(ANNOTATIONS, (_e, f) => {
      const m = typeof f === 'string' && f.match(/^([0-9a-f-]{36})\.pbtxt$/);
      if (m) { const c = this.convs.get(m[1]); c ? this.pollAnnotation(c) : this._loadConv(m[1]); } else for (const c of this.convs.values()) this.pollAnnotation(c);
    }, () => { this._annWatchOk = false; });
    const onBrain = (_e, f) => {
      const s = typeof f === 'string' ? f.replace(/\\/g, '/') : '', m = s.match(BRAIN_EV_RE); if (!m) return !s && this._hydrated && this.scan();
      const [, cid, sys, task] = m;
      if (sys === 'logs/transcript.jsonl') { const c = this.convs.get(cid); c ? this._onTranscript(c) : this._loadConv(cid) && (this._evalNow(), this.requestLsPoll()); }
      else if (sys) { for (const kid of this.scanSubagents(cid)) this._loadConv(kid); this._syncTimers(); this.requestLsPoll(); }
      else if (task) { const c = this.convs.get(cid); if (c) { c._evalDirty = true; c._stub = null; this.touch(); } }
      else if (this._loadConv(cid)) this._evalNow();
    };
    const wBrainRec = process.platform === 'darwin' ? safeWatch(BRAIN, onBrain, () => { this._brainRec = false; this._syncTimers(); }, { recursive: true }) : null;
    this._brainRec = !!wBrainRec;
    const wConvDb = safeWatch(CONV_DB_DIR, (_e, f) => { const m = typeof f === 'string' && f.match(/^([0-9a-f-]{36})\.db(?:-wal)?$/); if (m && this._teamIds.has(m[1])) this.touch(); });
    this._annWatchOk = !!wAnn; this.watchers.push(...[wAnn, wBrainRec || safeWatch(BRAIN, onBrain), wConvDb].filter(Boolean));
    const ids = safeReaddir(BRAIN).filter((d) => ID_RE.test(d) && !this.convs.has(d));
    const step = () => { this._hydrateTimer = null; if (!this.started) return; for (let n = 0, t0 = Date.now(); n < 3 && ids.length && (!n || Date.now() - t0 < 6); n++) this._loadConv(ids.pop()); ids.length ? (this._hydrateTimer = unref(setTimeout(step, 2))) : (this._hydrated = true, this._syncTimers()); };
    ids.length ? (this._hydrateTimer = unref(setTimeout(step, 80))) : (this._hydrated = true);
    queueMicrotask(() => { if (!this.started) return; this.pollLs().then(() => this.started && (this.evaluate(), this._syncTimers())); this.pollQuota(); });
  }
  stop() {
    this.started = false; this.timers.splice(0).forEach(clearInterval);
    for (const k of ['_lsTimer', '_quotaTimer', '_quotaRetryTimer', '_notifyTimer', '_hydrateTimer', '_idleTimer']) { clearTimeout(this[k]); this[k] = null; }
    for (const w of [...this.watchers.splice(0), ...this.teamWatchers.values()]) try { w.close(); } catch {}
    this.teamWatchers.clear(); this._teamIds.clear(); this._annWatchOk = this._brainRec = false; this._dropWaiter();
  }
  watchTeam(memberIds = []) {
    if (!this.started) return;
    this._teamIds = new Set(memberIds); const desired = new Map();
    for (const id of memberIds) {
      const c = this.convs.get(id); if (!c) continue;
      desired.set(c.file, () => this._onTranscript(c));
      const cl = c.run.checklistFile || join(BRAIN, c.id, 'task.md'), sd = subagentsDirOf(c.id);
      if (cl && !desired.has(cl)) desired.set(cl, () => { c._evalDirty = true; c._stub = null; this.touch(); });
      if (statOf(sd) && !desired.has(sd)) desired.set(sd, () => { for (const kid of this.scanSubagents(c.id)) this._loadConv(kid); this._syncTimers(); this.requestLsPoll(); });
    }
    for (const [p, w] of this.teamWatchers) if (!desired.has(p)) { try { w.close(); } catch {} this.teamWatchers.delete(p); }
    for (const [p, fn] of desired) if (!this.teamWatchers.has(p)) { const w = safeWatch(p, fn, () => { try { w?.close(); } catch {} this.teamWatchers.delete(p); }); if (w) this.teamWatchers.set(p, w); }
  }
  _throttle(k, ms, fn) {
    if (!this.started) return;
    const gap = ms - (Date.now() - (this[`_last${k}`] || 0));
    if (gap <= 0) { this[`_last${k}`] = Date.now(); fn(); } else if (!this[`_${k}Timer`]) this[`_${k}Timer`] = unref(setTimeout(() => { this[`_${k}Timer`] = null; this[`_last${k}`] = Date.now(); fn(); }, gap));
  }
  requestLsPoll() { this._throttle('ls', 350, () => this.pollLs()); }
  requestQuotaPoll() { this._throttle('quota', 2500, () => this.pollQuota()); }
  _dropWaiter(val) { const w = this._waiter; if (!w) return; this._waiter = null; clearTimeout(w.timer); w.resolve(val ?? { unchanged: true, rev: this.rev, now: Date.now() }); }
  touch() {
    this.rev++; this._stateCache = null; if (this._notifyQueued || this._notifyTimer) return;
    const fire = () => {
      this._notifyQueued = false; this._notifyTimer = null; this._lastNotifyAt = Date.now();
      if (this._waiter && (this._waiter.sinceRev !== this.rev || this._waiter.focusId !== this._lastStateFocusId)) this._dropWaiter(this.state({ focusId: this._waiter.focusId }));
      this.emit('change');
    };
    const gap = 16 - (Date.now() - this._lastNotifyAt);
    if (gap <= 0) { this._notifyQueued = true; queueMicrotask(fire); } else this._notifyTimer = unref(setTimeout(fire, gap));
  }
  waitState({ focusId = null, sinceRev = null, waitMs = 0 } = {}) {
    this._dropWaiter();
    const s = this.state({ focusId, sinceRev }); if (!s.unchanged || !waitMs) return Promise.resolve(s);
    return new Promise((resolve) => { this._waiter = { focusId, sinceRev, resolve, timer: setTimeout(() => { if (this._waiter?.resolve === resolve) this._dropWaiter(); }, Math.min(15_000, waitMs)) }; this._syncTimers(); });
  }
  scan() { for (const id of safeReaddir(BRAIN)) if (ID_RE.test(id)) { const c = this._loadConv(id); if (c) this.scanSubagents(id); } }
  setLang(lang) { setLang(lang); this.relang(); this.touch(); return currentLang(); }
  relang() { const lang = currentLang(); if (lang === this.lang) return; this.lang = lang; this._topoRev++; for (const c of this.convs.values()) { c._langDirty = true; c._stub = null; c._evalDirty = true; } this.touch(); }
  _ensureLang(c) { if (!c?._langDirty) return; c._langDirty = false; c.tailer = new JsonlTailer(c.file); c.run = createRun(c.id); this.ingest(c); if (c.verdict) c.verdict = this.verdictFor(c); }
  ingest(c) {
    const rows = c.tailer.poll();
    if (c.tailer.reset) { c.tailer.reset = false; c.run = createRun(c.id); c._stub = null; this._topoRev++; this.touch(); }
    if (!rows.length) return false;
    const p0 = c.run.parentId, k0 = c.run.children.size, n0 = c.run.agentName, ts0 = c.run.turnStartedAt;
    rows.forEach((r, i) => applyRow(c.run, r, i === rows.length - 1 ? c.tailer.mtimeMs : undefined));
    if (c.run.turnStartedAt !== ts0) for (const o of this.convs.values()) if (o !== c && o.verdict && o.verdict.level !== 'OK') { o._evalDirty = true; o._stub = null; }
    if (c.run.parentId !== p0 || c.run.children.size !== k0 || c.run.agentName !== n0) { this._topoRev++; if (this.started && c.run.children.size > k0) for (const kid of c.run.children.keys()) this._loadConv(kid); }
    for (const kid of this.scanSubagents(c.id)) if (this.started && !this.convs.has(kid)) this._loadConv(kid);
    return c._evalDirty = true, c._stub = null, this.touch(), true;
  }
  pollTranscripts() { for (const c of this.convs.values()) { this.ingest(c); if (!this._annWatchOk) this.pollAnnotation(c); } }
  pollAnnotation(c) {
    const st = statOf(join(ANNOTATIONS, `${c.id}.pbtxt`)); if (!st || st.mtimeMs === c.annMtime) return;
    const ann = readAnnotation(c.id); c.annMtime = ann.mtimeMs;
    if (ann.title && ann.title !== c.title) { c.title = ann.title; c._stub = null; this._topoRev++; this.touch(); }
    if (ann.viewedAt && ann.viewedAt !== c.viewedAt) { c.viewedAt = ann.viewedAt; this.touch(); }
  }
  focus() {
    let maxV = 0; for (const c of this.convs.values()) if (c.viewedAt > maxV) maxV = c.viewedAt;
    if (!maxV) return null;
    const tied = [...this.convs.values()].filter((c) => c.viewedAt && maxV - c.viewedAt <= 100), prev = this._focus;
    let pool = tied;
    if (prev && Math.abs(maxV - prev.at) <= 100 && tied.some((c) => c.id === prev.id)) { pool = tied.filter((c) => !prev.tiedIds?.has(c.id)); if (!pool.length) return { id: prev.id, at: prev.at }; }
    else if (tied.length > 1 && prev) { const o = tied.filter((c) => c.id !== prev.id); if (o.length) pool = o; }
    const mod = (c) => Math.max(Date.parse(c.ls?.lastModifiedTime || '') || 0, c.run.lastRowAt || 0);
    const best = pool.slice().sort((a, b) => (Number(BUSY_RE.test(b.ls?.status || '')) - Number(BUSY_RE.test(a.ls?.status || ''))) || (mod(b) - mod(a)) || (b.viewedAt - a.viewedAt) || ((b.annMtime || 0) - (a.annMtime || 0)) || a.id.localeCompare(b.id))[0];
    const tiedIds = new Set(tied.map((c) => c.id)); if (prev && best.id !== prev.id) tiedIds.add(prev.id);
    return (this._focus = { id: best.id, at: best.viewedAt, tiedIds }), { id: best.id, at: best.viewedAt };
  }
  effectiveLsStatus(c) {
    const st = c.ls?.status; if (!st) return undefined;
    const open = turnOpen(c.run), last = c.run.lastRowAt, lsMod = Date.parse(c.ls?.lastModifiedTime || '');
    if (!BUSY_RE.test(st) && open && ((c.lsAt && Number.isFinite(last) && last > c.lsAt + 500) || (Number.isFinite(lsMod) && Number.isFinite(last) && last > lsMod + 5000) || (typeof c.ls?.stepCount === 'number' && typeof c.run.lastRow?.step === 'number' && c.ls.stepCount <= c.run.lastRow.step))) return undefined;
    return BUSY_RE.test(st) && !open && c.lsAt && Number.isFinite(last) && last > c.lsAt + 500 ? undefined : st;
  }
  refreshHot(focusId = null) {
    if (!this._annWatchOk) { const prev = this._focus?.id ?? null; for (const c of this.convs.values()) this.pollAnnotation(c); if ((this.focus()?.id ?? null) !== prev) this.rev++; }
    for (const id of new Set([focusId, this._annWatchOk ? null : this._focus?.id].filter(Boolean))) {
      const c = this.convs.get(id) || (this._annWatchOk ? this._loadConv(id) : null);
      if (c && (!this._annWatchOk || !this.teamWatchers.has(c.file)) && this.ingest(c)) { this._evalNow(); this.requestLsPoll(); }
    }
  }
  _applySummary(c, s, at) {
    const m = s.trajectoryMetadata || {}, ls = { status: s.status, stepCount: s.stepCount, summary: s.summary, killed: Boolean(s.killed), rootId: m.rootConversationId || null, parentId: m.parentConversationId || null,
      subagentType: m.subagentSpec?.typeName || null, subagentRole: m.subagentSpec?.role || null, agentScript: m.agentScript?.name || null, projectId: m.projectId || null,
      workspaceUri: m.workspaceUris?.[0] || s.workspaces?.[0]?.workspaceFolderAbsoluteUri || null, termination: s.latestExecutorTerminationReason || null, lastModifiedTime: s.lastModifiedTime || null };
    const prev = c.ls; c.lsAt = at;
    c.idleSince = BUSY_RE.test(ls.status || '') ? null : (c.idleSince ?? (!prev && at - (c.run.lastRowAt || 0) > 35_000 ? c.run.lastRowAt : at));
    if (JSON.stringify(ls) !== JSON.stringify(prev)) {
      c.ls = ls; c._stub = null; c._evalDirty = true;
      if (prev?.parentId !== ls.parentId || prev?.rootId !== ls.rootId || prev?.subagentRole !== ls.subagentRole || prev?.agentScript !== ls.agentScript) this._topoRev++;
      this.touch();
    }
    if (s.annotations?.title && s.annotations.title !== c.title) { c.title = s.annotations.title; c._stub = null; this._topoRev++; this.touch(); }
    const seen = Date.parse(s.annotations?.lastUserViewTime ?? ''); if (seen > (c.viewedAt || 0)) { c.viewedAt = seen; this.touch(); }
  }
  async pollLs() {
    const ep = findEndpoint(), down = (ok, msg) => {
      if (ok) for (const c of this.convs.values()) { if (BUSY_RE.test(c.ls?.status || '')) c.hubGone = true; if (c.ls) { c.ls = c._stub = null; c._evalDirty = true; this.touch(); } }
      this.setLs(null, msg);
    };
    if (!ep) return down(++this._lsFailStreak >= 2, tr('Antigravity 未运行或无法连接（仅文件模式）', 'Antigravity is not running or unreachable (files only)'));
    const prevPid = this.hubPid, wasDown = !this.ls.ok;
    if (ep.pid && this.hubPid && ep.pid !== this.hubPid) this.hubRestart = { at: Date.now(), from: this.hubPid, to: ep.pid };
    if (ep.pid) this.hubPid = ep.pid;
    try {
      const at = Date.now(), summaries = (await unary(ep, 'GetAllCascadeTrajectories')).trajectorySummaries || {};
      this._lsFailStreak = 0; this.setLs(ep, null); for (const c of this.convs.values()) c.hubGone = false;
      if ((this._hydrated || !this.started) && Object.keys(summaries).some((id) => !this.convs.has(id))) this.scan();
      for (const [id, s] of Object.entries(summaries)) {
        this._lsSummaries.set(id, { s, at });
        const parent = s.trajectoryMetadata?.parentConversationId || s.trajectoryMetadata?.rootConversationId, c = this.convs.get(id) || (BUSY_RE.test(s.status || '') || (parent && this.convs.has(parent)) ? this._loadConv(id) : null);
        if (c) this._applySummary(c, s, at);
      }
      if (wasDown || (ep.pid && prevPid && ep.pid !== prevPid) || this._quotaAuthFail) this.pollQuota();
      this._evalNow();
    } catch (e) {
      if (AUTH_ERR_RE.test(e.message || '')) { this._quotaAuthFail = true; return this.setLs(null, tr('等待账号登录…', 'Waiting for account sign-in…')); }
      down((e.cause?.code === 'ECONNREFUSED' || e.code === 'ECONNREFUSED') && ++this._lsFailStreak >= 2, tr('连接 Antigravity 失败：', 'Could not connect to Antigravity: ') + e.message);
    }
  }
  setLs(ep, error) { const next = { endpoint: ep?.name ?? null, ok: !!ep && !error, error, lsVersion: ep?.lsVersion ?? null }; if (JSON.stringify(next) !== JSON.stringify(this.ls)) { this.ls = next; this.touch(); } }
  async pollQuota() {
    const ep = findEndpoint(); if (!ep) return;
    const errors = [], run = (m) => unary(ep, m).catch((e) => (errors.push(`${m}: ${e.message}`), null)), [sumR, stR] = await Promise.all([run('RetrieveUserQuotaSummary'), run('GetUserStatus')]);
    let summary = sumR ? normalizeQuota(sumR) : []; const perModel = stR ? modelQuotas(stR, { skipFamilies: summary.length ? ['Gemini'] : [] }) : [];
    if (!summary.length && !perModel.length && stR) summary = normalizeQuota(stR);
    const buckets = [...summary, ...perModel], errStr = errors.join('; ') || null, now = Date.now();
    if (buckets.length) {
      this._quotaAuthFail = false; clearTimeout(this._quotaRetryTimer); this._quotaRetryTimer = null;
      const families = quotaFamilies(buckets); this.quota = { buckets, families, at: now, error: errStr, via: perModel.length ? 'summary+models' : 'summary' };
      this.checkQuotaExhausted(families, now);
      if (!AG_DIR.startsWith(tmpdir()) || process.env.BETTER_VIEW_QUOTA_CACHE) try { mkdirSync(dirname(QUOTA_CACHE), { recursive: true, mode: 0o700 }); writeFileSync(QUOTA_CACHE, JSON.stringify({ ...readJson(QUOTA_CACHE), [AG_DIR]: this.quota }), { mode: 0o600 }); } catch {}
    } else {
      this._quotaAuthFail = !!errStr && AUTH_ERR_RE.test(errStr); this.quota = { ...this.quota, error: errStr };
      if (this._quotaAuthFail && this.started && !this._quotaRetryTimer) this._quotaRetryTimer = unref(setTimeout(() => { this._quotaRetryTimer = null; this.pollQuota(); }, 10_000));
    }
    this.touch();
  }
  checkQuotaExhausted(families, now = Date.now()) {
    if (this._quotaAuthFail) return;
    for (const f of families || []) {
      const name = f.name || tr('额度', 'Quota'), items = [f.fiveHour, f.weekly].filter(Boolean);
      for (const b of items.length ? items : [{ usedFraction: f.usedFraction, resetTime: f.resetTime, window: f.window }]) {
        if (typeof b?.usedFraction !== 'number') continue;
        const rem = Math.max(0, 1 - b.usedFraction), win = b.window || 'default', key = `${name}|${win}`, resetKey = `${key}|${b.resetTime || ''}`, prev = this._quotaSeen.get(key);
        this._quotaSeen.set(key, { rem, resetTime: b.resetTime || null });
        if (rem > 0.05) { for (const k of [...this._quotaNotified]) if (k.startsWith(`${key}|`)) this._quotaNotified.delete(k); continue; }
        if (prev && prev.rem > 0.004 && rem <= 0.004 && !this._quotaNotified.has(resetKey)) {
          this._quotaNotified.add(resetKey); const wl = WIN_LABEL[b.window] ? tr(...WIN_LABEL[b.window]) : '';
          this.emit('alert', { id: `quota:${key}`, title: wl ? `${name} · ${wl}` : name, level: 'QUOTA', headline: tr('额度已耗尽', 'Quota exhausted'),
            evidence: [fmtReset(b.resetTime, now) || tr('当前窗口额度已用尽', 'Current quota window exhausted')], hint: tr('切换其他模型或等待额度重置', 'Switch models or wait for reset'), isFocused: false });
        }
      }
    }
  }
  activeChildren(conv, dbMap = convSummaries()) { let n = 0; for (const c of this.convs.values()) if (c !== conv && !c.hubGone) { const m = this._metaOf(c, dbMap); if (!m.killed && (m.parentId === conv.id || conv.run.children.has(c.id)) && turnOpen(c.run) && !c.run.parked && (!c.ls || BUSY_RE.test(c.ls.status || ''))) n++; } return n; }
  _superseded(c, dbMap) { const seen = new Set([c.id]); for (let cur = c, pid, i = 0; i < 10 && (pid = this._metaOf(cur, dbMap).parentId) && !seen.has(pid) && this.convs.has(pid); i++) { seen.add(pid); cur = this.convs.get(pid); if (Number.isFinite(cur.run.turnStartedAt) && Number.isFinite(c.run.lastRowAt) && cur.run.turnStartedAt > c.run.lastRowAt) return true; } return false; }
  verdictFor(c, now = Date.now(), dbMap = convSummaries()) { return assess(c.run, { activeChildren: this.activeChildren(c, dbMap), now, lsStatus: this.effectiveLsStatus(c), termination: c.ls?.termination, hubGone: !!c.hubGone, hubRestart: this.hubRestart, idleSince: c.idleSince, killed: this._metaOf(c, dbMap).killed, superseded: this._superseded(c, dbMap) }); }
  projectOf(c, pMap, dbMap) { const db = dbMap?.get(c.id); return resolveProjectName({ projectId: c.ls?.projectId || db?.projectId || null, workspaceUri: c.ls?.workspaceUri || db?.workspaceUri || null }, pMap); }
  evaluate(now = Date.now(), { activeOnly = false } = {}) {
    this.relang();
    const baseline = !this.evaluated, focusedId = this.focus()?.id ?? null, dbMap = convSummaries(); this.evaluated = true;
    let pMap = null;
    for (const c of this.convs.values()) {
      const m = this._metaOf(c, dbMap), prev = c._disp;
      if (activeOnly && !baseline && prev && !c._evalDirty && !turnOpen(c.run, { killed: m.killed }) && !c.hubGone && prev.level === 'OK' && !/THINKING|TOOL_RUNNING/.test(prev.phase)) continue;
      c._evalDirty = false;
      if (c._langDirty && (c.id === focusedId || turnOpen(c.run, { killed: m.killed }) || prev?.level !== 'OK')) this._ensureLang(c);
      if (c.ls && !BUSY_RE.test(c.ls.status || '') && turnOpen(c.run, { killed: m.killed }) && typeof c.ls.stepCount === 'number' && c.ls.stepCount > (c.run.lastRow?.step ?? -1)) this.ingest(c);
      const effLs = this.effectiveLsStatus(c);
      if (effLs && !BUSY_RE.test(effLs)) c.idleSince ??= Math.min(now, c.lsAt || now); else c.idleSince = null;
      const v = (c.verdict = this.verdictFor(c, now, dbMap)), lv = c._lastV;
      if (!lv || lv.level !== v.level || lv.phase !== v.phase || lv.title !== v.title) { c._lastV = v; c._stub = null; this.touch(); }
      c._disp = { level: v.level, phase: v.phase };
      if (baseline || !prev || m.killed || (prev.level === v.level && prev.phase === v.phase)) continue;
      const fresh = now - c.run.lastRowAt < 3600_000 || c.hubGone, cool = !c.lastAlertAt || c.lastAlertLevel !== v.level || now - c.lastAlertAt >= this.opts.alertCooldownMs;
      const shouldAlert = (ALERT_LEVELS.has(v.level) || v.level === 'WAITING') && v.level !== prev.level && fresh && cool;
      const summary = c.run.steps.at(-1)?.brief ?? '', turnMs = c.run.lastRowAt - c.run.turnStartedAt;
      const maybeFinish = !m.parentId && /THINKING|TOOL_RUNNING/.test(prev.phase) && /IDLE|BG_TASK/.test(v.phase) && v.level === 'OK' && !c.run.pending.length && turnMs >= 3 * 60_000 && !this.activeChildren(c, dbMap) && !STAGE_REPORT_RE.test(summary);
      const cl = maybeFinish ? checklistOf(c.run) : null, shouldFinish = maybeFinish && !(cl && cl.total > 0 && cl.done < cl.total);
      if (!shouldAlert && !shouldFinish) continue;
      if (!pMap) pMap = loadProjects();
      let root = c; const seen = new Set([root.id]);
      for (let i = 0, pid; i < 20 && (pid = this._metaOf(root, dbMap).parentId) && !seen.has(pid) && this.convs.has(pid); i++) { seen.add(pid); root = this.convs.get(pid); }
      const rl = convLabel(this.projectOf(root, pMap, dbMap), this._metaOf(root, dbMap).title);
      const title = m.parentId ? `${rl} · ${m.agentName || tr('子 agent', 'subagent')}` : rl, isFocused = !!focusedId && (focusedId === c.id || focusedId === root.id);
      if (shouldAlert) { c.lastAlertAt = now; c.lastAlertLevel = v.level; this.emit('alert', { id: c.id, title, level: v.level, waitingKind: v.waitingKind ?? null, headline: v.title, evidence: v.evidence, hint: v.hint, isFocused }); }
      if (shouldFinish) this.emit('finished', { id: c.id, title, turnMs, summary, isFocused });
    }
  }
  state({ focusId = null, full = false, sinceRev = null } = {}) {
    const now = Date.now();
    if (this.started) { this._lastUiAt = now; this._syncTimers(); }
    if (this._waiter && focusId !== this._waiter.focusId) this._dropWaiter();
    this.refreshHot(focusId);
    if (!full && sinceRev != null && sinceRev === this.rev && focusId === this._lastStateFocusId) return { unchanged: true, rev: this.rev, now };
    if (this.started && this._stateCache?.rev === this.rev && this._stateCache.focusId === focusId && this._stateCache.full === full) return { ...this._stateCache.data, now };
    const pMap = loadProjects(), dbMap = convSummaries(), stubById = new Map();
    for (const c of this.convs.values()) {
      const m = this._metaOf(c, dbMap), open = turnOpen(c.run, { killed: m.killed });
      if (!this.started || !c._stub || c._stub.turnOpen || c._stub.killed !== m.killed || c._stub.parentId !== m.parentId || c._stub.role !== m.role) {
        const r = c.run;
        c._stub = { id: c.id, title: m.title, firstAt: r.firstAt, lastActivityAt: r.lastRowAt, turnOpen: open, phase: phaseOf(r, now, this.effectiveLsStatus(c), { killed: m.killed }),
          parentId: m.parentId, rootId: m.rootId, agentName: m.agentName, role: m.role, subagentType: m.subagentType, killed: m.killed, parked: !!r.parked, children: [...r.children], verdict: c.verdict ?? null };
      }
      stubById.set(c.id, c._stub);
    }
    const topoKey = `${this._topoRev}|${dbMap._stamp ?? dbMap.size}`;
    if (!this._topo || !this.started || this._topo.key !== topoKey) this._topo = { key: topoKey, ...buildTeams([...stubById.values()]) };
    const { info, groups } = this._topo;
    const allTeams = groups.map((g) => {
      const ms = g.memberIds.map((id) => stubById.get(id)).filter(Boolean), rc = this.convs.get(g.rootId) || this.convs.get(ms[0].id);
      const worst = ms.reduce((w, m) => (!m.killed && (LEVEL_RANK[m.verdict?.level] ?? 0) > (LEVEL_RANK[w] ?? 0) ? m.verdict.level : w), 'OK');
      return { rootId: g.rootId, isTeam: g.isTeam, project: this.projectOf(rc, pMap, dbMap), title: this._metaOf(rc, dbMap).title, memberIds: g.memberIds,
        lastActivityAt: Math.max(...ms.map((m) => m.lastActivityAt || 0)), active: ms.filter((m) => !m.killed && m.phase !== 'IDLE').length,
        finished: ms.filter((m) => m.killed || !m.turnOpen).length, archived: ms.filter((m) => m.killed).length, worst, checklistOwner: null };
    }).sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    const focus = this.focus(), want = focusId || focus?.id || null, target = (want && allTeams.find((t) => t.rootId === want || t.memberIds.includes(want))) || allTeams[0] || null;
    this.watchTeam(target ? [target.rootId, ...target.memberIds.filter((id) => id !== target.rootId && !stubById.get(id)?.killed).sort((a, b) => (Number(!!stubById.get(b)?.turnOpen) - Number(!!stubById.get(a)?.turnOpen)) || ((stubById.get(b)?.lastActivityAt || 0) - (stubById.get(a)?.lastActivityAt || 0)))].slice(0, 24) : []);
    const kept = new Map(allTeams.slice(0, 30).map((t) => [t.rootId, t])); if (target) kept.set(target.rootId, target);
    for (const t of allTeams) if ((ALERT_LEVELS.has(t.worst) || t.worst === 'WAITING') && now - (t.lastActivityAt || 0) < 3600_000) kept.set(t.rootId, t);
    const teams = [...kept.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    const runs = [...new Set(full ? stubById.keys() : (target?.memberIds || []))].map((id) => {
      const c = this.convs.get(id); if (!c) return null;
      if (c._langDirty) this._ensureLang(c);
      const m = this._metaOf(c, dbMap), meta = convMeta(id), bd = meta?.breakdown, model = prettyModel(meta?.model) || c.run.model || null;
      const live = bd ? { used: bd.used ?? c.run.context?.used ?? null, max: bd.max ?? null, ...(bd.max ? { maxSource: 'compaction' } : {}), source: 'db', breakdown: { total: bd.total, groups: bd.groups } } : c.run.context;
      const { nativeSteps, ...snap } = snapshot(c.run, now, { lsStatus: this.effectiveLsStatus(c), liveContext: live, killed: m.killed }), checklist = checklistOf({ ...snap, nativeSteps });
      const staleNative = checklist?.source === 'native' && (m.killed || (!snap.turnOpen && !snap.parked)) && checklist.done < checklist.total;
      return { ...snap, parentId: m.parentId, agentName: m.agentName, role: m.role, subagentType: m.subagentType, project: this.projectOf(c, pMap, dbMap), title: m.title,
        model, modelId: meta?.model ?? null, effort: effortOf(meta?.model || model), lsStatus: c.ls?.status ?? null, rootId: m.rootId, termination: c.ls?.termination ?? null,
        verdict: c.verdict ?? null, team: info.get(id), checklist, progress: checklist?.total && !staleNative ? checklist.done / checklist.total : (m.killed || !snap.turnOpen) ? 1 : null };
    }).filter(Boolean).sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0));
    if (target) {
      const byId = new Map(runs.map((r) => [r.id, r])), root = byId.get(target.rootId), teamDone = !target.active && target.finished === target.memberIds.length, ms = target.memberIds.map((id) => byId.get(id)).filter(Boolean);
      const okCl = (m) => m.checklist?.total > 0 && !(m.checklist.source === 'native' && (teamDone || m.killed || (!m.turnOpen && !m.parked)) && m.checklist.done < m.checklist.total);
      target.checklistOwner = (ms.find((m) => okCl(m) && m.checklist.source === 'file' && !m.killed) || ms.find((m) => okCl(m) && m.checklist.source === 'file') || ms.find((m) => okCl(m) && !m.killed && (m.id === root?.id || m.team?.family === 'lead')))?.id ?? null;
    }
    this._lastStateFocusId = focusId;
    const data = { now, rev: this.rev, lang: this.lang, langAuto: !LANGS.includes(readPrefs().lang) && !process.env.BETTER_VIEW_LANG, ls: this.ls, quota: this.quota, notify: this.notifyHealth, runs, teams, focus, focusedTeamId: target?.rootId ?? null, totalConversations: this.convs.size };
    return (this._stateCache = { rev: this.rev, focusId, full, data }), data;
  }
}
export const parseAnnotation = (text) => {
  const t = text.match(/title:\s*"((?:[^"\\]|\\.)*)"/), v = text.match(/last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?/);
  return { title: t ? decodePbString(t[1]) : null, viewedAt: v ? Number(v[1]) * 1000 + Math.floor(Number(v[2] || 0) / 1e6) : null };
};
const readAnnotation = (id) => { const f = join(ANNOTATIONS, `${id}.pbtxt`), st = statOf(f); return st ? { ...parseAnnotation(readFileSync(f, 'utf8')), mtimeMs: st.mtimeMs } : { title: null, viewedAt: null, mtimeMs: null }; };
export const decodePbString = (s) => s.replace(/(?:\\(?:[0-7]{1,3}|x[0-9a-fA-F]{1,2}))+|\\(.)/gu, (m, c) =>
  c ? (PB_ESC[c] ?? c) : Buffer.from([...m.matchAll(/\\(?:([0-7]{1,3})|x([0-9a-fA-F]{1,2}))/g)].map(([, o, h]) => parseInt(o || h, o ? 8 : 16))).toString('utf8'));
