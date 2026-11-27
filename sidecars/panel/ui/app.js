// Better View v0.7.0 UI — Aurora Glass theme, concentric weekly/5h dual quota rings,
// bottom-left quick /compact control with 2-click safety confirm, and in-place DOM patching.
// All transcript text goes through textContent. Bilingual (zh/en), synced with server state.lang.

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';

function h(tag, attrs = {}, ...kids) {
  const el = tag.startsWith('svg:') ? document.createElementNS(SVG, tag.slice(4)) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false && kid !== '') el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

// ---------- language ----------
let LANG = /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
const L = (zh, en) => (LANG === 'en' ? en : zh);
const T = (pair) => (Array.isArray(pair) ? L(pair[0], pair[1]) : pair);
function setDocLang() { document.documentElement.lang = LANG === 'en' ? 'en' : 'zh'; }
setDocLang();

// ---------- formatting ----------
const fmtDur = (ms) => {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  const hr = Math.floor(m / 60);
  if (hr < 48) return `${hr}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(hr / 24)}d`;
};
const ago = (ms) => L(`${fmtDur(ms)}前`, `${fmtDur(ms)} ago`);
const fmtTok = (n) => (n == null ? '?' : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const pct = (f) => `${Math.round(f * 100)}%`;
const clock = (t) => (Number.isFinite(t) ? new Date(t).toTimeString().slice(0, 5) : '');

const TOOL = {
  run_command: ['命令', 'Command'], read_file: ['读取', 'Read'], view_file: ['读取', 'Read'], edit_file: ['编辑', 'Edit'],
  write_file: ['写入', 'Write'], write_to_file: ['写入', 'Write'], replace_file_content: ['编辑', 'Edit'],
  multi_replace_file_content: ['编辑', 'Edit'], search_web: ['搜索', 'Search'], manage_task: ['任务', 'Task'],
  ask_question: ['提问', 'Question'], manage_subagents: ['团队', 'Team'], invoke_subagent: ['派出', 'Dispatch'],
  send_message: ['发消息', 'Message'], schedule: ['计划', 'Schedule'], webview_browser: ['浏览器', 'Browser'],
  swarm: ['蜂群', 'Swarm'], call_mcp_tool: ['MCP', 'MCP'], list_dir: ['目录', 'List'],
  grep_search: ['检索', 'Search'], find_by_name: ['查找', 'Find'],
  enter_plan_mode: ['规划', 'Plan'], exit_plan_mode: ['结束规划', 'Exit Plan'],
};
const toolName = (t) => (TOOL[t] ? T(TOOL[t]) : t || L('工具', 'Tool'));
const VERB = {
  run_command: ['运行命令', 'Running a command'], read_file: ['读取文件', 'Reading a file'], view_file: ['读取文件', 'Reading a file'],
  write_file: ['写入文件', 'Writing a file'], write_to_file: ['写入文件', 'Writing a file'], edit_file: ['编辑文件', 'Editing a file'],
  replace_file_content: ['编辑文件', 'Editing a file'], multi_replace_file_content: ['编辑文件', 'Editing a file'],
  search_web: ['搜索网页', 'Searching the web'], invoke_subagent: ['派出子 agent', 'Dispatching a subagent'],
  send_message: ['发送消息', 'Sending a message'], manage_task: ['管理后台任务', 'Managing a background task'],
  ask_question: ['向你提问', 'Asking you'], manage_subagents: ['管理团队', 'Managing the team'],
  webview_browser: ['操作内置浏览器', 'Using the browser'], swarm: ['协调蜂群', 'Coordinating swarm'],
  call_mcp_tool: ['调用 MCP 工具', 'Calling MCP tool'], grep_search: ['检索代码', 'Searching codebase'],
};

const PHASE = {
  THINKING: { label: ['思考中', 'Thinking'], cls: 'run', icon: '✦' },
  TOOL_RUNNING: { label: ['执行中', 'Running'], cls: 'run', icon: '✦' },
  WAITING_USER: { label: ['等你回复', 'Waiting'], cls: 'wait', icon: '?' },
  BG_TASK: { label: ['后台任务', 'Background'], cls: 'run', icon: '⟳' },
  IDLE: { label: ['空闲', 'Idle'], cls: '', icon: '✓' },
};
const LEVEL = {
  WAITING: { label: ['等你操作', 'Needs you'], icon: '?', cls: 'wait' },
  SLOW: { label: ['比平时慢', 'Slower'], icon: '⚠', cls: 'slow' },
  STALLED: { label: ['疑似卡住', 'Looks stuck'], icon: '⚠', cls: 'stall' },
  RUNAWAY: { label: ['循环暴走', 'Runaway'], icon: '🔥', cls: 'stall' },
  HALTED: { label: ['已停止 · 未完成', 'Stopped'], icon: '■', cls: 'stall' },
  DEAD: { label: ['服务已退出', 'Service exited'], icon: '✕', cls: 'stall' },
  STOPPED: { label: ['已停止', 'Stopped'], icon: '■', cls: '' },
};
const levelLabel = (lv) => T(LEVEL[lv].label);
const ALERT = new Set(['STALLED', 'HALTED', 'DEAD', 'RUNAWAY']);
const RANK = { DEAD: 5, HALTED: 4, STALLED: 4, RUNAWAY: 4, WAITING: 3, SLOW: 2, STOPPED: 1 };
const levelOf = (r) => (r?.verdict && LEVEL[r.verdict.level] ? r.verdict.level : null);

const STATUS = {
  DONE: ['✓', 's-ok', ['完成', 'Done']], ERROR: ['✕', 's-err', ['出错', 'Error']], RUNNING: ['◐', 's-run', ['运行中', 'Running']],
  BACKGROUND: ['⟳', 's-run', ['后台运行', 'In background']], CANCELED: ['⊘', 's-idle', ['已取消', 'Canceled']],
  KILLED: ['⊘', 's-idle', ['已终止', 'Killed']], ORPHANED: ['⊘', 's-err', ['服务重启后中断', 'Cut off by restart']],
  UNFINISHED: ['⊘', 's-err', ['未完成（已停止）', 'Unfinished']],
};
const FAMILY = { lead: ['协调', 'Lead'], explore: ['调研', 'Explore'], build: ['实现', 'Build'], review: ['审查', 'Review'] };
const YOU = () => L('你的会话', 'Your conversation');
const agentLabel = (m) => (m.team.depth === 0 ? YOU() : m.team.name);

const META_TOOLS = new Set(['update_focus', 'update_steps']);
const isNoiseStep = (s) => s.kind === 'tool' && (
  META_TOOLS.has(s.tool)
  || s.tool === 'mcp_better-view_view_open'
  || (s.tool === 'call_mcp_tool' && /^better-view_view:open\b/.test(s.brief || ''))
);

// ---------- state ----------
let state = null;
let skew = 0;
let byId = new Map();
const runCache = new Map(); // LRU cache of recently viewed runs so switching back renders immediately
let selected = null;
let manualAt = null;
let manualFocusId = null;
let lastFocus = null;
let detailId = null;
let requestedFocus = null;
const open = new Set();
const now = () => Date.now() + skew;
const PARAMS = new URLSearchParams(location.search);
const TOKEN = PARAMS.get('token');
if (PARAMS.has('embed') || /\/(sidebar|aux)\/?$/.test(location.pathname) || window.parent !== window) document.documentElement.dataset.embed = '1';
const HOST_CONV = /^[0-9a-f-]{36}$/.test(PARAMS.get('conversationId') || '') ? PARAMS.get('conversationId') : null;

window.addEventListener('message', (e) => {
  if (e.source !== window.parent || e.data?.type !== 'theme-change') return;
  const theme = e.data.payload?.theme;
  if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
});

// ---------- toast & 2-click confirm ----------
const toastEl = $('toast');
let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
}
let confirmKey = null;
let confirmTimer = null;
function armConfirm(key) {
  confirmKey = key;
  clearTimeout(confirmTimer);
  confirmTimer = setTimeout(() => { confirmKey = null; render(); }, 4000);
  render();
}

// Per-conversation quick-compact progress state (clears once compactions increases or timeout)
const compacting = new Map(); // convId -> { beforeCount, timer }

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fallback below */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

// ---------- tooltip ----------
const tip = $('tip');
let tipOwner = null;
function showTip(el, content, x, y, below = 14) {
  if (tipOwner !== el || tip.style.display === 'none') {
    const c = typeof content === 'function' ? content() : content;
    tip.classList.toggle('rich', c instanceof Node);
    if (c instanceof Node) tip.replaceChildren(c);
    else tip.textContent = c;
  }
  tipOwner = el;
  tip.style.display = 'block';
  tip.style.left = `${Math.max(8, Math.min(x + 12, innerWidth - tip.offsetWidth - 8))}px`;
  const th = tip.offsetHeight;
  tip.style.top = `${y + below + th > innerHeight - 8 ? Math.max(8, y - th - 10) : y + below}px`;
}
function hideTip() { tipOwner = null; tip.style.display = 'none'; }
const tips = new WeakMap();
let pointer = null;
function attachTip(el, text) {
  if (!text) return el;
  const had = tips.has(el);
  tips.set(el, text);
  if (!had) {
    el.addEventListener('mousemove', (e) => { pointer = [e.clientX, e.clientY]; const t = tips.get(el); if (t) showTip(el, t, e.clientX, e.clientY); });
    el.addEventListener('mouseleave', hideTip);
    el.addEventListener('focusin', () => { if (el.matches(':focus-visible, :has(:focus-visible)')) { pointer = null; const t = tips.get(el); const r = el.getBoundingClientRect(); if (t) showTip(el, t, r.left, r.bottom, 6); } });
    el.addEventListener('focusout', hideTip);
  }
  return el;
}

// ---------- motion ----------
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const calm = () => REDUCED.matches;
if (PARAMS.get('frames') === 'timer') window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);

const tweens = new Map();
const easeOut = (x) => 1 - (1 - x) ** 3;
function tweenAt(s, t = performance.now()) {
  const x = (t - s.t0 - s.delay) / s.dur;
  return x >= 1 ? s.to : x <= 0 ? s.from : s.from + (s.to - s.from) * easeOut(x);
}
function tween(key, to, { from = 0, dur = 760, delay = 0 } = {}) {
  const t = performance.now();
  let s = tweens.get(key);
  if (!s) tweens.set(key, (s = { from: calm() ? to : from, to, t0: t, dur, delay }));
  else if (s.to !== to) Object.assign(s, { from: calm() ? to : tweenAt(s, t), to, t0: t, dur, delay: 0 });
  return s;
}
const gliding = new Set();
let frame = 0;
function step() {
  frame = 0;
  const t = performance.now();
  for (const g of gliding) {
    if (!g.el.isConnected) { gliding.delete(g); continue; }
    const v = tweenAt(g.s, t);
    g.apply(g.el, v);
    if (v === g.s.to) gliding.delete(g);
  }
  if (gliding.size) frame = requestAnimationFrame(step);
}
function glide(el, key, to, apply, opts) {
  const s = tween(key, to, opts);
  const v = tweenAt(s);
  apply(el, v);
  if (v !== s.to) { gliding.add({ el, s, apply }); frame ||= requestAnimationFrame(step); }
  return el;
}

const shots = new Map();
function fx(el, key, cls, fire = false, { delay = 0, dur = 650 } = {}) {
  if (!el || calm()) return el;
  const t = performance.now();
  if (fire) shots.set(key, { at: t + delay, end: t + delay + dur });
  const s = shots.get(key);
  if (!s) return el;
  if (t > s.end) { shots.delete(key); return el; }
  el.classList.add(cls);
  el.style.setProperty('--d', `${Math.round(s.at - t)}ms`);
  return el;
}

const last = new Map();
function changed(key, v) { const had = last.has(key), p = last.get(key); last.set(key, v); return had && p !== v; }
function rose(key, v) { const p = last.get(key); last.set(key, v); return p != null && v > p; }
const seen = new Set();
let fresh = true;
function arrived(key) { const n = !seen.has(key); seen.add(key); return n && !fresh; }
function syncLoops() {
  for (const a of document.getAnimations?.() || []) if (a.startTime !== 0 && a.effect?.getTiming?.().iterations === Infinity) a.startTime = 0;
}

const fxLayer = document.body.appendChild(h('div', { class: 'fx', 'aria-hidden': 'true' }));
const afterRender = [];
function burst(el, n = 12) {
  if (calm() || !el?.isConnected || !fxLayer.animate) return;
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  const css = getComputedStyle(document.documentElement);
  const colors = ['--l0', '--l1', '--l2', '--l3'].map((v) => css.getPropertyValue(v).trim());
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let i = 0; i < n; i++) {
    const p = fxLayer.appendChild(h('i', { style: `left:${cx - 2.5}px;top:${cy - 2.5}px;background:${colors[i % colors.length]};${i % 3 ? '' : 'border-radius:50%'}` }));
    const a = (i / n) * 2 * Math.PI + Math.random() * 0.6;
    const d = 18 + Math.random() * 26;
    const dx = Math.cos(a) * d * 1.2, dy = Math.sin(a) * d - 8;
    const spin = (Math.random() * 2 - 1) * 240;
    const done = () => p.remove();
    p.animate([
      { transform: 'translate(0,0) rotate(0deg) scale(.6)', opacity: 1 },
      { transform: `translate(${dx}px,${dy}px) rotate(${spin / 2}deg) scale(1)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx * 1.1}px,${dy + 14}px) rotate(${spin}deg) scale(.5)`, opacity: 0 },
    ], { duration: 850 + Math.random() * 260, easing: 'cubic-bezier(.15,.7,.35,1)' }).finished.then(done, done);
  }
}

let pulseSig = '';
function heartbeat(s) {
  const sig = JSON.stringify((s.runs || []).map((r) => [r.id, r.lastActivityAt, r.phase, r.checklist?.done]));
  if (sig === pulseSig) return;
  pulseSig = sig;
  const dot = $('conn').firstElementChild;
  if (!dot || calm()) return;
  dot.classList.remove('beat');
  void dot.offsetWidth;
  dot.classList.add('beat');
}

// ---------- state-gated cosmic aura & hidden-frame animation pause ----------
let lastCosmosMood = '';
let cosmosTimer = null;
function setCosmos(mode, autoClearMs = 0) {
  clearTimeout(cosmosTimer);
  cosmosTimer = null;
  document.documentElement.dataset.cosmos = mode;
  if (autoClearMs > 0) {
    cosmosTimer = setTimeout(() => {
      cosmosTimer = null;
      if (document.documentElement.dataset.cosmos === mode) document.documentElement.dataset.cosmos = 'off';
    }, autoClearMs);
  }
}
function syncCosmos(mood = 'idle') {
  const root = document.documentElement;
  root.dataset.mood = mood;
  if (document.hidden || calm()) {
    lastCosmosMood = mood;
    return setCosmos('off');
  }
  const prev = lastCosmosMood;
  lastCosmosMood = mood;
  if (mood === prev) return;
  const isRun = mood === 'run' || mood === 'wait';
  const wasRun = prev === 'run' || prev === 'wait' || prev === 'slow';
  if (isRun) setCosmos('run', 7000);
  else if (mood === 'done' && wasRun) setCosmos('done', 4400);
  else setCosmos('off'); // idle, stall, slow, or cold-boot done: zero ambient motion
}
function syncVisibility() {
  const root = document.documentElement;
  if (document.hidden) {
    root.dataset.hidden = '1';
    setCosmos('off');
  } else {
    delete root.dataset.hidden;
  }
}
document.addEventListener('visibilitychange', syncVisibility);
REDUCED.addEventListener?.('change', () => { if (calm()) setCosmos('off'); });
syncVisibility();

function go(update, dir = 'fade') {
  if (calm() || !document.startViewTransition || document.hidden) { update(); return; }
  const root = document.documentElement;
  root.dataset.nav = dir;
  const clear = () => { if (root.dataset.nav === dir) delete root.dataset.nav; };
  let ran = false;
  const run = () => { if (!ran) { ran = true; update(); } };
  try {
    const vt = document.startViewTransition(run);
    vt.finished.then(clear, clear);
    setTimeout(() => { if (!ran) { vt.skipTransition(); run(); } }, 250);
  } catch { clear(); run(); }
}

// ---------- language switch ----------
const langBtn = $('lang');
langBtn.addEventListener('click', async (e) => {
  const want = e.altKey ? 'auto' : LANG === 'zh' ? 'en' : 'zh';
  if (want !== 'auto') go(() => { LANG = want; setDocLang(); render(); });
  try { await saveLang(want); } catch (err) { lastError = `lang: ${err.message}`; }
});
async function saveLang(lang) {
  if (window.BV_HOST) return window.BV_HOST.callTool('set_language', { lang });
  const headers = { 'Content-Type': 'application/json', ...(TOKEN ? { 'X-Sidecar-Token': TOKEN } : {}) };
  const res = await fetch('api/lang', { method: 'POST', headers, body: JSON.stringify({ lang }) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
function renderLang() {
  langBtn.hidden = false;
  langBtn.textContent = LANG === 'zh' ? 'EN' : '中';
  langBtn.title = L(`切换到 English（当前：${state?.langAuto ? '跟随 Antigravity' : '手动选择'}；按住 Option 点击恢复跟随）`,
    `Switch to 中文 (now: ${state?.langAuto ? 'following Antigravity' : 'manual'}; Option-click to follow Antigravity)`);
  langBtn.setAttribute('aria-label', langBtn.title);
}

// ---------- 1. Concentric Dual-Ring Quota Cards (In-Place DOM Patching) ----------
const WINDOW_LONG = { '5h': ['5 小时', '5h'], daily: ['每日', 'Daily'], weekly: ['每周', 'Weekly'] };
const winLong = (w) => (WINDOW_LONG[w] ? T(WINDOW_LONG[w]) : w || '');

function untilReset(iso) {
  const ms = Date.parse(iso || '') - now();
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const m = Math.ceil(ms / 60_000), hr = Math.floor(m / 60), d = Math.floor(hr / 24);
  const dur = d ? `${d}d${hr % 24 ? ` ${hr % 24}h` : ''}` : hr ? `${hr}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
  return L(`${dur}后重置`, `Resets in ${dur}`);
}
const bucketName = (b) => (b.window ? L(`${winLong(b.window)}额度`, `${winLong(b.window)} limit`) : b.short || b.label);

function quotaSev(rem) { return rem <= 0.1 ? 'crit' : rem <= 0.3 ? 'warn' : ''; }
function poolPalette(fullName) {
  const isClaude = /claude|gpt/i.test(fullName || '');
  return isClaude
    ? { id: 'cla', out0: 'var(--cla-out-0)', out1: 'var(--cla-out-1)', in0: 'var(--cla-in-0)', in1: 'var(--cla-in-1)' }
    : { id: 'gem', out0: 'var(--gem-out-0)', out1: 'var(--gem-out-1)', in0: 'var(--gem-in-0)', in1: 'var(--gem-in-1)' };
}

function quotaTip(f, name) {
  const box = h('div', { class: 'qt' }, h('b', { class: 'qt-h' }, name));
  const shown = [];
  if (f.weekly) shown.push({ ...f.weekly, window: 'weekly' });
  if (f.fiveHour) shown.push({ ...f.fiveHour, window: f.fiveHour.window || '5h' });
  const list = shown.length ? shown : (f.buckets || []);
  for (const b of list) {
    const r = Math.max(0, 1 - (b.usedFraction ?? 0));
    const sev = quotaSev(r);
    const label = bucketName(b) === name ? L('额度', 'Limit') : bucketName(b);
    box.append(h('span', {}, label), h('span', { class: `qt-v ${sev}` }, r <= 0.004 ? L('已用尽', 'Used up') : L(`剩 ${pct(r)}`, `${pct(r)} left`)));
    const reset = r < 0.995 && untilReset(b.resetTime);
    if (reset) box.append(h('small', {}, reset));
  }
  const models = (f.buckets || []).flatMap((b) => b.models || []);
  if (models.length > 1) box.append(h('small', { class: 'qt-m' }, L(`共用：${models.join('、')}`, `Shared by ${models.join(', ')}`)));
  return box;
}

const quotaCardCache = new Map(); // poolKey -> { el, nameEl, arcOut, arcIn, rowOut, rowIn, outLbl, outVal, inLbl, inVal, outDot, inDot, pal, data }

function createQuotaCard(poolKey, fullName, pal) {
  const uid = `qr-${pal.id}-${poolKey.replace(/[^a-z0-9]/gi, '')}`;
  const defs = h('svg:defs', {},
    h('svg:linearGradient', { id: `${uid}-o`, x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
      h('svg:stop', { offset: '0%', 'stop-color': pal.out0 }),
      h('svg:stop', { offset: '100%', 'stop-color': pal.out1 })),
    h('svg:linearGradient', { id: `${uid}-i`, x1: '0%', y1: '100%', x2: '100%', y2: '0%' },
      h('svg:stop', { offset: '0%', 'stop-color': pal.in0 }),
      h('svg:stop', { offset: '100%', 'stop-color': pal.in1 })),
    h('svg:filter', { id: `${uid}-g`, x: '-25%', y: '-25%', width: '150%', height: '150%' },
      h('svg:feGaussianBlur', { stdDeviation: '1.4', result: 'b' }),
      h('svg:feMerge', {}, h('svg:feMergeNode', { in: 'b' }), h('svg:feMergeNode', { in: 'SourceGraphic' }))),
  );
  const arcOut = h('svg:circle', {
    class: 'arc-out', cx: 24, cy: 24, r: 19, fill: 'none', stroke: `url(#${uid}-o)`,
    'stroke-width': 3.7, 'stroke-linecap': 'round', pathLength: 100,
    'stroke-dasharray': '100 200', 'stroke-dashoffset': calm() ? '0' : '100',
    transform: 'rotate(-90 24 24)', filter: `url(#${uid}-g)`,
  });
  const arcIn = h('svg:circle', {
    class: 'arc-in', cx: 24, cy: 24, r: 12.6, fill: 'none', stroke: `url(#${uid}-i)`,
    'stroke-width': 3.7, 'stroke-linecap': 'round', pathLength: 100,
    'stroke-dasharray': '100 200', 'stroke-dashoffset': calm() ? '0' : '100',
    transform: 'rotate(-90 24 24)',
  });
  const svg = h('svg:svg', { class: 'dual-ring', viewBox: '0 0 48 48', role: 'img' },
    defs,
    h('svg:circle', { cx: 24, cy: 24, r: 19, fill: 'none', stroke: 'var(--track)', 'stroke-width': 3.7 }),
    h('svg:circle', { cx: 24, cy: 24, r: 12.6, fill: 'none', stroke: 'var(--track-in)', 'stroke-width': 3.7 }),
    arcOut, arcIn);

  const nameEl = h('div', { class: 'qname' }, fullName.replace(/\s*·\s*GPT$/, ''));
  const outDot = h('i', { class: 'qdot', style: `background:${pal.out0}` });
  const inDot = h('i', { class: 'qdot', style: `background:${pal.in0}` });
  const outLbl = h('span', { class: 'qlbl' });
  const outVal = h('b', { class: 'num' });
  const inLbl = h('span', { class: 'qlbl' });
  const inVal = h('b', { class: 'num' });
  const rowOut = h('div', { class: 'qrow' }, outDot, outLbl, outVal);
  const rowIn = h('div', { class: 'qrow' }, inDot, inLbl, inVal);
  const el = h('div', { class: 'qcard', tabindex: 0, 'data-pool': poolKey },
    svg, h('div', { class: 'qmeta' }, nameEl, h('div', { class: 'qrows' }, rowOut, rowIn)));

  const rec = { el, svg, nameEl, arcOut, arcIn, rowOut, rowIn, outLbl, outVal, inLbl, inVal, outDot, inDot, uid, pal, data: null, mounted: false };
  attachTip(el, () => quotaTip(rec.data, rec.fullName));
  return rec;
}

function patchQuotaCard(rec, f, fullName) {
  rec.data = f;
  rec.fullName = fullName;
  rec.nameEl.textContent = fullName.replace(/\s*·\s*GPT$/, '');

  // Outer ring = weekly (fallback to overall usedFraction if only single window exists)
  const wk = f.weekly ?? (f.fiveHour ? null : { usedFraction: f.usedFraction, window: f.window });
  // Inner ring = 5h (or daily)
  const fh = f.fiveHour ?? null;

  const wkRem = wk ? Math.max(0, 1 - (wk.usedFraction ?? 0)) : null;
  const fhRem = fh ? Math.max(0, 1 - (fh.usedFraction ?? 0)) : null;
  const wkSev = wkRem != null ? quotaSev(wkRem) : '';
  const fhSev = fhRem != null ? quotaSev(fhRem) : '';
  const worstSev = (wkSev === 'crit' || fhSev === 'crit') ? 'crit' : (wkSev === 'warn' || fhSev === 'warn') ? 'warn' : '';
  rec.el.className = `qcard ${worstSev}`;

  const applyArc = (arc, rem, sev, gradUrl, dot, baseColor) => {
    if (rem == null) { arc.style.opacity = '0'; return; }
    const stroke = sev === 'crit' ? 'var(--critical)' : sev === 'warn' ? 'var(--warning)' : gradUrl;
    arc.setAttribute('stroke', stroke);
    dot.style.background = sev === 'crit' ? 'var(--critical)' : sev === 'warn' ? 'var(--warning)' : baseColor;
    const off = (100 - rem * 100).toFixed(2);
    const set = () => { arc.setAttribute('stroke-dashoffset', off); arc.style.opacity = rem > 0.003 ? '1' : '0'; };
    if (!rec.mounted && !calm()) requestAnimationFrame(() => requestAnimationFrame(set));
    else set();
  };

  applyArc(rec.arcOut, wkRem, wkSev, `url(#${rec.uid}-o)`, rec.outDot, rec.pal.out0);
  applyArc(rec.arcIn, fhRem, fhSev, `url(#${rec.uid}-i)`, rec.inDot, rec.pal.in0);
  rec.mounted = true;

  rec.rowOut.style.display = wkRem != null ? '' : 'none';
  if (wkRem != null) {
    rec.outLbl.textContent = L('周', 'Wk');
    rec.outVal.className = `num ${wkSev}`;
    rec.outVal.textContent = wkRem <= 0.004 ? L('用尽', '0%') : pct(wkRem);
  }
  rec.rowIn.style.display = fhRem != null ? '' : 'none';
  if (fhRem != null) {
    rec.inLbl.textContent = fh?.window === 'daily' ? L('日', '1d') : '5h';
    rec.inVal.className = `num ${fhSev}`;
    rec.inVal.textContent = fhRem <= 0.004 ? L('用尽', '0%') : pct(fhRem);
  }
  const aria = [fullName, wkRem != null && `${L('周', 'Wk')} ${pct(wkRem)}`, fhRem != null && `5h ${pct(fhRem)}`].filter(Boolean).join(' ');
  rec.svg.setAttribute('aria-label', aria);
}

function renderUsage() {
  const q = state.quota || {};
  const box = $('usage');
  const raw = q.families || (q.buckets || []).map((b) => ({ ...b, name: b.short || b.label, buckets: [b] }));
  // Drop unnamed pools whenever named vendor pools exist.
  const named = raw.filter((f) => f.name);
  const fams = named.length ? named : raw;
  if (!fams.length) {
    quotaCardCache.clear();
    box.className = 'qgrid single';
    box.replaceChildren(h('div', { class: 'qempty' }, state.ls?.ok
      ? (q.error ? L('用量暂不可用', 'Usage unavailable') : L('读取额度中…', 'Loading quota…'))
      : L('离线模式（仅本地文件）', 'Offline mode (local files only)')));
    return;
  }
  box.className = `qgrid ${fams.length === 1 ? 'single' : ''}`;
  const desired = [];
  const activeKeys = new Set();
  for (const f of fams) {
    const fullName = f.name || L('额度', 'Quota');
    const key = fullName;
    activeKeys.add(key);
    let rec = quotaCardCache.get(key);
    if (!rec) {
      rec = createQuotaCard(key, fullName, poolPalette(fullName));
      quotaCardCache.set(key, rec);
    }
    patchQuotaCard(rec, f, fullName);
    desired.push(rec.el);
  }
  for (const k of [...quotaCardCache.keys()]) if (!activeKeys.has(k)) quotaCardCache.delete(k);
  // Sync children in-place without tearing down existing SVG nodes
  const sameOrder = box.children.length === desired.length && desired.every((el, i) => box.children[i] === el);
  if (!sameOrder) box.replaceChildren(...desired);
}

// ---------- task selection & focus follow fix ----------
const recent = (t) => now() - (t.lastActivityAt || 0) < 3600_000;
const teamOf = (id) => (state.teams || []).find((t) => t.memberIds.includes(id));

function syncServerFocus(id) {
  const want = id || null;
  if (want === requestedFocus) return;
  requestedFocus = want;
  if (window.BV_HOST?.setFocus) return window.BV_HOST.setFocus(want);
  if (!TOKEN && want) fetch(`api/state?focus=${encodeURIComponent(want)}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((s) => s && received(s)).catch(() => {});
}

function pickTeam() {
  const teams = state.teams || [];
  if (!teams.length) return null;
  const f = HOST_CONV && teams.some((t) => t.memberIds.includes(HOST_CONV)) ? { id: HOST_CONV, at: 1 } : state.focus;
  // Return to auto-follow whenever Antigravity reports a newer view time OR a tie-broken new focus id.
  const hostSwitched = f && manualAt != null && (f.at > manualAt || (f.at === manualAt && f.id !== manualFocusId));
  const following = manualAt == null || hostSwitched;
  if (following) {
    manualAt = null;
    manualFocusId = null;
    const t = f && teamOf(f.id);
    if (t && `${f.id}:${f.at}` !== lastFocus) {
      lastFocus = `${f.id}:${f.at}`;
      selected = t.rootId;
      detailId = f.id !== t.rootId ? f.id : null;
    }
    if (!selected || !teams.some((x) => x.rootId === selected)) selected = (t || teams[0]).rootId;
    syncServerFocus(HOST_CONV || null);
  } else {
    syncServerFocus(selected);
  }
  return teams.find((t) => t.rootId === selected) || teams[0];
}

function teamIcon(t) {
  if (LEVEL[t.worst] && t.worst !== 'SLOW') return LEVEL[t.worst].icon;
  return t.active ? '◐' : '✓';
}
let pickerSig = '';
let pickerLater = false;
function renderPicker(team) {
  const sel = $('picker');
  sel.setAttribute('aria-label', L('选择会话', 'Choose a conversation'));
  const following = manualAt == null;
  const label = (t) => `${teamIcon(t)} ${t.title}${t.isTeam ? L(`（${t.memberIds.length}）`, ` (${t.memberIds.length})`) : ''}`;
  const opts = [
    ['__focus', following && team ? team.title : L('◉ 回到 Antigravity 当前会话', '◉ Follow active conversation')],
    ...(state.teams || []).slice(0, 30).map((t) => [t.rootId, label(t)]),
  ];
  const value = following ? '__focus' : team?.rootId;
  const sig = JSON.stringify([opts, value]);
  if (sig === pickerSig) return;
  if (document.activeElement === sel) { pickerLater = true; return; }
  pickerSig = sig;
  pickerLater = false;
  sel.replaceChildren(...opts.map(([v, text]) => h('option', { value: v }, text)));
  sel.value = value;
}
$('picker').addEventListener('blur', () => { if (pickerLater && state) renderPicker(pickTeam()); });
$('picker').addEventListener('change', (e) => {
  const v = e.target.value;
  e.target.blur();
  go(() => {
    if (v === '__focus') { manualAt = null; manualFocusId = null; lastFocus = null; syncServerFocus(HOST_CONV || null); }
    else { manualAt = state.focus?.at ?? 0; manualFocusId = state.focus?.id ?? null; selected = v; detailId = null; syncServerFocus(v); }
    open.clear();
    render();
  });
});

// ---------- MCP App actions ----------
function buildDiagnosticText(r) {
  const v = r.verdict || {};
  return [
    `[Better View Diagnostic]`,
    `Conversation: ${r.title || r.id}`,
    r.model ? `Model: ${r.model}` : null,
    v.level ? `Status: ${v.level} (${v.title || ''})` : null,
    ...(v.evidence || []).map((e) => `- ${e}`),
    r.lastError?.brief ? `Last error: ${r.lastError.brief}` : null,
    r.context?.used ? `Context: ${fmtTok(r.context.used)} / ${fmtTok(r.context.max)} (compactions: ${r.compactions || 0})` : null,
  ].filter(Boolean).join('\n');
}

function buildHandoffPrompt(r) {
  const edited = [...new Set((r.timeline || []).filter((s) => /edit|write|replace/.test(s.tool || '') && s.path).map((s) => s.path))].slice(0, 8);
  return [
    L('请承接上一会话的进度继续工作：', 'Continue the work handed off from the previous conversation:'),
    `- ${L('原任务', 'Task')}: ${r.title || r.prompt || r.id}`,
    r.current?.brief ? `- ${L('中断前最后一步', 'Last active step')}: ${toolName(r.current.tool)} ${r.current.brief}` : null,
    r.lastError?.brief ? `- ${L('最近报错', 'Last error')}: ${r.lastError.brief}` : null,
    edited.length ? `- ${L('已改动文件', 'Recently edited files')}: ${edited.join(', ')}` : null,
    L('请先快速核对这些文件的当前状态，再继续完成剩余部分。', 'Please inspect the current state of these files and continue from where we left off.'),
  ].filter(Boolean).join('\n');
}

async function runAction(btn, fn, okMsg) {
  if (!btn) return;
  btn.disabled = true;
  try {
    await fn();
    if (okMsg) showToast(okMsg);
  } catch (err) {
    showToast(L(`操作失败：${err.message}`, `Action failed: ${err.message}`));
  } finally {
    btn.disabled = false;
  }
}

async function triggerQuickCompact(r) {
  const host = window.BV_HOST;
  if (host?.canMessage) {
    const prev = compacting.get(r.id);
    if (prev?.timer) clearTimeout(prev.timer);
    const timer = setTimeout(() => { compacting.delete(r.id); render(); }, 25_000);
    compacting.set(r.id, { beforeCount: r.compactions || 0, timer });
    render();
    try {
      await host.sendMessage('/compact');
      showToast(L('已发送 /compact，正在压缩上下文…', 'Sent /compact — compacting context…'));
    } catch (err) {
      console.warn('[better-view] ui/message failed:', err);
      clearTimeout(timer);
      compacting.delete(r.id);
      const copied = await copyText('/compact');
      showToast(copied ? L('直发未成功，已复制 /compact（⌘V 粘贴发送）', 'Direct send failed — copied /compact (paste to send)') : L(`发送失败：${err.message}`, `Compact failed: ${err.message}`));
      render();
    }
    return;
  }
  const copied = await copyText('/compact');
  showToast(copied ? L('已复制 /compact，粘贴到输入框发送即可压缩', 'Copied /compact — paste in chat to compact') : L('请在聊天框输入 /compact', 'Type /compact in chat'));
}

// ---------- pieces ----------
function agentState(r) {
  const lv = levelOf(r);
  if (lv && lv !== 'SLOW') return { icon: LEVEL[lv].icon, cls: lv === 'WAITING' ? 's-run' : lv === 'STOPPED' ? 's-idle' : 's-err', label: levelLabel(lv), pill: LEVEL[lv].cls };
  if (r.verdict?.waitingOn && r.turnOpen) return { icon: '◐', cls: 's-run', label: L(`等待 ${r.verdict.waitingOn} 个子 agent`, `Waiting ×${r.verdict.waitingOn}`), pill: 'run', waiting: true };
  if (r.phase !== 'IDLE') return { icon: '◐', cls: lv === 'SLOW' ? 's-warn' : 's-run', label: lv === 'SLOW' ? levelLabel('SLOW') : PHASE[r.phase] ? T(PHASE[r.phase].label) : L('运行中', 'Running'), pill: lv === 'SLOW' ? 'slow' : 'run' };
  if (!r.turnOpen) return { icon: '✓', cls: 's-ok', label: L('已完成', 'Done'), pill: 'done' };
  return { icon: '○', cls: 's-idle', label: L('空闲', 'Idle'), pill: '' };
}

function sinceSpan(t, live) {
  return live ? h('span', { class: 'num', 'data-since': t }, fmtDur(now() - t)) : h('span', { class: 'num' }, fmtDur(t));
}

function shortModelName(m) {
  return String(m || '').replace(/^Gemini\s+4\s+/i, '').replace(/^Claude\s+/i, '');
}

let lastChipsSig = '';
function renderConvHeader(team, root, members) {
  const st = teamStatus(team, members);
  const pill = $('head-pill');
  const nextCls = `pill ${st.pill}`;
  if (pill.className !== nextCls) pill.className = nextCls;
  const tx = pill.querySelector('.pill-tx');
  if (tx.textContent !== st.label) tx.textContent = st.label;
  fx(pill, `pill:${team.rootId}`, 'chg', changed(`hpill:${team.rootId}`, st.pill), { dur: 360 });
  syncCosmos(st.pill || 'idle');

  const turnStart = Number.isFinite(root?.turnStartedAt) ? root.turnStartedAt : root?.firstAt;
  const chipsSig = JSON.stringify([LANG, team.rootId, team.isTeam, members.length, !!team.active, turnStart, root?.model, root?.effort, root?.effortJump, root?.compactions]);
  if (chipsSig === lastChipsSig) return;
  lastChipsSig = chipsSig;

  const chips = [];
  if (root?.model) {
    const ef = root.effort;
    const isJump = !!root.effortJump;
    const isHigh = ef === 'xhigh' || ef === 'max';
    const cls = isJump ? 'chip-sm effort-jump' : isHigh ? 'chip-sm effort-hi' : 'chip-sm';
    const prefix = isJump || isHigh ? '⚡ ' : '';
    const tipText = isJump
      ? L(`思考深度升档提醒：近期常用 ${root.effortJump.from.toUpperCase()}，当前为 ${root.effortJump.to.toUpperCase()}（${root.model}），注意 5h/周额度消耗`,
        `Thinking effort jumped from ${root.effortJump.from.toUpperCase()} to ${root.effortJump.to.toUpperCase()} (${root.model}); watch quota burn`)
      : isHigh
        ? L(`当前模型：${root.model}（高思考深度，消耗额度较快）`, `Model: ${root.model} (high effort burns quota faster)`)
        : root.model;
    chips.push(attachTip(h('span', { class: cls }, `${prefix}${shortModelName(root.model)}`), tipText));
  }
  if (team.isTeam) {
    chips.push(h('span', { class: 'chip-sm num' }, L(`${members.length} agents`, `${members.length} agents`), team.active && turnStart ? [' · ', sinceSpan(turnStart, true)] : null));
  } else if (team.active && turnStart) {
    chips.push(h('span', { class: 'chip-sm num' }, L('已运行 ', ''), sinceSpan(turnStart, true)));
  }
  if (root?.compactions > 0) {
    const cCls = root.compactions >= 3 ? 'chip-sm comp-crit' : 'chip-sm comp-warn';
    const cTip = L(`本会话已触发 ${root.compactions} 次上下文压缩；压缩次数越多，早期细节越易衰减，建议适时新建交接会话`,
      `${root.compactions} compaction(s) in this session; repeated compactions increase context rot — consider a fresh handoff`);
    chips.push(attachTip(h('span', { class: cCls }, L(`↻ 已压缩 ${root.compactions} 次`, `↻ Compacted ×${root.compactions}`)), cTip));
  }
  $('meta-chips').replaceChildren(...chips);
}

// ---------- 4. Context Health Card (In-Place Patching + Bottom-Left Quick Compact) ----------
const severity = (f) => (f >= 0.9 ? 'crit' : f >= 0.7 ? 'warn' : 'ok');
const SOURCES = [
  { match: /^system prompt$/i, cls: 'seg-sys', label: ['系统', 'System'] },
  { match: /^tools$/i, cls: 'seg-tools', label: ['工具', 'Tools'] },
  { match: /^chat messages$/i, cls: 'seg-msgs', label: ['对话', 'Messages'] },
];
const OTHER = { cls: 'seg-other', label: ['其他', 'Other'] };
function contextSources(bd) {
  const total = bd.total || bd.groups.reduce((s, g) => s + g.tokens, 0);
  if (!total) return [];
  const out = SOURCES.map((s) => ({ ...s, tokens: 0, top: [] }));
  const other = { ...OTHER, tokens: 0, top: [], parts: [] };
  for (const g of bd.groups) {
    const s = out.find((x) => x.match.test(g.name));
    if (s && g.tokens / total >= 0.05) { s.tokens += g.tokens; s.top = g.top || []; } else { other.tokens += g.tokens; other.parts.push(g); }
  }
  return [...out.filter((s) => s.tokens > 0), ...(other.tokens > 0 ? [other] : [])].map((s) => ({ ...s, share: s.tokens / total }));
}
const SRC_LABEL = { live: ['实时', 'live'], 'last-live': ['最近实时值', 'last live'], db: ['Antigravity 记录', 'Antigravity DB'] };

let ctxDom = null;
function ensureCtxDom() {
  if (ctxDom) return ctxDom;
  const lbl = h('span', { class: 'ctx-lbl' });
  const total = h('b', { class: 'num' });
  const fill = h('i', {});
  const mark = h('b', { hidden: true });
  const meter = h('div', { class: 'meter', role: 'meter', 'aria-valuemin': 0 }, fill, mark);
  const legend = h('div', { class: 'legend' });
  const compactSpark = h('span', { class: 'spark', 'aria-hidden': 'true' }, '✦');
  const compactTx = h('span', {});
  const compactBtn = h('button', { class: 'compact-btn', type: 'button' }, compactSpark, compactTx);
  const cacheEl = h('span', { class: 'num' });
  const handoffBtn = h('button', { class: 'mini-act', type: 'button', hidden: true });
  const right = h('div', { class: 'ctx-right' }, cacheEl, handoffBtn);
  const foot = h('div', { class: 'ctx-foot' }, compactBtn, right);
  const box = $('ctx');
  box.replaceChildren(h('div', { class: 'row' }, lbl, total), meter, legend, foot);
  ctxDom = { box, lbl, total, meter, fill, mark, legend, compactBtn, compactSpark, compactTx, cacheEl, handoffBtn, segSig: '', curRun: null };

  compactBtn.addEventListener('click', () => {
    const r = ctxDom.curRun;
    if (!r || compactBtn.disabled) return;
    const ck = `compact:${r.id}`;
    if (confirmKey !== ck) return armConfirm(ck);
    confirmKey = null;
    clearTimeout(confirmTimer);
    triggerQuickCompact(r);
  });
  handoffBtn.addEventListener('click', () => {
    const r = ctxDom.curRun;
    if (!r || !window.BV_HOST?.canMessage) return;
    const ck = `ctx-handoff:${r.id}`;
    if (confirmKey !== ck) return armConfirm(ck);
    confirmKey = null;
    clearTimeout(confirmTimer);
    runAction(handoffBtn, () => window.BV_HOST.sendMessage(buildHandoffPrompt(r), { target: 'new' }), L('已新建交接会话', 'Started handoff chat'));
  });
  return ctxDom;
}

function renderContext(r) {
  const box = $('ctx');
  box.setAttribute('aria-label', L('上下文', 'Context'));
  const c = r?.context;
  if (!c || c.used == null) { box.hidden = true; return; }
  box.hidden = false;
  const dom = ensureCtxDom();
  dom.curRun = r;

  // Clear compacting spinner automatically once a new CHECKPOINT is detected
  const cp = compacting.get(r.id);
  if (cp && (r.compactions || 0) > cp.beforeCount) {
    clearTimeout(cp.timer);
    compacting.delete(r.id);
    showToast(L('上下文已压缩完成 ✓', 'Context compacted ✓'));
  }

  const src = T(SRC_LABEL[c.source] || ['估算', 'estimate']);
  const who = r.team?.depth ? ` · ${r.team.name}` : '';
  const capHint = c.maxSource === 'compaction' ? L('压缩上限', 'compact cap') : '';
  dom.lbl.replaceChildren(L('上下文', 'Context'), capHint && h('small', {}, capHint), who);

  if (!c.max) {
    dom.total.className = 'num';
    dom.total.textContent = L(`约 ${fmtTok(c.used)}`, `~${fmtTok(c.used)}`);
    dom.meter.hidden = true;
    dom.legend.replaceChildren();
  } else {
    dom.meter.hidden = false;
    const f = Math.min(1, c.used / c.max);
    const sev = severity(f);
    const parts = c.breakdown ? contextSources(c.breakdown) : [];
    const key = `ctx:${r.id}`;

    dom.total.className = `num ${sev === 'ok' ? '' : sev}`;
    dom.total.textContent = `${fmtTok(c.used)} / ${fmtTok(c.max)} · ${pct(f)}`;
    dom.meter.className = `meter ${parts.length ? 'seg' : sev}`;
    dom.meter.setAttribute('aria-valuemax', c.max);
    dom.meter.setAttribute('aria-valuenow', c.used);
    dom.meter.setAttribute('aria-label', L('上下文用量', 'Context used'));
    dom.fill.style.width = `${Math.max(f * 100, parts.length && f > 0 ? 2 : 0).toFixed(2)}%`;

    if (c.afterCompaction != null && c.afterCompaction < c.used) {
      dom.mark.hidden = false;
      dom.mark.style.left = `${((c.afterCompaction / c.max) * 100).toFixed(1)}%`;
    } else {
      dom.mark.hidden = true;
    }

    const segSig = JSON.stringify([LANG, parts.map((p) => [p.cls, p.tokens])]);
    if (segSig !== dom.segSig) {
      dom.segSig = segSig;
      dom.fill.replaceChildren(...parts.map((p) => attachTip(
        h('span', { class: p.cls, style: `flex:${p.tokens} 1 0` }),
        [`${T(p.label)} · ${fmtTok(p.tokens)} · ${pct(p.share)}`, ...(p.parts || p.top).slice(0, 3).map((k) => `  ${k.name}: ${fmtTok(k.tokens)}`)].join('\n'),
      )));
      dom.legend.replaceChildren(...parts.map((p) =>
        h('span', { 'data-k': p.cls }, h('i', { class: p.cls, 'aria-hidden': 'true' }), T(p.label), h('span', { class: 'num' }, fmtTok(p.tokens)))));
    }

    attachTip(dom.meter, [
      L(`已用 ${c.used.toLocaleString()} / ${c.max.toLocaleString()}（${pct(f)}）`, `${c.used.toLocaleString()} / ${c.max.toLocaleString()} (${pct(f)})`),
      c.maxSource === 'compaction' && L('上限取自实际自动压缩阈值（非标称 1M 窗口）', 'Limit reflects the active auto-compaction ceiling'),
      c.afterCompaction != null && L(`压缩后约 ${c.afterCompaction.toLocaleString()}（刻线）`, `~${c.afterCompaction.toLocaleString()} after compaction`),
      r.cacheHitPct != null && L(`会话缓存命中率：${r.cacheHitPct}%`, `Session cache hit: ${r.cacheHitPct}%`),
      L(`来源：${src}`, `Source: ${src}`),
    ].filter(Boolean).join('\n'));

    const grown = rose(`ctxu:${key}`, c.used) && c.used - (last.get(`ctxg:${key}`)?.used ?? 0) >= c.max * 0.005;
    const calmFor = performance.now() - (last.get(`ctxg:${key}`)?.at ?? -Infinity) < 10_000;
    if (grown && !calmFor) last.set(`ctxg:${key}`, { used: c.used, at: performance.now() });
    else if (!last.has(`ctxg:${key}`)) last.set(`ctxg:${key}`, { used: c.used, at: -Infinity });
    fx(dom.meter, `glint:${key}`, 'glint', grown && !calmFor, { dur: 1100 });
  }

  // Bottom-left quick compact button (always visible, 2-click light confirm, disabled while running)
  const lv = levelOf(r);
  const runBusy = r.phase !== 'IDLE' && !ALERT.has(lv) && lv !== 'STOPPED';
  const isCompacting = compacting.has(r.id);
  const ck = `compact:${r.id}`;
  const armed = confirmKey === ck && !runBusy && !isCompacting;
  dom.compactBtn.disabled = runBusy || isCompacting;
  dom.compactBtn.className = `compact-btn ${armed ? 'armed' : ''} ${isCompacting ? 'busy' : ''}`;
  dom.compactSpark.textContent = isCompacting ? '⟳' : armed ? '⚠' : '✦';
  dom.compactTx.textContent = isCompacting
    ? L('压缩中…', 'Compacting…')
    : armed
      ? L('确认压缩？', 'Confirm /compact?')
      : L('快速压缩', 'Compact');
  const compactTip = runBusy
    ? L('当前正在执行中，等本轮结束后可一键压缩上下文', 'Wait for the current turn to finish before compacting')
    : window.BV_HOST?.canMessage
      ? L('二次点击发送 /compact，将当前对话总结为轻量检查点并释放上下文空间', 'Click twice to send /compact and free up context window space')
      : L('复制 /compact 到剪贴板（当前视图不支持直发消息）', 'Copy /compact to clipboard (direct send unavailable here)');
  attachTip(dom.compactBtn, compactTip);

  // Bottom-right cache hit rate + optional handoff button
  if (r.cacheHitPct != null) {
    dom.cacheEl.hidden = false;
    dom.cacheEl.replaceChildren(L('缓存命中 ', 'Cache '), h('span', { class: 'cache-val' }, `${r.cacheHitPct}%`));
  } else {
    dom.cacheEl.hidden = true;
  }
  const showHandoff = !!window.BV_HOST?.canMessage && ((c.max && c.used / c.max >= 0.75) || r.compactions >= 1);
  dom.handoffBtn.hidden = !showHandoff;
  if (showHandoff) {
    const hck = `ctx-handoff:${r.id}`;
    const hArmed = confirmKey === hck;
    dom.handoffBtn.className = `mini-act ${hArmed ? 'confirm' : ''}`;
    dom.handoffBtn.textContent = hArmed ? L('确认交接？', 'Confirm?') : L('新建交接', 'Handoff');
  }
}

// ---------- 5. Collapsible Alert Stack ----------
function alertActions(r, lvKey) {
  const host = window.BV_HOST;
  if (!host || (!host.canMessage && !host.canContext)) return null;
  const btns = [];
  if (host.canMessage && ['STALLED', 'HALTED', 'DEAD'].includes(lvKey)) {
    const b = h('button', {
      class: 'btn-act pri', type: 'button',
      onclick: (e) => {
        e.stopPropagation();
        runAction(b, () => host.sendMessage(L('请继续完成刚才中断的任务。', 'Please continue from where the previous turn stopped.')), L('已发送“继续”', 'Sent "continue"'));
      },
    }, L('发送“继续”', 'Send "continue"'));
    btns.push(b);
  }
  if (host.canContext) {
    const b = h('button', {
      class: 'btn-act', type: 'button',
      onclick: (e) => {
        e.stopPropagation();
        runAction(b, () => host.updateModelContext(buildDiagnosticText(r)), L('已挂入诊断上下文（下一条消息生效）', 'Diagnostic attached to next prompt'));
      },
    }, L('附带诊断上下文', 'Attach diagnostic'));
    btns.push(b);
  }
  if (host.canMessage && (r.compactions >= 1 || (r.context?.max && r.context.used / r.context.max >= 0.75))) {
    const ck = `handoff:${r.id}`;
    const armed = confirmKey === ck;
    const b = h('button', {
      class: `btn-act ${armed ? 'confirm' : ''}`, type: 'button',
      onclick: (e) => {
        e.stopPropagation();
        if (!armed) return armConfirm(ck);
        confirmKey = null;
        runAction(b, () => host.sendMessage(buildHandoffPrompt(r), { target: 'new' }), L('已在同项目新建交接会话', 'Started fresh handoff chat'));
      },
    }, armed ? L('确认新建交接？', 'Confirm handoff?') : L('新建交接会话', 'Fresh handoff'));
    btns.push(b);
  }
  return btns.length ? h('div', { class: 'al-acts' }, btns) : null;
}

function alertCard(r, who) {
  const v = r.verdict;
  const lvKey = levelOf(r);
  const lv = LEVEL[lvKey];
  if (!lv) return null;
  const goTo = who ? (e) => {
    if (selecting() || e.target.closest('button')) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openAgent(r.id);
  } : null;
  const card = h('section', { class: `alert ${lv.cls} ${goTo ? 'go' : ''}`, role: ALERT.has(v.level) ? 'alert' : 'status',
    tabindex: goTo ? 0 : null, onclick: goTo, onkeydown: goTo },
    h('div', { class: 'alert-head' },
      h('span', { class: 'alert-icon', 'aria-hidden': 'true' }, lv.icon),
      h('span', { class: 'alert-title' }, v.title || levelLabel(lvKey)),
      v.since && h('span', { class: 'num alert-since', 'data-since': v.since }, fmtDur(now() - v.since))),
    who && h('div', { class: 'who' }, h('span', {}, who), goTo && h('span', { class: 'open-it' }, L('查看详情 →', 'Details →'))));
  if (v.evidence?.length) card.append(h('ul', { class: 'evidence' }, v.evidence.map((e) => h('li', {}, e))));
  const acts = alertActions(r, lvKey);
  if (acts) card.append(acts);
  else if (v.hint) card.append(h('div', { class: 'hint' }, L('建议：', 'Tip: '), v.hint));
  return fx(card, `al:${r.id}`, 'alert-in', r._fx?.lv === lvKey, { dur: 700 });
}

function alertStack(alerts, isTeam) {
  if (!alerts.length) return null;
  const whoOf = (m) => (isTeam ? `${agentLabel(m)}${m.team.role && m.team.role !== m.team.name ? ` · ${m.team.role}` : ''}` : null);
  const box = h('div', { class: 'alerts' });
  alerts.forEach((m, i) => {
    const key = `al-exp:${m.id}`;
    if (i === 0 || open.has(key)) {
      box.append(alertCard(m, whoOf(m)));
    } else {
      const lvKey = levelOf(m);
      const lv = LEVEL[lvKey];
      box.append(h('button', {
        class: `al-mini ${lv.cls}`, type: 'button',
        onclick: () => { if (isTeam) openAgent(m.id); else { open.add(key); render(); } },
      }, h('b', {}, `${lv.icon} ${m.verdict.title || levelLabel(lvKey)}`),
      h('span', { class: 'sp' }, isTeam ? `· ${agentLabel(m)}` : (m.verdict.evidence?.[0] || '')),
      h('span', {}, '→')));
    }
  });
  return box;
}

// ---------- Checklist (agent detail + expandable Teamwork master bar) ----------
const CK_STATE = { done: ['已完成', 'Done'], doing: ['进行中', 'In progress'], next: ['下一项', 'Next'], todo: ['未开始', 'Not started'], dropped: ['已放弃', 'Dropped'] };
function renderTodoList(owner) {
  const c = owner?.checklist;
  if (!c?.items?.length) return null;
  return h('ul', { class: 'todo' }, c.items.slice(0, 20).map((i) => h('li', { class: `${i.state} d${i.depth}` },
    h('span', { class: 'ck', role: 'img', 'aria-label': CK_STATE[i.state] ? T(CK_STATE[i.state]) : i.state }),
    h('span', { class: 'tx' }, i.text))));
}

function checklistCard(owner, { title } = {}) {
  const c = owner?.checklist;
  if (!c || (!c.items.length && !c.note)) return null;
  const doneAll = c.total > 0 && c.done === c.total;
  const counter = c.total ? h('span', { class: 'aside num' }, `${c.done} / ${c.total}${doneAll ? L(' · 完成', ' · done') : ''}`) : null;
  return h('section', { class: 'card' },
    h('div', { class: 'card-h' }, h('h2', {}, title || L('阶段清单', 'Checklist')), counter),
    c.items.length ? renderTodoList(owner) : h('div', { class: 'ink2' }, L('最新进展：', 'Latest: '), c.note));
}

// ---------- Now card ----------
function nowCard(r) {
  const cur = r.current;
  const p = PHASE[r.phase] || PHASE.IDLE;
  const lv = levelOf(r);
  const halted = lv === 'HALTED' || lv === 'DEAD';
  const stopped = lv === 'STOPPED';
  const active = r.phase !== 'IDLE' && !halted && !stopped;
  const pulseCls = halted ? 'halted' : active ? '' : 'idle';
  const aside = (active || halted) && cur?.startedAt
    ? h('span', { class: `aside num ${ALERT.has(lv) ? 's-err' : ''}` }, L('已持续 ', 'For '), sinceSpan(cur.startedAt, true))
    : null;
  const card = h('section', { class: 'card now-card' },
    h('div', { class: 'card-h' }, h('h2', {}, h('i', { class: `now-pulse ${pulseCls}` }), L('当前执行', 'Now')), aside));
  if (!cur) { card.append(h('div', { class: 'muted' }, L('还没有步骤', 'No steps yet'))); return card; }

  let what = T(p.label);
  if (r.phase === 'TOOL_RUNNING') what = (VERB[cur.tool] ? T(VERB[cur.tool]) : L(`调用${toolName(cur.tool)}`, `Calling ${toolName(cur.tool)}`)) + (cur.parallel > 1 ? L(` · 并行 ${cur.parallel} 个`, ` · ${cur.parallel} parallel`) : '');
  if (r.phase === 'IDLE') what = !cur.final ? L('空闲', 'Idle') : cur.kind === 'system' ? L('上下文已压缩，等待新指令', 'Context compacted; ready for next message') : L('已回复，等待新指令', 'Replied; ready for next message');
  if (r.verdict?.waitingOn && r.turnOpen && !lv) what = L(`等待 ${r.verdict.waitingOn} 个子 agent 完成`, `Waiting for ${r.verdict.waitingOn} subagents`);
  if (halted) what = lv === 'DEAD' ? L('服务已退出，本轮中断', 'Service exited; turn cut off') : L('已停止，本轮未完成', 'Stopped; turn unfinished');
  if (stopped) what = r.verdict.title || levelLabel('STOPPED');
  const brief = halted && cur.kind === 'think' ? (r.lastError?.brief ?? '') : cur.brief;
  const body = h('div', { class: 'body' },
    h('div', { class: `what ${active ? 'shimmer' : ''}` }, what),
    brief && h('div', { class: `brief ${cur.tool === 'run_command' ? 'mono' : ''}` }, brief));
  fx(body, `now:${r.id}`, 'chg', changed(`now:${r.id}`, `${r.phase}|${cur.tool}|${cur.startedAt}|${lv || ''}`), { dur: 360 });
  card.append(h('div', { class: 'now' },
    h('div', { class: `icon ${halted ? 'halted' : active ? '' : 'idle'}` }, halted || stopped ? LEVEL[lv].icon : active ? h('span', { class: r.phase === 'THINKING' ? 'spin' : 'beam' }, p.icon) : '✓'),
    body));
  const bg = (r.bgTasks || []).filter((b) => b.status === 'RUNNING');
  if (bg.length) {
    card.append(h('div', { class: 'bglist' }, h('div', { class: 'muted', style: 'font-size:10px;margin-bottom:3px' }, L(`后台任务 ${bg.length}`, `Background tasks: ${bg.length}`)),
      h('ul', { class: 'log' }, bg.map((b) => {
        const quiet = r.verdict?.bgQuiet?.[b.id];
        return h('li', { class: 'solo' }, h('span', { class: 'tm' }, b.short), h('span', { class: 'ic s-run' }, '⟳'),
          h('span', { class: 'tx' }, b.brief, quiet && h('span', { class: 'quiet' }, L(' · ', ' · quiet '), h('span', { 'data-since': state.now - quiet }, fmtDur(quiet)), L('无输出', ''))),
          h('span', { class: 'dur num', 'data-since': b.startedAt }, fmtDur(now() - b.startedAt)));
      }))));
  }
  return card;
}

// ---------- Team flow ----------
const FAMILY_ORDER = ['lead', 'explore', 'build', 'review'];
const levelVar = (d) => `var(--l${d <= 3 ? d : d % 2 ? 3 : 2})`;
const KIND = [[/explorer|survey/i, ['调研', 'survey']], [/reviewer/i, ['审查', 'review']], [/challenger/i, ['质疑', 'challenge']], [/auditor/i, ['审计', 'audit']],
  [/orchestrator/i, ['编排', 'orchestrate']], [/coordinator/i, ['协调', 'coordinate']], [/interviewer/i, ['访谈', 'interview']], [/sentinel/i, ['值守', 'watch']]];
const FILLER = /^(teamwork|independent|agent|tier|worker|writer|explorer|survey|reviewer|challenger|auditor|orchestrator|coordinator|interviewer|sentinel|project|task|the|m\d+|\d+)$/i;
function shortJob(r) {
  if (r.team.depth === 0) return L('主会话', 'main');
  const src = String(r.team.role || r.agentName || r.team.name || '').replace(/_/g, ' ');
  const kind = KIND.find(([re]) => re.test(src))?.[1];
  const words = src.split(/\s+/).filter((w) => w && !FILLER.test(w)).slice(-2)
    .map((w) => (/^[A-Z0-9/+.&-]+$/.test(w) ? w : w.toLowerCase()));
  return [...words, kind && T(kind)].filter(Boolean).join(' ') || r.team.name;
}
const SHORT_STATUS = { done: ['完成', 'done'], run: ['运行中', 'running'], slow: ['偏慢', 'slow'], wait: ['等你', 'needs you'], stall: ['卡住', 'stuck'] };
function shortStatus(r) {
  const st = agentState(r);
  const lv = levelOf(r);
  if (lv === 'STOPPED') return { icon: '■', cls: 's-idle', text: L('已停止', 'stopped') };
  if (lv === 'RUNAWAY') return { icon: '🔥', cls: 's-err', text: L('暴走', 'runaway') };
  if (lv === 'HALTED' || lv === 'DEAD') return { icon: LEVEL[lv].icon, cls: 's-err', text: L('中断', 'halted') };
  if (st.waiting) return { icon: '◐', cls: 's-run', text: L(`等 ${r.verdict.waitingOn} 个`, `wait ×${r.verdict.waitingOn}`), spin: true };
  const pair = SHORT_STATUS[st.pill];
  if (!pair) return { icon: '○', cls: 's-idle', text: L('空闲', 'idle') };
  return { icon: st.icon, cls: st.cls, text: T(pair), spin: st.pill === 'run' || st.pill === 'slow' };
}
const shortModel = (m) => String(m || '').replace(/^Claude\s+/, '');
let teamModel = null;
function commonModel(members) {
  const n = new Map();
  for (const m of members) if (m.model) n.set(m.model, (n.get(m.model) || 0) + 1);
  const [best, count] = [...n].sort((a, b) => b[1] - a[1])[0] || [];
  return count >= 2 ? best : null;
}

const busy = (r) => r.phase !== 'IDLE' && !ALERT.has(levelOf(r)) && levelOf(r) !== 'STOPPED';
const flowSeen = new Map();
let flowIn = null;
const entering = (r) => !!flowIn && (flowIn.cascade || !flowIn.known.has(r.id));
const STEP_MS = 60;
const peek = () => (flowIn?.cascade ? Math.min(flowIn.n * STEP_MS, 1000) : 0);
const slot = () => { const d = peek(); if (flowIn?.cascade) flowIn.n++; return d; };
const openAgent = (id) => go(() => { detailId = id; render(); scrollTo(0, 0); }, 'fwd');

function flowBox(r, { single = false, enter = false, delay = 0 } = {}) {
  const st = shortStatus(r);
  const c = r.checklist;
  const active = r.phase !== 'IDLE';
  const frac = c?.total ? c.done / c.total : !r.turnOpen ? 1 : null;
  const key = `bar:${r.id}`;
  const opts = { delay: delay + 140, dur: 700 };
  const fill = frac != null && glide(h('i', {}), key, frac, (el, v) => { el.style.width = `${(v * 100).toFixed(1)}%`; }, opts);
  const num = h('span', { class: 'num' });
  if (frac != null) glide(num, key, frac, (el, v) => { el.textContent = `${Math.round(v * 100)}%`; }, opts);
  else num.textContent = active ? '…' : '—';
  const box = h('button', { class: `fbox ${single ? 'single' : ''} ${st.cls === 's-err' ? 'stall' : ''} ${busy(r) ? 'live' : ''}`, style: `--lc: ${levelVar(r.team.depth)}`, 'data-d': r.team.depth, onclick: () => openAgent(r.id) },
    h('span', { class: 'fb-job' }, shortJob(r)),
    r.model && r.model !== teamModel && h('span', { class: `fb-model ${teamModel ? 'odd' : ''}` }, shortModel(r.model)),
    h('span', { class: 'fb-bar' }, h('span', { class: `track ${frac == null && active ? 'busy' : ''}` }, fill), num),
    h('span', { class: `fb-st ${st.cls}` }, st.spin ? h('i', { class: 'ring' }) : st.icon, ' ', st.text));
  if (single) fx(box, `in:${r.id}`, 'drop', enter, { delay, dur: 400 });
  fx(box, `done:${r.id}`, 'justdone', r._fx?.pill === 'done', { dur: 1100 });
  const dur = active ? fmtDur(now() - (r.turnStartedAt || r.firstAt)) : fmtDur((r.lastActivityAt || 0) - (r.firstAt || 0));
  return attachTip(box, [agentLabel(r) + (r.team.role && r.team.role !== r.team.name ? ` · ${r.team.role}` : ''), r.model, c?.total && L(`进度 ${c.done}/${c.total}`, `Progress ${c.done}/${c.total}`), `${agentState(r).label} · ${dur}`, r.brief && r.brief.slice(0, 220)].filter(Boolean).join('\n'));
}

function link({ at = null, to = null, key = null, enter = false, delay = 0 } = {}) {
  const list = to == null ? [] : Array.isArray(to) ? to : [to];
  const style = [at != null && `--at:${at}%`, list.length && `--lc:${levelVar(list[0].team.depth)}`].filter(Boolean).join(';');
  const el = h('div', { class: `flink ${list.some(busy) ? 'live' : ''}`, 'aria-hidden': 'true', style: style || null }, h('i', {}));
  return key ? fx(el, `lk:${key}`, 'grow', enter, { delay, dur: 320 }) : el;
}

function fanRows(list) {
  const cols = Math.min(3, list.length);
  const rows = [];
  for (let i = 0; i < list.length; i += cols) rows.push(list.slice(i, i + cols));
  return h('div', { class: `fan ${rows.length > 1 ? 'multi' : ''}`, style: `--cols:${cols}` },
    rows.map((row) => {
      const rowDelay = peek();
      const el = h('div', { class: 'frow', style: `--busr:${(100 - ((row.length - 0.5) / cols) * 100).toFixed(2)}%` }, row.map((m, j) => {
        const enter = entering(m);
        const delay = flowIn?.cascade ? slot() : 100;
        const cell = h('div', { class: 'fcell', style: `--lc:${levelVar(m.team.depth)};--i:${j}` }, busy(m) && h('i', { class: 'drip' }), flowBox(m));
        return fx(cell, `in:${m.id}`, 'drop', enter, { delay, dur: 400 });
      }));
      return fx(el, `bus:${row[0].id}`, 'busgrow', row.some(entering), { delay: rowDelay, dur: 360 });
    }));
}

function fanGroup(parent, fam, list, kids, team) {
  const finished = list.filter((m) => !m.turnOpen).length;
  const busyNow = list.some((m) => m.phase !== 'IDLE' || (levelOf(m) && levelOf(m) !== 'STOPPED'));
  const key = `fam:${parent.id}:${fam}`;
  const folded = open.has(key) ? false : open.has(`-${key}`) ? true : finished === list.length && team.active > 0;
  const toggle = () => { open.delete(key); open.delete(`-${key}`); open.add(folded ? key : `-${key}`); render(); };
  const anyIn = list.some(entering);
  const lk = link({ to: list, key: `fh:${key}`, enter: anyIn, delay: peek() });
  const head = h('button', { class: 'fan-h', onclick: toggle, 'aria-expanded': String(!folded), style: `--lc: ${levelVar(parent.team.depth)}` },
    h('span', { class: `caret ${folded ? '' : 'open'}` }, '▸'), h('span', { class: 'who' }, shortJob(parent)), ' → ', h('b', {}, T(FAMILY[fam])),
    h('span', { class: 'num' }, ` ${finished}/${list.length}${finished === list.length ? ' ✓' : busyNow ? L(' · 进行中', ' · running') : ''}`));
  const out = [lk, head];
  if (folded) out.push(h('div', { class: 'chips' }, list.map((m) => h('button', { class: 'chip', onclick: () => openAgent(m.id) }, `${shortStatus(m).icon} ${shortJob(m)}`))));
  else out.push(link({ to: list, key: `fr:${key}`, enter: anyIn, delay: peek() }), fanRows(list));
  for (const m of folded ? [] : list) if (kids.get(m.id)?.length) out.push(...childFlow(m, kids, team, true));
  return out;
}

function childFlow(r, kids, team, labelled = false) {
  const children = (kids.get(r.id) || []).slice().sort((a, b) => (a.firstAt || 0) - (b.firstAt || 0));
  if (!children.length) return [];
  const out = [];
  const anyIn = children.some(entering);
  if (labelled) {
    out.push(link({ to: children, key: `lb:${r.id}`, enter: anyIn, delay: peek() }),
      h('div', { class: 'fan-h static', style: `--lc: ${levelVar(r.team.depth)}` }, h('span', { class: 'who' }, shortJob(r)), ' →'));
  }
  const fams = [...new Set(children.map((c) => c.team.family))];
  if (children.length >= 4 && fams.length >= 2) {
    for (const fam of FAMILY_ORDER.filter((f) => fams.includes(f))) out.push(...fanGroup(r, fam, children.filter((c) => c.team.family === fam), kids, team));
    return out;
  }
  if (children.length === 1) {
    const c = children[0];
    const enter = entering(c);
    const delay = flowIn?.cascade ? slot() : 120;
    out.push(link({ to: c, key: c.id, enter, delay: Math.max(0, delay - 90) }), flowBox(c, { single: true, enter, delay }), ...childFlow(c, kids, team));
    return out;
  }
  out.push(link({ to: children, key: `fan:${r.id}`, enter: anyIn, delay: peek() }), fanRows(children));
  const withKids = children.filter((c) => kids.get(c.id)?.length);
  for (const c of withKids) {
    const i = children.indexOf(c);
    const cols = Math.min(3, children.length);
    const lastRow = Math.floor(i / cols) === Math.floor((children.length - 1) / cols);
    if (withKids.length === 1 && lastRow) {
      const sub = kids.get(c.id);
      out.push(link({ at: ((i % cols) + 0.5) / cols * 100, to: sub, key: `sub:${c.id}`, enter: sub.some(entering), delay: peek() }), ...childFlow(c, kids, team).slice(1));
    } else out.push(...childFlow(c, kids, team, true));
  }
  return out;
}

function teamCard(team, members) {
  const card = h('section', { class: 'card' });
  const done = members.filter((m) => !m.turnOpen).length;
  const running = members.filter((m) => m.phase !== 'IDLE').length;
  const owner = byId.get(team.checklistOwner);
  const ck = owner?.checklist;
  card.append(h('div', { class: 'card-h' }, h('h2', {}, '◈ ', L('团队拓扑与总进度', 'Team & Progress')),
    h('span', { class: 'aside num' }, L(`${done}/${members.length} 完成 · ${running} 运行中`, `${done}/${members.length} done · ${running} active`))));

  if (ck && ck.total > 0) {
    const pKey = `tbar:${team.rootId}`;
    const expanded = open.has(pKey);
    const frac = ck.done / ck.total;
    const bar = h('button', { class: 'tbar', type: 'button', 'aria-expanded': String(expanded), onclick: () => { expanded ? open.delete(pKey) : open.add(pKey); render(); } },
      h('span', {}, `${expanded ? '▾' : '▸'} `, owner && owner.id !== team.rootId ? L('编排总进度', 'Master progress') : L('阶段进度', 'Progress')),
      h('span', { class: 'prog' }, h('i', { style: `width:${(frac * 100).toFixed(1)}%` })),
      h('b', { class: 'num' }, `${ck.done}/${ck.total} · ${pct(frac)}`));
    card.append(bar);
    if (expanded) card.append(h('div', { class: 'tbar-list' }, renderTodoList(owner)));
  }

  const kids = new Map();
  for (const m of members) if (m.team.parentId && byId.has(m.team.parentId)) {
    if (!kids.has(m.team.parentId)) kids.set(m.team.parentId, []);
    kids.get(m.team.parentId).push(m);
  }
  const root = byId.get(team.rootId);
  const depths = [...new Set(members.map((m) => m.team.depth))].sort((a, b) => a - b);
  teamModel = commonModel(members);
  const odd = teamModel ? members.filter((m) => m.model && m.model !== teamModel).length : 0;
  card.append(h('div', { class: 'mlegend' }, depths.map((d) => {
    const n = members.filter((m) => m.team.depth === d).length;
    return h('span', { 'data-d': d }, h('i', { style: `background:${levelVar(d)}` }), d === 0 ? L('主会话', 'main') : L(`第${d}层`, `L${d}`), d ? h('span', { class: 'num' }, `×${n}`) : null);
  }), teamModel && h('span', { class: 'mmodel' }, h('b', {}, shortModel(teamModel)), odd ? L(`（${odd}异）`, ` (${odd} diff)`) : '')));

  const known = flowSeen.get(team.rootId);
  flowIn = { cascade: !known, known: known || new Set(), n: 0 };
  const flow = h('div', { class: 'flow' }, flowBox(root, { single: true, enter: entering(root), delay: slot() }), ...childFlow(root, kids, team));
  const orphans = members.filter((m) => m.id !== root.id && !(m.team.parentId && byId.has(m.team.parentId)));
  for (const m of orphans) {
    const enter = entering(m);
    const delay = flowIn.cascade ? slot() : 120;
    flow.append(link({ to: m, key: m.id, enter, delay: Math.max(0, delay - 90) }), flowBox(m, { single: true, enter, delay }));
  }
  if (!team.active && done === members.length) {
    const fend = h('div', { class: 'fend', style: `--lc: ${levelVar(0)}` }, L('↩ 回到主会话 · 全部完成', '↩ back to main · all done'));
    const fire = team._done || flowIn.cascade;
    const delay = flowIn.cascade ? slot() : 220;
    flow.append(link({ key: `end:${team.rootId}`, enter: fire, delay: Math.max(0, delay - 90) }), fx(fend, `fend:${team.rootId}`, 'land', fire, { delay, dur: 520 }));
    if (team._done) afterRender.push(() => setTimeout(() => burst($('run').querySelector('.fend'), 14), Math.max(0, delay + 140)));
  }
  flowSeen.set(team.rootId, new Set(members.map((m) => m.id)));
  flowIn = null;
  teamModel = null;
  card.append(flow);
  return card;
}

// ---------- Activity log ----------
const READS = new Set(['read_file', 'view_file']);
const isRead = (s) => s.kind === 'tool' && READS.has(s.tool) && s.status === 'DONE';
function foldReads(rows) {
  const out = [];
  for (const s of rows) {
    const prev = out[out.length - 1];
    const run = prev?.reads ?? (prev && isRead(prev) ? [prev] : null);
    if (isRead(s) && run && run[0].who === s.who) {
      const reads = [...run, s];
      out[out.length - 1] = { kind: 'reads', reads, who: s.who, id: s.id, status: 'DONE', startedAt: run[0].startedAt,
        ms: reads.reduce((t, x) => t + Math.max(0, (x.endedAt - x.startedAt) || 0), 0) };
    } else out.push(s);
  }
  return out;
}

function logCard(members, multi) {
  const key = `log:${members[0]?.id}`;
  const rows = [];
  for (const m of members) {
    const halted = /HALTED|DEAD/.test(levelOf(m) || '');
    for (const s of m.timeline || []) {
      if (s.kind === 'user' || isNoiseStep(s)) continue;
      if (s.kind === 'think' && !s.final && (s.endedAt - s.startedAt) < 20000) continue;
      rows.push({ ...s, status: halted && s.status === 'RUNNING' ? 'UNFINISHED' : s.status, who: m });
    }
  }
  rows.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  if (!rows.length) return null;
  const folded = foldReads(rows);
  const LIMIT = 10;
  const shown = open.has(key) ? folded.slice(0, 120) : folded.slice(0, LIMIT);
  const list = h('ul', { class: 'log' });
  let n = 0;
  const canOpenFile = !!window.BV_HOST?.openFile;

  const row = (s, sub = false) => {
    const k = `row:${s.who.id}:${s.id}`;
    const reads = s.kind === 'reads' ? s.reads : null;
    const rk = reads && `rd:${k}`;
    const [icon, cls, labelPair] = s.kind === 'think' ? ['·', 's-idle', ['回复', 'Reply']] : STATUS[s.status] || STATUS.DONE;
    const label = T(labelPair);
    const ms = reads ? s.ms : s.endedAt - s.startedAt;
    const dur = Number.isFinite(ms) && ms >= 1000 ? fmtDur(ms) : '';
    const names = reads && [...new Set(reads.slice().reverse().map((x) => x.brief?.replace(/:\d+-\d*$/, '')).filter(Boolean))];
    const nFiles = reads && (names.length || reads.length);
    const fileClickable = !reads && canOpenFile && s.path;
    const text = reads
      ? [h('span', { class: 'tool' }, toolName('read_file')), h('span', { class: 'caret' }, open.has(rk) ? '▾' : '▸'), L(`${nFiles} 个文件：`, `${nFiles} file${nFiles > 1 ? 's' : ''}: `), names.slice(0, 3).join(L('、', ', ')), names.length > 3 ? L(' 等', ' …') : '']
      : s.kind === 'tool'
        ? [fileClickable && h('span', { class: 'fdot', 'aria-hidden': 'true' }), h('span', { class: 'tool' }, toolName(s.tool)), s.brief]
        : [s.brief || L('回复完成', 'Replied')];

    const onActivate = reads ? ((e) => {
      if (selecting() || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      open.has(rk) ? open.delete(rk) : open.add(rk);
      render();
    }) : fileClickable ? ((e) => {
      if (selecting() || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      window.BV_HOST.openFile(s.path).then((res) => {
        if (res?.isError) showToast(L('当前视图不支持侧栏打开文件', 'Cannot open file in this view'));
      });
    }) : null;

    const li = h('li', {
      class: `${s.kind === 'reads' ? 'tool reads' : s.kind} ${multi ? '' : 'solo'} ${sub ? 'sub' : ''} ${fileClickable ? 'file-row' : ''}`,
      tabindex: onActivate ? 0 : null,
      role: onActivate ? 'button' : null,
      'aria-expanded': reads ? String(open.has(rk)) : null,
      onclick: onActivate,
      onkeydown: onActivate,
    },
    h('span', { class: 'tm num' }, sub ? '' : clock(s.startedAt)),
    h('span', { class: `ic ${cls}`, 'aria-label': label }, icon),
    multi && h('span', { class: 'who' }, h('i', { class: `sw ${s.who.team.family}` }), agentLabel(s.who)),
    h('span', { class: 'tx' }, ...text),
    h('span', { class: 'dur num' }, dur));

    attachTip(li, [
      multi && (s.who.team.role || s.who.team.name),
      reads ? L(`读取 ${nFiles} 个文件，共 ${reads.length} 次（点击展开）`, `Read ${nFiles} files in ${reads.length} reads`) : s.kind === 'tool' ? `${toolName(s.tool)} · ${label}` : label,
      reads ? names.slice(0, 12).join('\n') : (s.path || s.brief),
      fileClickable && L('点击在侧栏打开此文件', 'Click to open file in side pane'),
      s.exitCode != null && L(`退出码 ${s.exitCode}`, `Exit code ${s.exitCode}`),
      dur && L(`耗时 ${dur}`, `Took ${dur}`),
    ].filter(Boolean).join('\n'));

    const a = arrived(k);
    list.append(fx(li, k, 'enter', a, { delay: a ? Math.min(n++, 10) * 30 : 0, dur: 340 }));
    if (reads && open.has(rk)) for (const x of reads) row(x, true);
  };
  for (const s of shown) row(s);
  const card = h('section', { class: 'card' },
    h('div', { class: 'card-h' }, h('h2', {}, L('活动记录', 'Activity')),
      h('span', { class: 'aside' }, multi ? L('全部 agent · 已过滤元工具', 'All agents · clean') : L('已过滤元工具 · 点击打开文件', 'Clean · click files'))),
    list);
  if (folded.length > LIMIT) card.append(h('button', { class: 'more', onclick: () => { open.has(key) ? open.delete(key) : open.add(key); render(); } }, open.has(key) ? L('收起', 'Show less') : L(`显示更早的 ${Math.min(folded.length, 120) - LIMIT} 条`, `Show ${Math.min(folded.length, 120) - LIMIT} earlier`)));
  return card;
}

// ---------- screens ----------
function teamStatus(team, members) {
  const worst = members.filter((m) => levelOf(m)).sort((a, b) => RANK[levelOf(b)] - RANK[levelOf(a)])[0];
  if (worst && levelOf(worst) !== 'SLOW') return { label: levelLabel(levelOf(worst)), pill: LEVEL[levelOf(worst)].cls };
  if (team.active) return { label: worst ? levelLabel('SLOW') : L('运行中', 'Running'), pill: worst ? 'slow' : 'run' };
  const root = byId.get(team.rootId);
  return root?.turnOpen ? { label: L('空闲', 'Idle'), pill: '' } : { label: L('已完成', 'Done'), pill: 'done' };
}

function taskScreen(team) {
  const members = team.memberIds.map((id) => byId.get(id)).filter(Boolean);
  const root = byId.get(team.rootId);
  if (!root) return [h('div', { class: 'empty' }, L('切换会话数据加载中…', 'Loading conversation…'))];
  const out = [];
  const alerts = members.filter((m) => levelOf(m) && levelOf(m) !== 'STOPPED').sort((a, b) => RANK[levelOf(b)] - RANK[levelOf(a)]).slice(0, 4);
  if (alerts.length) out.push(alertStack(alerts, team.isTeam));
  if (team.isTeam) out.push(teamCard(team, members));
  else out.push(nowCard(root));
  out.push(logCard(members, team.isTeam));
  return out;
}

function agentScreen(team, r) {
  const st = agentState(r);
  const t = r.team;
  const lead = t.parentId && byId.get(t.parentId);
  const reports = (state.runs || []).filter((x) => x.team?.parentId === r.id).length;
  const meta = [r.model, t.role && t.role !== t.name && t.role,
    lead && h('button', { class: 'linkish', onclick: () => go(() => { detailId = lead.team.depth === 0 ? null : lead.id; render(); }, 'back') }, L('上级：', 'Reports to: '), agentLabel(lead)),
    reports > 0 && L(`下属 ${reports} 个`, `${reports} reports`)]
    .filter(Boolean).map((x) => (x instanceof Node ? x : h('span', {}, x)));
  const pill = h('span', { class: `pill ${st.pill}` }, h('span', { class: 'dot' }), st.label);
  return [
    h('div', { class: 'card head' },
      h('button', { class: 'back', onclick: () => go(() => { detailId = null; render(); }, 'back') }, L('← 返回团队', '← Back to team')),
      h('div', { class: 't' }, h('h1', { title: t.depth === 0 ? team.title : t.name }, t.depth === 0 ? team.title : t.name), pill),
      meta.length && h('div', { class: 'meta' }, meta)),
    levelOf(r) && levelOf(r) !== 'STOPPED' && h('div', { class: 'alerts' }, alertCard(r)),
    r.brief && h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, L('分配的任务', 'Assigned task'))), h('div', { class: 'ink2' }, r.brief)),
    checklistCard(r, { title: L('它的进度', 'Its progress') }),
    nowCard(r),
    logCard([r], false),
  ];
}

function render() {
  if (!state) return;
  byId = new Map([...runCache, ...(state.runs || []).map((r) => [r.id, r])]);
  renderLang();
  const live = state.ls?.ok;
  const conn = $('conn');
  conn.className = `conn ${live ? 'live' : 'off'}`;
  conn.querySelector('.conn-txt').textContent = live ? '' : L('仅文件', 'Files only');
  conn.title = live ? L(`已连接 Antigravity ${state.ls?.lsVersion || ''}`, `Connected to Antigravity ${state.ls?.lsVersion || ''}`).trim() : (state.ls?.error || L('未连接 Antigravity', 'Offline'));
  renderUsage();

  const team = pickTeam();
  renderPicker(team);
  const convHead = $('conv-head');
  const main = $('run');
  if (!team) {
    convHead.classList.add('hidden');
    syncCosmos('idle');
    renderContext(null);
    main.replaceChildren(h('div', { class: 'empty' }, L('还没有发现 Antigravity 会话', 'No Antigravity conversations yet')));
    settle();
    return;
  }

  const members = team.memberIds.map((id) => byId.get(id)).filter(Boolean);
  const root = byId.get(team.rootId);
  const agent = detailId && team.memberIds.includes(detailId) ? byId.get(detailId) : null;
  if (!agent) detailId = null;

  convHead.classList.toggle('hidden', !!agent);
  if (!agent) renderConvHeader(team, root, members);
  else syncCosmos(agentState(agent).pill || 'idle');

  const others = (state.teams || []).filter((t) => t.rootId !== team.rootId && ALERT.has(t.worst) && recent(t));
  const banner = others.length > 0 && h('button', {
    class: 'others', type: 'button',
    onclick: () => go(() => { manualAt = state.focus?.at ?? 0; manualFocusId = state.focus?.id ?? null; selected = others[0].rootId; detailId = null; syncServerFocus(selected); render(); }),
  }, h('span', {}, L(`⚠ 另有 ${others.length} 个会话异常：${others[0].title}`, `⚠ ${others.length} other alert${others.length > 1 ? 's' : ''}: ${others[0].title}`)), h('span', {}, L('切换 →', 'View →')));

  const screen = `${team.rootId}/${agent?.id || ''}`;
  fresh = screen !== lastScreen;
  lastScreen = screen;
  renderContext(agent || root);
  const parts = [banner, ...(agent ? agentScreen(team, agent) : taskScreen(team))].filter(Boolean);
  parts.forEach((el, i) => fx(el, `boot:${i}`, 'rise', !booted, { delay: 40 + i * 45, dur: 400 }));
  main.replaceChildren(...parts);
  document.title = (state.teams || []).some((t) => ALERT.has(t.worst) && recent(t)) ? '⚠ Better View' : 'Better View';
  settle();
}

let lastScreen = null;
let booted = false;
function settle() {
  booted = true;
  if (tipOwner && !tipOwner.isConnected) {
    let el = pointer && document.elementFromPoint(...pointer);
    while (el && !tips.has(el)) el = el.parentElement;
    if (el) showTip(el, tips.get(el), ...pointer);
    else hideTip();
  }
  syncLoops();
  for (const f of afterRender.splice(0)) f();
}

function noteChanges() {
  for (const r of state.runs || []) {
    const lv = levelOf(r) || '';
    const pill = agentState(r).pill;
    r._fx = { lv: changed(`lv:${r.id}`, lv) ? lv : null, pill: changed(`pill:${r.id}`, pill) ? pill : null };
  }
  for (const t of state.teams || []) {
    const ms = t.memberIds.map((id) => byId.get(id)).filter(Boolean);
    const allDone = !t.active && ms.length > 0 && ms.every((m) => !m.turnOpen);
    t._done = changed(`tdone:${t.rootId}`, allDone) && allDone;
  }
}

setInterval(() => {
  for (const el of document.querySelectorAll('[data-since]')) el.textContent = fmtDur(now() - Number(el.dataset.since));
  for (const el of document.querySelectorAll('[data-ago]')) el.textContent = ago(now() - Number(el.dataset.ago));
}, 1000);

let dataSig = '';
let held = null;
const HOLD_MS = 30_000;
function selecting() {
  const sel = document.getSelection?.();
  return !!sel && !sel.isCollapsed && sel.rangeCount > 0 && document.body.contains(sel.anchorNode) && !tip.contains(sel.anchorNode);
}
function accept(s) {
  if (selecting()) {
    held = { s, since: held?.since ?? performance.now() };
    if (performance.now() - held.since < HOLD_MS) return;
  }
  held = null;
  skew = s.now - Date.now();
  const sig = JSON.stringify(s, (k, v) => (k === 'now' || k === 'rev' ? undefined : k === 'bgQuiet' && v ? Object.keys(v) : v));
  if (sig === dataSig && state) { state.now = s.now; return; }
  dataSig = sig;
  state = s;
  if (s.lang === 'zh' || s.lang === 'en') { LANG = s.lang; setDocLang(); }
  for (const r of s.runs || []) {
    runCache.delete(r.id);
    runCache.set(r.id, r);
  }
  while (runCache.size > 12) runCache.delete(runCache.keys().next().value);
  byId = new Map((s.runs || []).map((r) => [r.id, r]));
  noteChanges();
  heartbeat(s);
  render();
}
document.addEventListener('selectionchange', () => { if (held && !selecting()) accept(held.s); });

let gotState = false;
let lastError = '';
function showConn(text, title = '') {
  const conn = $('conn');
  conn.className = 'conn off';
  conn.querySelector('.conn-txt').textContent = text;
  conn.title = title;
}
function received(s) { gotState = true; accept(s); }
function failed(mode, err) {
  lastError = `${mode}: ${err?.message || err}`;
  showConn(gotState ? L('重连中…', 'Retrying…') : L('加载中…', 'Loading…'), lastError);
}

function connect() {
  const mode = window.BV_HOST ? 'mcp' : TOKEN ? 'sidecar' : 'sse';
  showConn(L('连接中…', 'Connecting…'));
  $('run').firstChild.replaceChildren(L('加载中', 'Loading'), h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
  setTimeout(() => { if (!gotState) showConn(L('未收到数据', 'No data'), lastError || `${mode}: timeout`); }, 10000);

  if (mode === 'mcp') {
    window.BV_HOST.onLocale = (locale) => { if (!state && locale) { LANG = /^zh/i.test(locale) ? 'zh' : 'en'; setDocLang(); } };
    window.BV_HOST.onTick = (t) => { if (Number.isFinite(t)) skew = t - Date.now(); };
    return window.BV_HOST.start(received, (err) => failed(mode, err));
  }
  if (mode === 'sidecar') {
    const poll = async () => {
      try {
        const q = requestedFocus ? `?focus=${encodeURIComponent(requestedFocus)}` : '';
        const res = await fetch(`api/state${q}`, { headers: { 'X-Sidecar-Token': TOKEN }, cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        received(await res.json());
      } catch (err) { failed(mode, err); }
      setTimeout(poll, 2000);
    };
    return poll();
  }
  const es = new EventSource('api/events');
  es.onmessage = (e) => received(JSON.parse(e.data));
  es.onerror = () => { failed(mode, 'event stream error'); showConn(L('已断开', 'Disconnected'), lastError); };
}
connect();
