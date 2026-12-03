// Better View v0.9.1 UI — Aurora Glass 2.0, zero-flash hydration, keyed in-place DOM morphing,
// 1-click cross-session alert triage, progressive subagent rollup, Esc keyboard nav & bilingual state.
const $ = (id) => document.getElementById(id);
const setText = (el, v) => { const s = v == null ? '' : String(v); if (el.textContent !== s) el.textContent = s; };
const setCls = (el, c) => { if (el.className !== c) el.className = c; };
const cls = (...a) => a.filter(Boolean).join(' ');
function h(sel, a, ...kids) {
  const [tag, ...c] = sel.split('.'), el = document.createElement(tag);
  if (c.length) el.className = c.join(' ');
  if (a && typeof a === 'object' && !(a instanceof Node) && !Array.isArray(a)) {
    for (const [k, v] of Object.entries(a)) if (v != null && v !== false) k === 'class' ? (el.className = cls(el.className, v)) : k.startsWith('on') ? (el[k] = v) : el.setAttribute(k, v);
  } else if (a != null && a !== false && a !== '') kids.unshift(a);
  for (const kid of kids.flat()) if (kid != null && kid !== false && kid !== '') el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}
const card = (key, title, aside, ...body) => h('section.card', { 'data-key': key }, h('div.card-h', h('h2', title), aside), ...body);

// ---------- keyed in-place DOM morphing & delegated tooltip ----------
const tip = $('tip'), tipMap = new WeakMap();
let tipOwner = null;
const hideTip = () => { tipOwner = null; tip.style.display = 'none'; };
const setTip = (el, val) => (val ? (tipMap.set(el, val), el.dataset.tip = '1') : (tipMap.delete(el), delete el.dataset.tip, tipOwner === el && hideTip()), el);
const renderTip = (el) => { const val = tipMap.get(el); if (!val) return hideTip(); const c = typeof val === 'function' ? val() : val; tip.classList.toggle('rich', c instanceof Node); c instanceof Node ? tip.replaceChildren(c) : (tip.textContent = c); };
function showTip(el, x, y, below = 14) {
  if (!tipMap.has(el)) return hideTip();
  if (tipOwner !== el || tip.style.display === 'none') renderTip(el);
  tipOwner = el; tip.style.display = 'block';
  tip.style.left = `${Math.max(8, Math.min(x + 12, innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${y + below + tip.offsetHeight > innerHeight - 8 ? Math.max(8, y - tip.offsetHeight - 10) : y + below}px`;
}
document.addEventListener('pointermove', (e) => { const el = e.target?.closest?.('[data-tip]'); el && tipMap.has(el) ? showTip(el, e.clientX, e.clientY) : tipOwner && hideTip(); });
document.addEventListener('focusin', (e) => { const el = e.target?.closest?.('[data-tip]'); if (el && tipMap.has(el) && el.matches(':focus-visible, :has(:focus-visible)')) { const r = el.getBoundingClientRect(); showTip(el, r.left, r.bottom, 6); } });
document.addEventListener('pointerleave', hideTip);
document.addEventListener('focusout', hideTip);
document.addEventListener('scroll', hideTip, true);

function morphChildren(parent, nextList) {
  const keyed = new Map(), unkeyed = [], used = new Set();
  for (const ch of [...parent.childNodes]) { const k = ch.nodeType === 1 ? ch.dataset?.key : null; k ? keyed.set(k, ch) : unkeyed.push(ch); }
  let ui = 0, ref = parent.firstChild;
  for (const next of nextList) {
    const k = next.nodeType === 1 ? next.dataset?.key : null;
    let cur = k ? keyed.get(k) || null : null;
    while (!k && !cur && ui < unkeyed.length) { const c = unkeyed[ui++]; if (c.nodeType === next.nodeType && (c.nodeType !== 1 || c.tagName === next.tagName)) cur = c; }
    if (cur) {
      used.add(cur);
      if (cur.nodeType === 3) { if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue; }
      else if (cur.nodeType === 1) {
        const keepRise = cur.classList.contains('rise') && cur.getAnimations?.().some((a) => a.playState === 'running');
        for (let i = cur.attributes.length - 1; i >= 0; i--) { const n = cur.attributes[i].name; if (!next.hasAttribute(n) && !(keepRise && n === 'style')) cur.removeAttribute(n); }
        for (const a of next.attributes) { const v = keepRise && a.name === 'class' ? cls(a.value, 'rise') : a.value; if (cur.getAttribute(a.name) !== v) cur.setAttribute(a.name, v); }
        cur.onclick = next.onclick || null; cur.onkeydown = next.onkeydown || null;
        tipMap.has(next) ? tipMap.set(cur, tipMap.get(next)) : (tipMap.delete(cur), tipOwner === cur && hideTip());
        morphChildren(cur, [...next.childNodes]);
      }
      cur !== ref ? parent.insertBefore(cur, ref) : (ref = ref.nextSibling);
    } else parent.insertBefore(next, ref);
  }
  for (const ch of [...parent.childNodes]) if (!used.has(ch) && !nextList.includes(ch)) ch.remove();
}

// ---------- language, formatters & unified tables ----------
let LANG = /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
const L = (zh, en) => (LANG === 'en' ? en : zh);
const T = (pair) => (Array.isArray(pair) ? L(pair[0], pair[1]) : pair);
const setDocLang = () => { document.documentElement.lang = LANG === 'en' ? 'en' : 'zh'; };
setDocLang();
const fmtDur = (ms) => {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), hr = Math.floor(m / 60);
  return s < 60 ? `${s}s` : m < 60 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : hr < 48 ? `${hr}h ${String(m % 60).padStart(2, '0')}m` : `${Math.floor(hr / 24)}d`;
};
const fmtTok = (n) => (n == null ? '?' : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const pct = (f) => `${Math.round(f * 100)}%`, clock = (t) => (Number.isFinite(t) ? new Date(t).toTimeString().slice(0, 5) : ''), sinceSpan = (t) => h('span.num', { 'data-since': t }, fmtDur(now() - t));
const TOOL_ALIAS = { view_file: 'read_file', write_to_file: 'write_file', replace_file_content: 'edit_file', multi_replace_file_content: 'edit_file' };
const TOOLS = {
  run_command: ['命令', 'Command', '运行命令', 'Running a command'], read_file: ['读取', 'Read', '读取文件', 'Reading a file'],
  edit_file: ['编辑', 'Edit', '编辑文件', 'Editing a file'], write_file: ['写入', 'Write', '写入文件', 'Writing a file'],
  search_web: ['搜索', 'Search', '搜索网页', 'Searching the web'], manage_task: ['任务', 'Task', '管理后台任务', 'Managing a background task'],
  ask_question: ['提问', 'Question', '向你提问', 'Asking you'], manage_subagents: ['团队', 'Team', '管理团队', 'Managing the team'],
  invoke_subagent: ['派出', 'Dispatch', '派出子 agent', 'Dispatching a subagent'], send_message: ['发消息', 'Message', '发送消息', 'Sending a message'],
  schedule: ['计划', 'Schedule'], webview_browser: ['浏览器', 'Browser', '操作内置浏览器', 'Using the browser'],
  swarm: ['蜂群', 'Swarm', '协调蜂群', 'Coordinating swarm'], swarm_wait: ['待命', 'Standby', '等待消息唤醒', 'Waiting for message'],
  post_message: ['发帖', 'Post', '发送协作消息', 'Posting update'], read_board: ['看板', 'Board', '读取协作看板', 'Reading board'],
  run_workflow: ['工作流', 'Workflow', '执行工作流', 'Running workflow'], call_mcp_tool: ['MCP', 'MCP', '调用 MCP 工具', 'Calling MCP tool'],
  list_dir: ['目录', 'List'], grep_search: ['检索', 'Search', '检索代码', 'Searching codebase'],
  find_by_name: ['查找', 'Find'], enter_plan_mode: ['规划', 'Plan'], exit_plan_mode: ['结束规划', 'Exit Plan'],
};
const toolName = (t) => { const v = TOOLS[TOOL_ALIAS[t] || t]; return v ? L(v[0], v[1]) : t || L('工具', 'Tool'); };
const toolVerb = (t) => { const v = TOOLS[TOOL_ALIAS[t] || t]; return v?.[2] ? L(v[2], v[3]) : L(`调用${toolName(t)}`, `Calling ${toolName(t)}`); };
const PHASE = { THINKING: [['思考中', 'Thinking'], '✦'], TOOL_RUNNING: [['执行中', 'Running'], '✦'], WAITING_USER: [['需要决策', 'Needs you'], '?'], BG_TASK: [['后台任务', 'Background'], '⟳'], IDLE: [['空闲', 'Idle'], '✓'] };
const LEVEL = {
  WAITING: [['需要操作', 'Needs you'], ['等你', 'needs you'], '?', 'wait', 's-run', 3],
  QUOTA: [['额度已耗尽', 'Quota exhausted'], ['用尽', '0%'], '!', 'stall', 's-err', 4],
  HALTED: [['任务中断', 'Stopped'], ['中断', 'stopped'], '■', 'stall', 's-err', 4],
  DEAD: [['服务已退出', 'Service exited'], ['退出', 'exited'], '✕', 'stall', 's-err', 5],
  STOPPED: [['已停止', 'Stopped'], ['已停止', 'stopped'], '■', '', 's-idle', 1],
};
const STATUS = {
  DONE: ['✓', 's-ok', ['完成', 'Done']], ERROR: ['✕', 's-err', ['出错', 'Error']], RUNNING: ['◐', 's-run', ['运行中', 'Running']],
  BACKGROUND: ['⟳', 's-run', ['后台运行', 'In background']], CANCELED: ['⊘', 's-idle', ['已取消', 'Canceled']],
  KILLED: ['⊘', 's-idle', ['已归档', 'Archived']], ORPHANED: ['⊘', 's-err', ['服务重启后中断', 'Cut off by restart']], UNFINISHED: ['⊘', 's-err', ['未完成（已停止）', 'Unfinished']],
};
const FAMILY = { lead: ['协调', 'Lead'], explore: ['调研', 'Explore'], build: ['实现', 'Build'], review: ['审查', 'Review'] };
const CK_STATE = { done: ['已完成', 'Done'], doing: ['进行中', 'In progress'], next: ['下一项', 'Next'], todo: ['未开始', 'Not started'], dropped: ['已放弃', 'Dropped'] };
const ALERT = new Set(['QUOTA', 'HALTED', 'DEAD']), OTHER_ALERT = new Set(['WAITING', 'QUOTA', 'HALTED', 'DEAD']);
const levelOf = (r) => (r?.verdict && LEVEL[r.verdict.level] ? r.verdict.level : null), levelLabel = (lv) => T(LEVEL[lv][0]), levelRank = (lv) => LEVEL[lv]?.[5] || 0;
const isNoiseStep = (s) => s.kind === 'tool' && (/^(update_focus|update_steps|mcp_better-view_view_open)$/.test(s.tool) || (s.tool === 'call_mcp_tool' && /^better-view_view:open\b/.test(s.brief || '')));
const agentLabel = (m) => (m.team.depth === 0 ? L('你的会话', 'Your conversation') : m.team.name);

// ---------- state, motion, cosmos aura & keyboard nav ----------
let state = null, skew = 0, byId = new Map(), selected = null, pinnedId = null, lastFocus = null, detailId = null;
let lastScreen = null, booted = false, gotState = false, lastError = '', held = null, fresh = true, pendingBurst = false;
let toastTimer = null, pulseSig = '', lastCosmosMood = '', cosmosTimer = null, loadTimer = null, lastChipsSig = '', ctxDom = null;
const runCache = new Map(), open = new Set(), last = new Map(), screenInitial = new Set();
const now = () => Date.now() + skew;
const changed = (k, v) => { const had = last.has(k), p = last.get(k); last.set(k, v); return had && p !== v; };
const rose = (k, v) => { const p = last.get(k); last.set(k, v); return p != null && v > p; };
const toggle = (k) => () => { open.has(k) ? open.delete(k) : open.add(k); render(); };
const showToast = (msg) => { setText($('toast'), msg); $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2500); };

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)'), calm = () => REDUCED.matches;
const fxLayer = document.body.appendChild(h('div.fx', { 'aria-hidden': 'true' }));
function burst(el, n = 14) {
  if (calm() || !el?.isConnected || !fxLayer.animate) return;
  const r = el.getBoundingClientRect(); if (!r.width) return;
  const css = getComputedStyle(document.documentElement), colors = ['--l0', '--l1', '--l2', '--l3'].map((v) => css.getPropertyValue(v).trim());
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let i = 0; i < n; i++) {
    const p = fxLayer.appendChild(h('i', { style: `left:${cx - 2.5}px;top:${cy - 2.5}px;background:${colors[i % 4]};${i % 3 ? '' : 'border-radius:50%'}` }));
    const a = (i / n) * 6.28 + Math.random() * 0.6, d = 18 + Math.random() * 26, dx = Math.cos(a) * d * 1.2, dy = Math.sin(a) * d - 8, sp = (Math.random() * 2 - 1) * 240;
    p.animate([{ transform: 'scale(.6)', opacity: 1 }, { transform: `translate(${dx}px,${dy}px) rotate(${sp / 2}deg)`, opacity: 1, offset: 0.55 }, { transform: `translate(${dx * 1.1}px,${dy + 14}px) rotate(${sp}deg) scale(.5)`, opacity: 0 }], { duration: 850 + Math.random() * 260, easing: 'cubic-bezier(.15,.7,.35,1)' }).finished.finally(() => p.remove());
  }
}
const setCosmos = (mode, ms = 0) => {
  clearTimeout(cosmosTimer); cosmosTimer = null; document.documentElement.dataset.cosmos = mode;
  if (ms > 0) cosmosTimer = setTimeout(() => { cosmosTimer = null; if (document.documentElement.dataset.cosmos === mode) document.documentElement.dataset.cosmos = 'off'; }, ms);
};
function syncCosmos(mood = 'idle') {
  document.documentElement.dataset.mood = mood;
  if (document.hidden || calm()) { lastCosmosMood = mood; return setCosmos('off'); }
  const prev = lastCosmosMood; lastCosmosMood = mood;
  if (mood === prev) return;
  const next = mood === 'run' || mood === 'wait' ? 'run' : mood === 'done' && /^(run|wait|slow)$/.test(prev) ? 'done' : 'off';
  setCosmos(next, next === 'run' ? 7000 : next === 'done' ? 4400 : 0);
}
const syncVisibility = () => { if (document.hidden) { document.documentElement.dataset.hidden = '1'; setCosmos('off'); } else delete document.documentElement.dataset.hidden; };
document.addEventListener('visibilitychange', syncVisibility);
REDUCED.addEventListener?.('change', () => { if (calm()) setCosmos('off'); });
syncVisibility();
function go(update, dir = 'fade') {
  if (calm() || !document.startViewTransition || document.hidden) return update();
  const root = document.documentElement; root.dataset.nav = dir;
  const clear = () => { if (root.dataset.nav === dir) delete root.dataset.nav; };
  let ran = false; const run = () => { if (!ran) { ran = true; update(); } };
  try { const vt = document.startViewTransition(run); vt.finished.then(clear, clear); setTimeout(() => { if (!ran) { vt.skipTransition(); run(); } }, 250); } catch { clear(); run(); }
}
const selecting = () => { const s = document.getSelection?.(); return !!s && !s.isCollapsed && s.rangeCount > 0 && document.body.contains(s.anchorNode) && !tip.contains(s.anchorNode); };
const onAct = (fn) => (e) => { if (selecting() || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return; e.preventDefault(); fn(e); };
const openAgent = (id) => go(() => { detailId = id; render(); scrollTo(0, 0); }, 'fwd');
const pinSession = (id) => go(() => { open.delete('others-menu'); open.delete('sess-menu'); pinnedId = id || null; selected = pinnedId; detailId = null; window.BV_HOST?.setFocus(pinnedId); render(); scrollTo(0, 0); }, id ? 'fwd' : 'back');
$('pin-back').onclick = () => pinSession(null);
$('sw-btn').onclick = toggle('sess-menu');
$('conv-title').onclick = () => { if ((state?.teams?.length || 0) > 1) toggle('sess-menu')(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) { if (open.delete('sess-menu') || open.delete('others-menu')) { e.preventDefault(); render(); } else if (detailId) { e.preventDefault(); go(() => { detailId = null; render(); }, 'back'); } else if (pinnedId) { e.preventDefault(); pinSession(null); } } });
const langBtn = $('lang');
langBtn.onclick = async (e) => { const want = e.altKey ? 'auto' : LANG === 'zh' ? 'en' : 'zh'; if (want !== 'auto') go(() => { LANG = want; setDocLang(); render(); }); try { await window.BV_HOST?.callTool('set_language', { lang: want }); } catch (err) { lastError = `lang: ${err.message}`; } };

// ---------- 1. Dual-Ring Quota Cards (template + quotaCardCache) ----------
const WIN_LBL = { '5h': ['5 小时', '5h'], daily: ['每日', 'Daily'], weekly: ['每周', 'Weekly'] }, quotaSev = (rem) => (rem <= 0.1 ? 'crit' : rem <= 0.3 ? 'warn' : '');
function fmtReset(rt, compact) {
  const ms = (typeof rt === 'number' ? rt : Date.parse(rt || '')) - now(); if (!Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 60_000) return `${Math.ceil(ms / 1000)}s`;
  const m = Math.floor(ms / 60_000), hr = Math.floor(m / 60), d = Math.floor(hr / 24), sp = compact ? '' : ' ';
  return d ? `${d}d${hr % 24 ? `${sp}${hr % 24}h` : ''}` : hr ? `${hr}h${m % 60 ? `${sp}${String(m % 60).padStart(2, '0')}m` : ''}` : `${m}m`;
}
function quotaTip(f, name) {
  const box = h('div.qt', h('b.qt-h', name)), list = [f.weekly && { ...f.weekly, window: 'weekly' }, f.fiveHour && { ...f.fiveHour, window: f.fiveHour.window || '5h' }].filter(Boolean);
  for (const b of list.length ? list : (f.buckets || [])) {
    const r = Math.max(0, 1 - (b.usedFraction ?? 0)), wl = WIN_LBL[b.window] ? T(WIN_LBL[b.window]) : b.window, wn = b.window ? L(`${wl}额度`, `${wl} limit`) : b.short || b.label;
    box.append(h('span', wn === name ? L('额度', 'Limit') : wn), h('span.qt-v', { class: quotaSev(r) }, r <= 0.004 ? L('已用尽', 'Used up') : L(`剩 ${pct(r)}`, `${pct(r)} left`)));
    const t = fmtReset(b.resetTime); if (t) box.append(h('small', L(`${t}后重置`, `Resets in ${t}`)));
  }
  const models = (f.buckets || []).flatMap((b) => b.models || []);
  if (models.length > 1) box.append(h('small.qt-m', L(`共用：${models.join('、')}`, `Shared by ${models.join(', ')}`)));
  return box;
}
const qTpl = document.createElement('template');
qTpl.innerHTML = `<div class="qcard" tabindex="0"><svg class="dual-ring" viewBox="0 0 48 48" role="img"><defs>
  <linearGradient x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%"/><stop offset="100%"/></linearGradient>
  <linearGradient x1="0%" y1="100%" x2="100%" y2="0%"><stop offset="0%"/><stop offset="100%"/></linearGradient></defs>
  <circle class="trk-out" cx="24" cy="24" r="19" fill="none" stroke="var(--track)" stroke-width="3.7"/>
  <circle class="trk-in" cx="24" cy="24" r="12.6" fill="none" stroke="var(--track-in)" stroke-width="3.7"/>
  <circle class="arc-out" cx="24" cy="24" r="19" fill="none" stroke-width="3.7" stroke-linecap="round" pathLength="100" stroke-dasharray="100 200" transform="rotate(-90 24 24)"/>
  <circle class="arc-in" cx="24" cy="24" r="12.6" fill="none" stroke-width="3.7" stroke-linecap="round" pathLength="100" stroke-dasharray="100 200" transform="rotate(-90 24 24)"/>
</svg><div class="qmeta"><div class="qname"></div><div class="qrows"><div class="qrow"><i class="qdot"></i><span class="qlbl"></span><span class="qrst num"></span><b class="num"></b></div><div class="qrow"><i class="qdot"></i><span class="qlbl"></span><span class="qrst num"></span><b class="num"></b></div></div></div></div>`;
const quotaCardCache = new Map();
function renderUsage() {
  const q = state.quota || {}, box = $('usage'), raw = q.families || (q.buckets || []).map((b) => ({ ...b, name: b.short || b.label, buckets: [b] }));
  const fams = raw.some((f) => f.name) ? raw.filter((f) => f.name) : raw;
  if (!fams.length) {
    quotaCardCache.clear(); setCls(box, 'qgrid single');
    const msg = state.ls?.ok ? (q.error ? L('用量暂不可用', 'Usage unavailable') : L('读取额度中…', 'Loading quota…')) : L('离线模式（仅本地文件）', 'Offline mode (local files only)');
    return morphChildren(box, [h('div.qempty', { 'data-key': 'qe' }, msg)]);
  }
  setCls(box, cls('qgrid', fams.length === 1 && 'single'));
  const desired = [], active = new Set();
  for (const f of fams) {
    const key = f.name || L('额度', 'Quota'); active.add(key);
    let rec = quotaCardCache.get(key);
    if (!rec) {
      const p = /claude|gpt/i.test(key) ? 'cla' : 'gem', uid = `qr-${p}-${key.replace(/[^a-z0-9]/gi, '')}`, el = qTpl.content.firstElementChild.cloneNode(true);
      el.dataset.pool = key;
      const arcs = [el.querySelector('.arc-out'), el.querySelector('.arc-in')], trks = [el.querySelector('.trk-out'), el.querySelector('.trk-in')], rows = [...el.querySelectorAll('.qrow')];
      [...el.querySelectorAll('linearGradient')].forEach((g, i) => { g.id = `${uid}-${i ? 'i' : 'o'}`; g.children[0].setAttribute('stop-color', `var(--${p}-${i ? 'in' : 'out'}-0)`); g.children[1].setAttribute('stop-color', `var(--${p}-${i ? 'in' : 'out'}-1)`); });
      arcs.forEach((a) => a.setAttribute('stroke-dashoffset', calm() ? '0' : '100'));
      rec = { el, svg: el.querySelector('svg'), nameEl: el.querySelector('.qname'), arcs, trks, rows, uid, p, mounted: false };
      setTip(el, () => quotaTip(rec.data, rec.fullName)); quotaCardCache.set(key, rec);
    }
    rec.data = f; rec.fullName = key; setText(rec.nameEl, key.replace(/\s*·\s*GPT$/, ''));
    const wk = f.weekly ?? (f.fiveHour ? null : { usedFraction: f.usedFraction, window: f.window, resetTime: f.resetTime }), fh = f.fiveHour ?? null;
    const sevs = [], aria = [key];
    [[wk, 'o', 'out', L('周', 'Wk')], [fh, 'i', 'in', fh?.window === 'daily' ? L('日', '1d') : '5h']].forEach(([b, gKey, cKey, lbl], i) => {
      const arc = rec.arcs[i], trk = rec.trks[i], row = rec.rows[i], rem = b ? Math.max(0, 1 - (b.usedFraction ?? 0)) : null;
      row.style.display = rem != null ? '' : 'none';
      if (rem == null) { arc.style.opacity = '0'; trk.style.opacity = '0'; trk.classList.remove('zero'); return; }
      trk.style.opacity = '1'; trk.classList.toggle('zero', rem <= 0.003);
      const sev = quotaSev(rem), col = sev === 'crit' ? 'var(--critical)' : sev === 'warn' ? 'var(--warning)' : null, rt = Date.parse(b.resetTime || ''), rst = fmtReset(rt, true);
      sevs.push(sev); aria.push(`${lbl} ${rem <= 0.004 ? L('用尽', '0%') : pct(rem)}`);
      arc.setAttribute('stroke', col || `url(#${rec.uid}-${gKey})`); row.children[0].style.background = col || `var(--${rec.p}-${cKey}-0)`;
      setText(row.children[1], lbl); setText(row.children[2], rst); rst ? (row.children[2].dataset.reset = String(rt)) : delete row.children[2].dataset.reset;
      setCls(row.children[3], cls('num', sev)); setText(row.children[3], rem <= 0.004 ? L('用尽', '0%') : pct(rem));
      const set = () => { arc.setAttribute('stroke-dashoffset', (100 - rem * 100).toFixed(2)); arc.style.opacity = rem > 0.003 ? '1' : '0'; };
      !rec.mounted && !calm() ? requestAnimationFrame(() => requestAnimationFrame(set)) : set();
    });
    setCls(rec.el, cls('qcard', sevs.includes('crit') ? 'crit' : sevs.includes('warn') ? 'warn' : ''));
    const aStr = aria.join(' '); rec.mounted = true; rec.svg.setAttribute('aria-label', aStr); rec.el.setAttribute('aria-label', aStr); desired.push(rec.el);
  }
  for (const k of [...quotaCardCache.keys()]) if (!active.has(k)) quotaCardCache.delete(k);
  if (box.children.length !== desired.length || !desired.every((el, i) => box.children[i] === el)) box.replaceChildren(...desired);
}

// ---------- 2. Selection, Header & Context Health (ensureCtxDom) ----------
const recent = (t) => now() - (t.lastActivityAt || 0) < 3600_000;
const teamLabel = (t) => (t?.project && t?.title && t.project !== t.title ? `${t.project} / ${t.title}` : t?.title || t?.project || '');
const shortModel = (m, dropGem = false) => String(m || '').replace(/^Claude\s+/i, '').replace(dropGem ? /^Gemini\s+4\s+/i : /^$/, '');
function pickTeam() {
  const teams = state.teams || []; if (!teams.length) return { team: null, activeTeam: null };
  const f = state.focus, activeTeam = f && teams.find((t) => t.memberIds.includes(f.id));
  if (activeTeam && `${f.id}:${f.at}` !== lastFocus) {
    const switchedTab = lastFocus != null; lastFocus = `${f.id}:${f.at}`;
    if (switchedTab && pinnedId) { pinnedId = null; window.BV_HOST?.setFocus(null); }
    if (!pinnedId) { selected = activeTeam.rootId; detailId = f.id !== activeTeam.rootId ? f.id : null; }
  }
  if (pinnedId && !teams.some((x) => x.rootId === pinnedId)) { pinnedId = null; window.BV_HOST?.setFocus(null); }
  selected = pinnedId || (selected && teams.some((x) => x.rootId === selected) ? selected : (activeTeam || teams[0]).rootId);
  return { team: teams.find((x) => x.rootId === selected) || teams[0], activeTeam };
}
function agentState(r) {
  if (r.killed) return { icon: '⊘', cls: 's-idle', label: L('已归档', 'Archived'), short: L('归档', 'archived'), pill: '' };
  const lv = levelOf(r);
  if (lv) return { icon: LEVEL[lv][2], cls: LEVEL[lv][4], label: levelLabel(lv), short: T(LEVEL[lv][1]), pill: LEVEL[lv][3] };
  if (r.verdict?.waitingOn && r.turnOpen) return { icon: '◐', cls: 's-run', label: L(`等待 ${r.verdict.waitingOn} 个子 agent`, `Waiting ×${r.verdict.waitingOn}`), short: L(`等 ${r.verdict.waitingOn} 个`, `wait ×${r.verdict.waitingOn}`), pill: 'run', spin: true };
  if (r.phase !== 'IDLE') return { icon: '◐', cls: 's-run', label: PHASE[r.phase] ? T(PHASE[r.phase][0]) : L('运行中', 'Running'), short: L('运行中', 'running'), pill: 'run', spin: true };
  if (r.parked) return { icon: '○', cls: 's-idle', label: L('待命', 'Standby'), short: L('待命', 'standby'), pill: '' };
  return !r.turnOpen ? { icon: '✓', cls: 's-ok', label: L('已完成', 'Done'), short: L('完成', 'done'), pill: 'done' } : { icon: '○', cls: 's-idle', label: L('空闲', 'Idle'), short: L('空闲', 'idle'), pill: '' };
}
function renderConvHeader(team, root, members) {
  const worst = members.filter((m) => !m.killed && levelOf(m)).sort((a, b) => levelRank(levelOf(b)) - levelRank(levelOf(a)))[0];
  const st = worst ? { label: levelLabel(levelOf(worst)), pill: LEVEL[levelOf(worst)][3] }
    : team.active ? { label: L('运行中', 'Running'), pill: 'run' }
    : root?.turnOpen ? { label: L('空闲', 'Idle'), pill: '' } : { label: L('已完成', 'Done'), pill: 'done' };
  const lbl = teamLabel(team), pill = $('head-pill'), start = Number.isFinite(root?.turnStartedAt) ? root.turnStartedAt : root?.firstAt;
  setText($('conv-title'), lbl); $('conv-title').title = lbl;
  setCls(pill, cls('pill', st.pill)); setText(pill.querySelector('.pill-tx'), st.label); syncCosmos(st.pill || 'idle');
  const sig = `${LANG}|${team.rootId}|${team.isTeam}|${members.length}|${!!team.active}|${start}|${root?.model}|${root?.compactions}`;
  if (sig === lastChipsSig) return;
  lastChipsSig = sig;
  $('meta-chips').replaceChildren(...[
    root?.model && setTip(h('span.chip-sm', shortModel(root.model, true)), root.model),
    team.isTeam ? h('span.chip-sm.num', `${members.length} agents`, team.active && start ? [' · ', sinceSpan(start)] : null) : team.active && start && h('span.chip-sm.num', L('已运行 ', ''), sinceSpan(start)),
    root?.compactions > 0 && setTip(h('span.chip-sm', { class: root.compactions >= 3 ? 'comp-crit' : 'comp-warn' }, L(`↻ 已压缩 ${root.compactions} 次`, `↻ Compacted ×${root.compactions}`)),
      L(`本会话已触发 ${root.compactions} 次上下文压缩；压缩次数越多，早期细节越易衰减，建议适时新建交接会话`, `${root.compactions} compaction(s) in this session; repeated compactions increase context rot — consider a fresh handoff`)),
  ].filter(Boolean));
}
const SOURCES = [[/^system prompt$/i, 'seg-sys', ['系统', 'System']], [/^tools$/i, 'seg-tools', ['工具', 'Tools']], [/^chat messages$/i, 'seg-msgs', ['对话', 'Messages']]];
function contextSources(bd) {
  const total = bd.total || bd.groups.reduce((s, g) => s + g.tokens, 0); if (!total) return [];
  const out = SOURCES.map(([match, c, label]) => ({ match, cls: c, label, tokens: 0, top: [] })), other = { cls: 'seg-other', label: ['其他', 'Other'], tokens: 0, top: [], parts: [] };
  for (const g of bd.groups) { const s = out.find((x) => x.match.test(g.name)); s && g.tokens / total >= 0.05 ? (s.tokens += g.tokens, s.top = g.top || []) : (other.tokens += g.tokens, other.parts.push(g)); }
  return [...out.filter((s) => s.tokens > 0), ...(other.tokens > 0 ? [other] : [])].map((s) => ({ ...s, share: s.tokens / total }));
}
function ensureCtxDom() {
  if (ctxDom) return ctxDom;
  const lbl = h('span.ctx-lbl'), total = h('b.num'), fill = h('i'), legend = h('div.legend'), cacheEl = h('span.num');
  const meter = h('div.meter', { role: 'meter', 'aria-valuemin': 0 }, fill), foot = h('div.ctx-foot', cacheEl);
  $('ctx').replaceChildren(h('div.row', lbl, total), meter, legend, foot);
  return (ctxDom = { lbl, total, meter, fill, legend, foot, cacheEl, segSig: '' });
}
function renderContext(r) {
  const box = $('ctx'), c = r?.context;
  box.setAttribute('aria-label', L('上下文', 'Context'));
  if (!c || c.used == null) { box.hidden = true; return; }
  box.hidden = false;
  const dom = ensureCtxDom(), capHint = c.maxSource === 'compaction' ? L('压缩上限', 'compact cap') : '';
  dom.lbl.replaceChildren(L('上下文', 'Context'), capHint && h('small', capHint), r.team?.depth ? ` · ${r.team.name}` : '');
  dom.meter.hidden = !c.max;
  if (!c.max) { setCls(dom.total, 'num'); setText(dom.total, L(`约 ${fmtTok(c.used)}`, `~${fmtTok(c.used)}`)); dom.legend.replaceChildren(); }
  else {
    const f = Math.min(1, c.used / c.max), sev = f >= 0.9 ? 'crit' : f >= 0.7 ? 'warn' : '', parts = c.breakdown ? contextSources(c.breakdown) : [];
    setCls(dom.total, cls('num', sev)); setText(dom.total, `${fmtTok(c.used)} / ${fmtTok(c.max)} · ${pct(f)}`);
    setCls(dom.meter, cls('meter', parts.length ? 'seg' : sev));
    dom.meter.setAttribute('aria-valuemax', c.max); dom.meter.setAttribute('aria-valuenow', c.used);
    dom.fill.style.width = `${Math.max(f * 100, parts.length && f > 0 ? 2 : 0).toFixed(2)}%`;
    const segSig = `${LANG}|${parts.map((p) => `${p.cls}:${p.tokens}`).join(',')}`;
    if (segSig !== dom.segSig) {
      dom.segSig = segSig;
      dom.fill.replaceChildren(...parts.map((p) => setTip(h(`span.${p.cls}`, { style: `flex:${p.tokens} 1 0` }), [`${T(p.label)} · ${fmtTok(p.tokens)} · ${pct(p.share)}`, ...(p.parts || p.top).slice(0, 3).map((k) => `  ${k.name}: ${fmtTok(k.tokens)}`)].join('\n'))));
      dom.legend.replaceChildren(...parts.map((p) => h('span', { 'data-k': p.cls }, h(`i.${p.cls}`, { 'aria-hidden': 'true' }), T(p.label), h('span.num', fmtTok(p.tokens)))));
    }
    const src = c.source === 'db' ? L('Antigravity 记录', 'Antigravity DB') : L('估算', 'estimate');
    setTip(dom.meter, [L(`已用 ${c.used.toLocaleString()} / ${c.max.toLocaleString()}（${pct(f)}）`, `${c.used.toLocaleString()} / ${c.max.toLocaleString()} (${pct(f)})`), c.maxSource === 'compaction' && L('上限取自实际自动压缩阈值（非标称 1M 窗口）', 'Limit reflects the active auto-compaction ceiling'), r.cacheHitPct != null && L(`会话缓存命中率：${r.cacheHitPct}%`, `Session cache hit: ${r.cacheHitPct}%`), L(`来源：${src}`, `Source: ${src}`)].filter(Boolean).join('\n'));
    const gKey = `ctxg:${r.id}`, grown = rose(`ctxu:${r.id}`, c.used) && c.used - (last.get(gKey)?.used ?? 0) >= c.max * 0.005;
    if (grown && performance.now() - (last.get(gKey)?.at ?? -Infinity) >= 10_000 && !calm()) { last.set(gKey, { used: c.used, at: performance.now() }); dom.meter.classList.remove('glint'); void dom.meter.offsetWidth; dom.meter.classList.add('glint'); }
    else if (!last.has(gKey)) last.set(gKey, { used: c.used, at: -Infinity });
  }
  dom.foot.hidden = r.cacheHitPct == null;
  if (r.cacheHitPct != null) dom.cacheEl.replaceChildren(L('缓存命中 ', 'Cache '), h('span.cache-val', `${r.cacheHitPct}%`));
}

// ---------- 3. Alerts, Now, Checklist, Teamwork & Activity Cards ----------
function alertCard(r, who) {
  const lvKey = levelOf(r), lv = LEVEL[lvKey], v = r.verdict; if (!lv) return null;
  const goTo = who ? onAct((e) => { if (!e.target.closest('button')) openAgent(r.id); }) : null;
  return h('section.alert.alert-in', { class: cls(lv[3], goTo && 'go'), 'data-key': `al:${r.id}`, role: ALERT.has(lvKey) ? 'alert' : 'status', tabindex: goTo ? 0 : null, onclick: goTo, onkeydown: goTo },
    h('div.alert-head', h('span.alert-icon', { 'aria-hidden': 'true' }, lv[2]), h('span.alert-title', v.title || levelLabel(lvKey)), v.since && h('span.num.alert-since', { 'data-since': v.since }, fmtDur(now() - v.since))),
    who && h('div.who', h('span', who), goTo && h('span.open-it', L('查看详情 →', 'Details →'))),
    v.evidence?.length && h('ul.evidence', v.evidence.map((e) => h('li', e))), v.hint && h('div.hint', L('建议：', 'Tip: '), v.hint));
}
function alertStack(alerts, isTeam) {
  if (!alerts.length) return null;
  const whoOf = (m) => (isTeam ? `${agentLabel(m)}${m.team.role && m.team.role !== m.team.name ? ` · ${m.team.role}` : ''}` : null);
  return h('div.alerts', { 'data-key': 'alerts' }, alerts.map((m, i) => {
    const key = `al-exp:${m.id}`, lvKey = levelOf(m), lv = LEVEL[lvKey];
    return i === 0 || open.has(key) ? alertCard(m, whoOf(m)) : h('button.al-mini', { class: lv[3], 'data-key': `alm:${m.id}`, type: 'button', onclick: isTeam ? () => openAgent(m.id) : toggle(key) },
      h('b', `${lv[2]} ${m.verdict.title || levelLabel(lvKey)}`), h('span.sp', isTeam ? `· ${agentLabel(m)}` : (m.verdict.evidence?.[0] || '')), h('span', '→'));
  }));
}
const renderTodoList = (owner) => owner?.checklist?.items?.length ? h('ul.todo', owner.checklist.items.slice(0, 20).map((i, idx) =>
  h('li', { class: `${i.state} d${i.depth}`, 'data-key': `ck:${idx}` }, h('span.ck', { role: 'img', 'aria-label': CK_STATE[i.state] ? T(CK_STATE[i.state]) : i.state }), h('span.tx', i.text)))) : null;

function nowCard(r) {
  const cur = r.current, p = PHASE[r.phase] || PHASE.IDLE, lv = levelOf(r);
  const halted = lv === 'HALTED' || lv === 'DEAD', stopped = lv === 'STOPPED', active = r.phase !== 'IDLE' && !halted && !stopped;
  const aside = (active || halted) && cur?.startedAt ? h('span.aside.num', { class: ALERT.has(lv) && 's-err' }, L('已持续 ', 'For '), sinceSpan(cur.startedAt)) : null;
  const head = [h('i.now-pulse', { class: halted ? 'halted' : active ? '' : 'idle' }), L('当前执行', 'Now')];
  if (!cur) return h('section.card.now-card', { 'data-key': 'now' }, h('div.card-h', h('h2', head), aside), h('div.muted', L('还没有步骤', 'No steps yet')));
  let what = r.phase === 'TOOL_RUNNING' ? toolVerb(cur.tool) + (cur.parallel > 1 ? L(` · 并行 ${cur.parallel} 个`, ` · ${cur.parallel} parallel`) : '')
    : r.phase === 'IDLE' ? (!cur.final ? L('空闲', 'Idle') : cur.kind === 'system' ? L('上下文已压缩，等待新指令', 'Context compacted; ready for next message') : L('已回复，等待新指令', 'Replied; ready for next message')) : T(p[0]);
  if (r.verdict?.waitingOn && r.turnOpen && !lv) what = L(`等待 ${r.verdict.waitingOn} 个子 agent 完成`, `Waiting for ${r.verdict.waitingOn} subagents`);
  if (halted) what = lv === 'DEAD' ? L('服务已退出，本轮中断', 'Service exited; turn cut off') : L('已停止，本轮未完成', 'Stopped; turn unfinished');
  if (stopped) what = r.verdict.title || levelLabel('STOPPED');
  const brief = halted && cur.kind === 'think' ? (r.lastError?.brief ?? '') : cur.brief, bg = (r.bgTasks || []).filter((b) => b.status === 'RUNNING');
  return h('section.card.now-card', { 'data-key': 'now' }, h('div.card-h', h('h2', head), aside),
    h('div.now', h('div.icon', { class: halted ? 'halted' : active ? '' : 'idle' }, halted || stopped ? LEVEL[lv][2] : active ? h('span', { class: r.phase === 'THINKING' ? 'spin' : 'beam' }, p[1]) : '✓'),
      h('div.body', h('div.what', { class: active && 'shimmer' }, what), brief && h('div.brief', { class: cur.tool === 'run_command' && 'mono' }, brief))),
    bg.length > 0 && h('div.bglist', { 'data-key': 'bg' }, h('div.muted.bg-h', L(`后台任务 ${bg.length}`, `Background tasks: ${bg.length}`)),
      h('ul.log', bg.map((b) => h('li.solo', { 'data-key': `bg:${b.short}` }, h('span.tm', b.short), h('span.ic.s-run', '⟳'), h('span.tx', b.brief), h('span.dur.num', { 'data-since': b.startedAt }, fmtDur(now() - b.startedAt)))))));
}

const FAMILY_ORDER = ['lead', 'explore', 'build', 'review'], levelVar = (d) => `var(--l${d <= 3 ? d : d % 2 ? 3 : 2})`;
const KIND = [[/explorer|survey/i, ['调研', 'survey']], [/reviewer/i, ['审查', 'review']], [/challenger/i, ['质疑', 'challenge']], [/auditor/i, ['审计', 'audit']], [/orchestrator/i, ['编排', 'orchestrate']], [/coordinator/i, ['协调', 'coordinate']], [/interviewer/i, ['访谈', 'interview']], [/sentinel/i, ['值守', 'watch']]];
const FILLER = /^(teamwork|independent|agent|tier|worker|writer|explorer|survey|reviewer|challenger|auditor|orchestrator|coordinator|interviewer|sentinel|project|task|the|m\d+|\d+)$/i;
const isBusy = (r) => !r.killed && r.phase !== 'IDLE' && !ALERT.has(levelOf(r)) && levelOf(r) !== 'STOPPED';
function shortJob(r) {
  if (r.team.depth === 0) return L('主会话', 'main');
  const rawRole = String(r.team.role || '').match(/^Swarm\s+Worker\s*\(([^)]+)\)$/i)?.[1]?.trim();
  if (rawRole) return rawRole;
  const src = String(r.team.role || r.agentName || r.team.name || '').replace(/_/g, ' '), kind = KIND.find(([re]) => re.test(src))?.[1];
  const words = src.split(/\s+/).filter((w) => w && !FILLER.test(w)).slice(-2).map((w) => (/^[A-Z0-9/+.&-]+$/.test(w) ? w : w.toLowerCase()));
  return [...words, kind && T(kind)].filter(Boolean).join(' ') || r.team.name;
}

function teamCard(team, members) {
  const done = members.filter((m) => m.killed || !m.turnOpen).length, running = members.filter((m) => !m.killed && m.phase !== 'IDLE').length;
  const owner = byId.get(team.checklistOwner), ck = owner?.checklist, pKey = `tbar:${team.rootId}`, exp = open.has(pKey);
  const memberSet = new Set(members.map((m) => m.id)), liveSet = new Set([team.rootId]);
  for (const m of members) {
    if (m.killed) continue;
    for (let cur = m; cur && memberSet.has(cur.id); cur = cur.team.parentId ? byId.get(cur.team.parentId) : null) {
      if (liveSet.has(cur.id)) break;
      liveSet.add(cur.id);
    }
  }
  const liveMembers = members.filter((m) => liveSet.has(m.id)), archived = members.filter((m) => !liveSet.has(m.id));
  const counts = new Map(), kids = new Map();
  for (const m of liveMembers) {
    if (m.model) counts.set(m.model, (counts.get(m.model) || 0) + 1);
    if (m.team.parentId && liveSet.has(m.team.parentId)) (kids.get(m.team.parentId) || kids.set(m.team.parentId, []).get(m.team.parentId)).push(m);
  }
  const [bestM, bestN] = [...counts].sort((a, b) => b[1] - a[1])[0] || [], teamModel = bestN >= 2 ? bestM : null;
  const depths = [...new Set(liveMembers.map((m) => m.team.depth))].sort((a, b) => a - b), odd = teamModel ? liveMembers.filter((m) => m.model && m.model !== teamModel).length : 0;

  const flowBox = (r, single = false) => {
    const st = agentState(r), c = r.checklist, active = !r.killed && r.phase !== 'IDLE';
    const staleNative = c?.source === 'native' && (r.killed || (!r.turnOpen && !r.parked)) && c.done < c.total;
    const frac = c?.total && !staleNative ? c.done / c.total : (r.killed || !r.turnOpen) ? 1 : null;
    const dur = active ? fmtDur(now() - (r.turnStartedAt || r.firstAt)) : fmtDur((r.lastActivityAt || 0) - (r.firstAt || 0));
    return setTip(h('button.fbox', { class: cls(single && 'single', st.cls === 's-err' && 'stall', isBusy(r) && 'live', r._fx?.pill === 'done' && 'justdone'), 'data-key': `fb:${r.id}`, type: 'button', style: `--lc:${levelVar(r.team.depth)}`, onclick: () => openAgent(r.id) },
      h('span.fb-job', shortJob(r)), r.model && r.model !== teamModel && h('span.fb-model', { class: teamModel && 'odd' }, shortModel(r.model)),
      h('span.fb-bar', h('span.track', { class: frac == null && active && 'busy' }, frac != null && h('i', { style: `width:${(frac * 100).toFixed(1)}%` })), h('span.num', frac != null ? `${Math.round(frac * 100)}%` : active ? '…' : '—')),
      h('span.fb-st', { class: st.cls }, st.spin ? h('i.ring') : st.icon, ' ', st.short)),
    [agentLabel(r) + (r.team.role && r.team.role !== r.team.name ? ` · ${r.team.role}` : ''), r.model, c?.total && L(`进度 ${c.done}/${c.total}`, `Progress ${c.done}/${c.total}`), `${st.label} · ${dur}`, r.brief?.slice(0, 220)].filter(Boolean).join('\n'));
  };
  const mkLink = (key, to = null, at = null) => {
    const list = to ? (Array.isArray(to) ? to : [to]) : [];
    return h('div.flink', { class: list.some(isBusy) && 'live', 'data-key': `lk:${key}`, 'aria-hidden': 'true', style: [at != null && `--at:${at}%`, list.length && `--lc:${levelVar(list[0].team.depth)}`].filter(Boolean).join(';') || null }, h('i'));
  };
  const mkFanRows = (key, list) => {
    const cols = Math.min(3, list.length), rows = Array.from({ length: Math.ceil(list.length / cols) }, (_, i) => list.slice(i * cols, (i + 1) * cols));
    return h('div.fan', { class: rows.length > 1 && 'multi', 'data-key': `fn:${key}`, style: `--cols:${cols}` }, rows.map((row, ri) =>
      h('div.frow', { 'data-key': `fr:${key}:${ri}`, style: `--busr:${(100 - ((row.length - 0.5) / cols) * 100).toFixed(2)}%` }, row.map((m, j) => h('div.fcell.drop', { 'data-key': `fc:${m.id}`, style: `--lc:${levelVar(m.team.depth)};--i:${j}` }, isBusy(m) && h('i.drip'), flowBox(m))))));
  };
  const childFlow = (r, labelled = false) => {
    const allKids = (kids.get(r.id) || []).slice().sort((a, b) => (a.firstAt || 0) - (b.firstAt || 0)); if (!allKids.length) return [];
    const out = labelled ? [mkLink(`lb:${r.id}`, allKids), h('div.fan-h.static', { 'data-key': `lh:${r.id}`, style: `--lc:${levelVar(r.team.depth)}` }, h('span.who', shortJob(r)), ' →')] : [];
    const byType = new Map();
    for (const c of allKids) if (!c.killed && !c.turnOpen && !c.parked && !levelOf(c) && c.team.family !== 'lead' && !kids.get(c.id)?.length) { const tk = c.subagentType || c.agentName || c.team.family; (byType.get(tk) || byType.set(tk, []).get(tk)).push(c); }
    const foldedGroups = [...byType].filter(([, l]) => l.length >= 3), foldedSet = new Set(foldedGroups.flatMap(([, l]) => l)), children = allKids.filter((c) => !foldedSet.has(c));
    const finish = () => {
      for (const [tk, list] of foldedGroups) {
        const key = `ep:${r.id}:${tk}`, exp = open.has(key);
        out.push(mkLink(`el:${key}`, list), h('button.fold-pill', { 'data-key': `ef:${key}`, type: 'button', 'aria-expanded': String(exp), style: `--lc:${levelVar(list[0].team.depth)}`, onclick: toggle(key) }, h('span.caret', { class: exp && 'open' }, '▸'), h('b', tk), h('span.num', `×${list.length} ✓`)));
        if (exp) out.push(h('div.chips', { 'data-key': `ec:${key}` }, list.map((m) => setTip(h('button.chip', { 'data-key': `epc:${m.id}`, type: 'button', onclick: () => openAgent(m.id) }, `✓ ${shortJob(m)}`), [agentLabel(m), m.model, m.brief?.slice(0, 160)].filter(Boolean).join('\n')))));
      }
      return out;
    };
    if (!children.length) return finish();
    const fams = [...new Set(children.map((c) => c.team.family))];
    if (children.length >= 4 && fams.length >= 2) {
      for (const fam of FAMILY_ORDER.filter((f) => fams.includes(f))) {
        const list = children.filter((c) => c.team.family === fam), fin = list.filter((m) => m.killed || !m.turnOpen).length, key = `fam:${r.id}:${fam}`;
        const folded = open.has(key) ? false : open.has(`-${key}`) ? true : fin === list.length && team.active > 0;
        out.push(mkLink(`fh:${key}`, list), h('button.fan-h', { 'data-key': `h:${key}`, type: 'button', 'aria-expanded': String(!folded), style: `--lc:${levelVar(r.team.depth)}`, onclick: () => { open.delete(key); open.delete(`-${key}`); open.add(folded ? key : `-${key}`); render(); } },
          h('span.caret', { class: !folded && 'open' }, '▸'), h('span.who', shortJob(r)), ' → ', h('b', T(FAMILY[fam])), h('span.num', ` ${fin}/${list.length}${fin === list.length ? ' ✓' : list.some(isBusy) ? L(' · 进行中', ' · running') : ''}`)));
        if (folded) out.push(h('div.chips', { 'data-key': `ch:${key}` }, list.map((m) => h('button.chip', { 'data-key': `cp:${m.id}`, type: 'button', onclick: () => openAgent(m.id) }, `${agentState(m).icon} ${shortJob(m)}`))));
        else { out.push(mkLink(`fr:${key}`, list), mkFanRows(key, list)); for (const m of list) if (kids.get(m.id)?.length) out.push(...childFlow(m, true)); }
      }
      return finish();
    }
    if (children.length === 1) { out.push(mkLink(children[0].id, children[0]), flowBox(children[0], true), ...childFlow(children[0])); return finish(); }
    out.push(mkLink(`fan:${r.id}`, children), mkFanRows(r.id, children));
    const withKids = children.filter((c) => kids.get(c.id)?.length), cols = Math.min(3, children.length);
    for (const c of withKids) { const i = children.indexOf(c); out.push(...(withKids.length === 1 && Math.floor(i / cols) === Math.floor((children.length - 1) / cols) ? [mkLink(`sub:${c.id}`, kids.get(c.id), ((i % cols) + 0.5) / cols * 100), ...childFlow(c).slice(1)] : childFlow(c, true))); }
    return finish();
  };
  const root = byId.get(team.rootId), nodes = [flowBox(root, true), ...childFlow(root)];
  for (const m of liveMembers) if (m.id !== root.id && !(m.team.parentId && liveSet.has(m.team.parentId))) nodes.push(mkLink(m.id, m), flowBox(m, true));
  if (archived.length > 0) {
    const aKey = `arch:${team.rootId}`, aOpen = open.has(aKey);
    nodes.push(h('div.arch-box', { 'data-key': 'arch' },
      h('button.arch-btn', { type: 'button', 'aria-expanded': String(aOpen), onclick: toggle(aKey) }, h('span.caret', { class: aOpen && 'open' }, '▸'), h('span', L(`已归档 ${archived.length} 个已结束子会话`, `Archived · ${archived.length} ended`))),
      aOpen && h('div.chips', { 'data-key': 'arch-chips' }, archived.map((m) => setTip(h('button.chip.arch', { 'data-key': `ac:${m.id}`, type: 'button', onclick: () => openAgent(m.id) }, `⊘ ${shortJob(m)}`), [agentLabel(m), m.model, L('已归档 · 点击查看记录', 'Archived · click to inspect')].filter(Boolean).join('\n'))))));
  }
  if (!team.active && done === members.length) { nodes.push(mkLink(`end:${team.rootId}`), h('div.fend.land', { 'data-key': 'fend', style: `--lc:${levelVar(0)}` }, L('↩ 回到主会话 · 全部完成', '↩ back to main · all done'))); if (team._done) pendingBurst = true; }
  return card('team', `◈ ${L('团队拓扑与总进度', 'Team & Progress')}`, h('span.aside.num', L(`${done}/${members.length} 完成 · ${running} 运行中`, `${done}/${members.length} done · ${running} active`)),
    ck?.total > 0 && h('button.tbar', { 'data-key': 'tbar', type: 'button', 'aria-expanded': String(exp), onclick: toggle(pKey) }, h('span', `${exp ? '▾' : '▸'} ${owner && owner.id !== team.rootId ? L('编排总进度', 'Master progress') : L('阶段进度', 'Progress')}`), h('span.prog', h('i', { style: `width:${(ck.done / ck.total * 100).toFixed(1)}%` })), h('b.num', `${ck.done}/${ck.total} · ${pct(ck.done / ck.total)}`)),
    ck?.total > 0 && exp && h('div.tbar-list', { 'data-key': 'tbar-list' }, renderTodoList(owner)),
    h('div.mlegend', { 'data-key': 'mleg' }, depths.map((d) => h('span', { 'data-d': d }, h('i', { style: `background:${levelVar(d)}` }), d === 0 ? L('主会话', 'main') : L(`第${d}层`, `L${d}`), d ? h('span.num', `×${liveMembers.filter((m) => m.team.depth === d).length}`) : null)), teamModel && h('span.mmodel', h('b', shortModel(teamModel)), odd ? L(`（${odd}异）`, ` (${odd} diff)`) : '')),
    h('div.flow', { 'data-key': 'flow' }, nodes));
}
function logCard(members, multi) {
  const key = `log:${members[0]?.id}`, rows = [], isRead = (s) => s.kind === 'tool' && (s.tool === 'read_file' || s.tool === 'view_file') && s.status === 'DONE';
  for (const m of members) {
    const halted = /HALTED|DEAD/.test(levelOf(m) || '');
    for (const s of m.timeline || []) if (s.kind !== 'user' && !isNoiseStep(s) && !(s.kind === 'think' && !s.final && (s.endedAt - s.startedAt) < 20000)) rows.push({ ...s, status: halted && s.status === 'RUNNING' ? 'UNFINISHED' : s.status, who: m });
  }
  if (!rows.length) return null;
  rows.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  const folded = [];
  for (const s of rows) {
    const prev = folded.at(-1), run = prev?.reads ?? (prev && isRead(prev) ? [prev] : null);
    if (isRead(s) && run && run[0].who === s.who) { const reads = [...run, s]; folded[folded.length - 1] = { kind: 'reads', reads, who: s.who, id: reads.at(-1).id, status: 'DONE', startedAt: run[0].startedAt, ms: reads.reduce((t, x) => t + Math.max(0, (x.endedAt - x.startedAt) || 0), 0) }; }
    else folded.push(s);
  }
  const LIMIT = 10, shown = open.has(key) ? folded.slice(0, 120) : folded.slice(0, LIMIT), canOpen = !!window.BV_HOST?.openFile, items = [];
  const emitRow = (s, sub = false) => {
    const reads = s.kind === 'reads' ? s.reads : null, rk = `${reads ? 'g' : sub ? 's' : 'r'}:${s.who.id}:${s.id}`, expKey = `rd:${rk}`;
    if (fresh) screenInitial.add(rk);
    const [icon, c, lblPair] = s.kind === 'think' ? ['·', 's-idle', ['回复', 'Reply']] : STATUS[s.status] || STATUS.DONE;
    const label = T(lblPair), ms = reads ? s.ms : s.endedAt - s.startedAt, dur = Number.isFinite(ms) && ms >= 1000 ? fmtDur(ms) : '';
    const names = reads && [...new Set(reads.slice().reverse().map((x) => x.brief?.replace(/:\d+-\d*$/, '')).filter(Boolean))], nFiles = reads && (names.length || reads.length);
    const fileClick = !reads && canOpen && !!s.path, expanded = !!(reads && open.has(expKey)), lexpKey = `lexp:${rk}`, rowExp = !reads && !fileClick && open.has(lexpKey);
    const act = reads ? onAct(toggle(expKey)) : fileClick ? onAct(() => window.BV_HOST.openFile(s.path).then((res) => { if (res?.isError) showToast(L('当前视图不支持侧栏打开文件', 'Cannot open file in this view')); })) : onAct(toggle(lexpKey));
    const text = reads ? [h('span.tool', toolName('read_file')), h('span.caret', expanded ? '▾' : '▸'), L(`${nFiles} 个文件：`, `${nFiles} file${nFiles > 1 ? 's' : ''}: `), names.slice(0, 3).join(L('、', ', ')), names.length > 3 ? L(' 等', ' …') : '']
      : s.kind === 'tool' ? [fileClick && h('span.fdot', { 'aria-hidden': 'true' }), h('span.tool', toolName(s.tool)), s.brief] : [s.brief || L('回复完成', 'Replied')];
    items.push(setTip(h('li', { class: cls(reads ? 'tool reads' : s.kind, !multi && 'solo', sub && 'sub', fileClick && 'file-row', rowExp && 'exp', !screenInitial.has(rk) && 'enter'), 'data-key': rk, tabindex: act ? 0 : null, role: act ? 'button' : null, 'aria-expanded': reads || !fileClick ? String(reads ? expanded : rowExp) : null, onclick: act, onkeydown: act },
      h('span.tm.num', sub ? '' : clock(s.startedAt)), h('span.ic', { class: c, 'aria-label': label }, icon), multi && h('span.who', agentLabel(s.who)), h('span.tx', ...text), h('span.dur.num', dur)),
    [multi && (s.who.team.role || s.who.team.name), reads ? L(`读取 ${nFiles} 个文件，共 ${reads.length} 次（点击展开）`, `Read ${nFiles} files in ${reads.length} reads`) : s.kind === 'tool' ? `${toolName(s.tool)} · ${label}` : label,
      reads ? names.slice(0, 12).join('\n') : (s.path || s.brief), fileClick && L('点击在侧栏打开此文件', 'Click to open file in side pane'), s.exitCode != null && L(`退出码 ${s.exitCode}`, `Exit code ${s.exitCode}`), dur && L(`耗时 ${dur}`, `Took ${dur}`)].filter(Boolean).join('\n')));
    if (expanded) for (const x of reads) emitRow(x, true);
  };
  for (const s of shown) emitRow(s);
  return card('log', L('活动记录', 'Activity'), h('span.aside', multi ? L('全部 agent · 已过滤元工具', 'All agents · clean') : L('已过滤元工具 · 点击打开文件', 'Clean · click files')),
    h('ul.log', items), folded.length > LIMIT && h('button.more', { type: 'button', onclick: toggle(key) }, open.has(key) ? L('收起', 'Show less') : L(`显示更早的 ${Math.min(folded.length, 120) - LIMIT} 条`, `Show ${Math.min(folded.length, 120) - LIMIT} earlier`)));
}

// ---------- 4. Screens, Render Loop & Bootstrap ----------
function agentScreen(team, r) {
  const st = agentState(r), t = r.team, lead = t.parentId && byId.get(t.parentId), c = r.checklist;
  const reports = (state.runs || []).filter((x) => x.team?.parentId === r.id).length, hdrTitle = t.depth === 0 ? teamLabel(team) : t.name;
  const meta = [r.model, t.role && t.role !== t.name && t.role, lead && h('button.linkish', { type: 'button', onclick: () => go(() => { detailId = lead.team.depth === 0 ? null : lead.id; render(); }, 'back') }, L('上级：', 'Reports to: '), agentLabel(lead)), reports > 0 && L(`下属 ${reports} 个`, `${reports} reports`)].filter(Boolean).map((x) => (x instanceof Node ? x : h('span', x)));
  return [
    h('div.card.head', { 'data-key': 'ahead' }, h('button.back', { type: 'button', onclick: () => go(() => { detailId = null; render(); }, 'back') }, L('← 返回团队', '← Back to team')),
      h('div.t', h('h1', { title: hdrTitle }, hdrTitle), h('span.pill', { class: st.pill }, h('span.dot'), st.label)), meta.length > 0 && h('div.meta', meta)),
    levelOf(r) && levelOf(r) !== 'STOPPED' && h('div.alerts', { 'data-key': 'alerts' }, alertCard(r)),
    r.brief && card('brief', L('分配的任务', 'Assigned task'), null, h('div.ink2', r.brief)),
    c && (c.items.length || c.note) && card('ck', L('它的进度', 'Its progress'), c.total && h('span.aside.num', `${c.done} / ${c.total}${c.done === c.total ? L(' · 完成', ' · done') : ''}`), c.items.length ? renderTodoList(r) : h('div.ink2', L('最新进展：', 'Latest: '), c.note)),
    nowCard(r), logCard([r], false),
  ];
}

function render() {
  if (!state) return;
  byId = new Map([...runCache, ...(state.runs || []).map((r) => [r.id, r])]);
  langBtn.hidden = false; setText(langBtn, LANG === 'zh' ? 'EN' : '中');
  const langTip = L(`切换到 English（当前：${state.langAuto ? '跟随 Antigravity' : '手动选择'}；按住 Option 点击恢复跟随）`, `Switch to 中文 (now: ${state.langAuto ? 'following Antigravity' : 'manual'}; Option-click to follow Antigravity)`);
  langBtn.title = langTip; langBtn.setAttribute('aria-label', langTip);
  const live = state.ls?.ok, conn = $('conn');
  setCls(conn, `conn ${live ? 'live' : 'off'}`); setText(conn.querySelector('.conn-txt'), live ? '' : L('仅文件', 'Files only'));
  conn.title = live ? L(`已连接 Antigravity ${state.ls?.lsVersion || ''}`, `Connected to Antigravity ${state.ls?.lsVersion || ''}`).trim() : (state.ls?.error || L('未连接 Antigravity', 'Offline'));
  renderUsage();

  const { team, activeTeam } = pickTeam(), convHead = $('conv-head'), pinBtn = $('pin-back'), main = $('run');
  if (!team) { convHead.classList.add('hidden'); pinBtn.hidden = true; syncCosmos('idle'); renderContext(null); morphChildren(main, [h('div.empty', { 'data-key': 'empty' }, L('还没有发现 Antigravity 会话', 'No Antigravity conversations yet'))]); booted = true; return; }
  const showPin = !!(pinnedId && (!activeTeam || team.rootId !== activeTeam.rootId));
  pinBtn.hidden = !showPin;
  if (showPin) { pinBtn.title = activeTeam ? L(`返回当前会话：${teamLabel(activeTeam)}`, `Back to active: ${teamLabel(activeTeam)}`) : ''; morphChildren(pinBtn, [h('span', L('↩ 返回当前会话', '↩ Back to active')), h('kbd', 'Esc')]); }
  const members = team.memberIds.map((id) => byId.get(id)).filter(Boolean), root = byId.get(team.rootId);
  const agent = detailId && team.memberIds.includes(detailId) ? byId.get(detailId) : null;
  if (!agent) detailId = null;
  convHead.classList.toggle('hidden', !!agent);
  agent ? syncCosmos(agentState(agent).pill || 'idle') : renderConvHeader(team, root, members);
  const screen = `${team.rootId}/${agent?.id || ''}`;
  fresh = screen !== lastScreen; lastScreen = screen; if (fresh) screenInitial.clear();
  renderContext(agent || root); pendingBurst = false;
  const swBtn = $('sw-btn'), canSw = (state.teams || []).length > 1;
  swBtn.hidden = !canSw; swBtn.setAttribute('aria-expanded', String(open.has('sess-menu'))); swBtn.setAttribute('aria-label', L('切换会话', 'Switch session'));
  const dropItem = (key, clsName, lbl, right, onClick) => h('button.drop-it', { class: clsName, 'data-key': key, type: 'button', role: 'menuitem', onclick: onClick }, h('i.sdot'), h('span.sp', lbl), h('span.dm', right));
  const sessMenu = canSw && !agent && open.has('sess-menu') && h('div.drop-list', { 'data-key': 'sess-menu', role: 'menu' }, (state.teams || []).slice(0, 10).map((t) => {
    const cur = t.rootId === team.rootId, lv = OTHER_ALERT.has(t.worst) && recent(t) ? LEVEL[t.worst] : null;
    return dropItem(`sm:${t.rootId}`, cls(cur && 'cur', lv ? lv[3] : t.active ? 'run' : 'done'), teamLabel(t), lv ? T(lv[1]) : cur ? '✓' : t.active ? L('运行中', 'active') : '', () => pinSession(t.rootId === activeTeam?.rootId ? null : t.rootId));
  }));
  const notifyBar = state.notify?.status === 'denied' && !open.has('nh-dismiss') && h('div.nbar', { 'data-key': 'nbar', role: 'status', title: L('点击打开「系统设置 → 通知 → Better View」', 'Click to open System Settings > Notifications > Better View') },
    h('button.nbar-go', { type: 'button', onclick: () => window.BV_HOST?.callTool('open_notify_settings', {}).catch(() => showToast(L('请手动前往「系统设置 → 通知 → Better View」', 'Open System Settings > Notifications > Better View'))) }, L('🔕 系统通知未开启 · 点此去系统设置开启 →', '🔕 Notifications off · Open System Settings →')),
    h('button.nbar-x', { type: 'button', 'aria-label': L('收起提示', 'Dismiss'), onclick: () => { open.add('nh-dismiss'); render(); } }, '×'));
  const others = (state.teams || []).filter((t) => t.rootId !== team.rootId && OTHER_ALERT.has(t.worst) && recent(t)), omOpen = others.length > 1 && open.has('others-menu');
  const banner = others.length > 0 && h('button.others', { 'data-key': 'others', type: 'button', title: teamLabel(others[0]), 'aria-expanded': others.length > 1 ? String(omOpen) : null, onclick: others.length > 1 ? toggle('others-menu') : () => pinSession(others[0].rootId) },
    h('span', L(`⚠ 另有 ${others.length} 个会话需关注：${teamLabel(others[0])}`, `⚠ ${others.length} other alert${others.length > 1 ? 's' : ''}: ${teamLabel(others[0])}`)), h('span.go-lbl', others.length > 1 ? (omOpen ? '▾' : '▸') : L('查看 →', 'Inspect →')));
  const othersMenu = omOpen && h('div.drop-list', { 'data-key': 'others-menu', role: 'menu' }, others.map((o) => dropItem(`om:${o.rootId}`, (LEVEL[o.worst] || LEVEL.HALTED)[3], teamLabel(o), `${T((LEVEL[o.worst] || LEVEL.HALTED)[1])} →`, () => pinSession(o.rootId))));
  const alerts = !agent && root ? members.filter((m) => !m.killed && levelOf(m) && levelOf(m) !== 'STOPPED').sort((a, b) => levelRank(levelOf(b)) - levelRank(levelOf(a))).slice(0, 4) : [];
  const body = agent ? agentScreen(team, agent) : !root ? [h('div.empty', { 'data-key': 'empty' }, L('切换会话数据加载中…', 'Loading conversation…'))] : [alertStack(alerts, team.isTeam), team.isTeam ? teamCard(team, members) : nowCard(root), logCard(members, team.isTeam)];
  const parts = [sessMenu, notifyBar, banner, othersMenu, ...body].filter(Boolean);
  if (!booted && !calm()) parts.forEach((el, i) => { el.classList.add('rise'); el.style.setProperty('--d', `${30 + i * 35}ms`); });
  morphChildren(main, parts);
  if (tipOwner && tip.style.display !== 'none') tipOwner.isConnected && tipMap.has(tipOwner) ? renderTip(tipOwner) : hideTip();
  if (pendingBurst) requestAnimationFrame(() => setTimeout(() => burst(main.querySelector('.fend'), 14), 160));
  document.title = (state.teams || []).some((t) => OTHER_ALERT.has(t.worst) && recent(t)) ? '⚠ Better View' : 'Better View';
  booted = true;
}

setInterval(() => { for (const el of document.querySelectorAll('[data-since]')) setText(el, fmtDur(now() - Number(el.dataset.since))); for (const el of document.querySelectorAll('[data-reset]')) setText(el, fmtReset(Number(el.dataset.reset), true)); }, 1000);
document.addEventListener('selectionchange', () => { if (held && !selecting()) accept(held.s); });
function accept(s) {
  if (selecting()) { held = { s, since: held?.since ?? performance.now() }; if (performance.now() - held.since < 30_000) return; }
  held = null; skew = s.now - Date.now();
  if (state && s.rev != null && s.rev === state.rev && s.focusedTeamId === state.focusedTeamId) { state.now = s.now; return; }
  state = s; if (s.lang === 'zh' || s.lang === 'en') { LANG = s.lang; setDocLang(); }
  for (const r of s.runs || []) { runCache.delete(r.id); runCache.set(r.id, r); }
  while (runCache.size > 12) runCache.delete(runCache.keys().next().value);
  byId = new Map((s.runs || []).map((r) => [r.id, r]));
  for (const r of s.runs || []) { const lv = levelOf(r) || '', p = agentState(r).pill; r._fx = { lv: changed(`lv:${r.id}`, lv) ? lv : null, pill: changed(`pill:${r.id}`, p) ? p : null }; }
  for (const t of s.teams || []) { const ms = t.memberIds.map((id) => byId.get(id)).filter(Boolean), d = !t.active && ms.length > 0 && ms.every((m) => m.killed || !m.turnOpen); t._done = changed(`tdone:${t.rootId}`, d) && d; }
  const sig = (s.runs || []).map((r) => `${r.id}:${r.lastActivityAt}:${r.phase}:${r.checklist?.done ?? ''}`).join('|');
  const dot = $('conn').firstElementChild;
  if (sig !== pulseSig && dot && !calm()) { dot.classList.remove('beat'); void dot.offsetWidth; dot.classList.add('beat'); }
  pulseSig = sig; render();
}
const showConn = (text, title = '') => { const c = $('conn'); setCls(c, 'conn off'); setText(c.querySelector('.conn-txt'), text); c.title = title; };
showConn(L('连接中…', 'Connecting…'));
loadTimer = setTimeout(() => { if (!gotState) morphChildren($('run'), [h('div.empty', { 'data-key': 'empty' }, L('加载中', 'Loading'), h('span.dots', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')))]); }, 180);
setTimeout(() => { if (!gotState) showConn(L('未收到数据', 'No data'), lastError || 'mcp: timeout'); }, 10000);
if (!window.BV_HOST) showConn(L('未连接宿主', 'No host'));
else {
  window.BV_HOST.onLocale = (loc) => { if (!state && loc) { LANG = /^zh/i.test(loc) ? 'zh' : 'en'; setDocLang(); } };
  window.BV_HOST.onTick = (t) => { if (Number.isFinite(t)) skew = t - Date.now(); };
  window.BV_HOST.start((s) => { gotState = true; clearTimeout(loadTimer); accept(s); }, (e) => { lastError = `mcp: ${e?.message || e}`; showConn(gotState ? L('重连中…', 'Retrying…') : L('加载中…', 'Loading…'), lastError); });
}
