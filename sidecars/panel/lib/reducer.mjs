import { tr } from './i18n.mjs';

const TIMELINE_LIMIT = 80, STALE_WITHOUT_LS_MS = 2 * 60 * 60_000;
const EDIT_RE = /^(?:edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content)$/;
const READ_RE = /^(?:read_file|view_file)$/;
const RESTART_RE = /All your (?:subagents and )?background tasks have been stopped/;
const META_TOOLS = new Set(['update_focus', 'update_steps', 'mcp_better-view_view_open']);
const PARK_TOOLS = new Set(['swarm_wait']);
const STEP_STATE = { done: 'done', in_progress: 'doing', pending: 'todo', skipped: 'dropped', failed: 'dropped' };
const SNAP_KEYS = 'id prompt model rows firstAt turnStartedAt tokens turnTokens turnPlannerCalls turnToolCalls restartAt compactedAt compactions lastError activeError parked parentId agentName brief checklistFile nativeSteps'.split(' ');

const ts = (iso) => (iso ? Date.parse(iso) : NaN);
const stripMd = (s) => s.replace(/\*\*|__|`/g, '').replace(/^#{1,6}\s+/, '').replace(/^[-*>]\s+/, '');
const clip = (s, n = 140) => { s = stripMd(String(s ?? '').replace(/\s+/g, ' ').trim()); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const base = (p) => String(p ?? '').split('/').filter(Boolean).pop() || String(p ?? '');
const safePath = (p) => { if (typeof p !== 'string') return null; const s = p.replace(/\\/g, '/'); return s.startsWith('/') && !/(^|\/)\.\.(\/|$)/.test(s) ? s : null; };
const parseArg = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };
const parseArgs = (raw = {}) => Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, parseArg(v)]));
const isMeta = (name, brief) => META_TOOLS.has(name) || (name === 'call_mcp_tool' && /^better-view_view:open\b/.test(brief || ''));
export const taskShort = (id) => String(id).split('/').pop();
export const turnOpen = (run, { killed = false } = {}) => !killed && !!run.lastRow && !run.lastRow.final;

const BRIEF = {
  run_command: (a) => a.CommandLine, list_dir: (a) => base(a.DirectoryPath ?? ''), search_web: (a) => a.query,
  send_message: (a) => a.Message ?? '', update_focus: (a) => a.focus ?? '', invoke_subagent: (a) => a.Role || a.TypeName || '',
  find_by_name: (a) => a.Pattern ?? base(a.SearchDirectory ?? ''),
  grep_search: (a) => (a.Query ? `${a.Query}${a.SearchPath ? ` · ${base(a.SearchPath)}` : ''}` : ''),
  manage_task: (a) => `${a.Action ?? ''} ${a.TaskId ? taskShort(a.TaskId) : ''}`,
  call_mcp_tool: (a) => `${a.ServerName ?? ''}:${a.ToolName ?? ''}`.replace(/^:|:$/g, ''),
  swarm: (a) => [a.action, a.name, a.title].filter(Boolean).join(' '),
  post_message: (a) => a.text ?? '',
  swarm_wait: () => tr('等待协作消息唤醒', 'Waiting for board message'),
  update_steps: (a) => {
    const l = Array.isArray(a.steps) ? a.steps : [], c = l.find((s) => s?.status === 'in_progress')?.title;
    return `${l.filter((s) => s?.status === 'done').length}/${l.length}${c ? ` · ${c}` : ''}`;
  },
  ask_question: (a, raw) => {
    const qs = Array.isArray(a.questions) ? a.questions : [], m = !qs.length && typeof raw.questions === 'string' && raw.questions.match(/"question"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    let q = qs[0]?.question;
    if (m) try { q = JSON.parse(`"${m[1]}"`); } catch { q = m[1]; }
    const n = qs.length || (m ? Math.max(1, (raw.questions.match(/"question"\s*:/g) || []).length) : 0);
    return q ? (n > 1 ? tr(`${q}（共 ${n} 个问题）`, `${q} (${n} questions)`) : q) : tr('等待你回答问题', 'Waiting for your answer');
  },
};
function briefOf(name, a, rawArgs = {}) {
  if (a.toolSummary) return clip(a.toolSummary);
  if (READ_RE.test(name)) return clip(base(a.Path ?? a.AbsolutePath) + (a.StartLine ? `:${a.StartLine}-${a.EndLine ?? ''}` : ''));
  if (EDIT_RE.test(name)) return clip(base(a.Path ?? a.TargetFile) + (a.Description ? ` · ${a.Description}` : ''));
  return clip(BRIEF[name] ? BRIEF[name](a, rawArgs) : Object.values(a).find((v) => typeof v === 'string') ?? '');
}
export const toolBrief = (name, rawArgs = {}) => briefOf(name, parseArgs(rawArgs), rawArgs);

const resetWave = (r) => Object.assign(r, { turnPlannerCalls: 0, turnToolCalls: 0, turnTokens: { in: 0, out: 0, cacheRead: 0 } });
export const createRun = (id) => resetWave({
  id, rows: 0, firstAt: NaN, lastRowAt: NaN, lastRow: null, turnStartedAt: NaN, turnModelRows: 0,
  prompt: '', model: null, steps: [], pending: [], bg: new Map(), tokens: { in: 0, out: 0, cacheRead: 0 },
  context: null, restartAt: NaN, compactedAt: NaN, compactions: 0, lastError: null, activeError: null, consecErrors: 0,
  parked: false, openThink: null, parentId: null, agentName: null, brief: '',
  children: new Map(), checklistFile: null, nativeSteps: null, compactTurn: false, seq: 0,
  seenGenSteps: new Map(), seenPlannerStep: null,
});
function pushStep(run, step) {
  step.id = ++run.seq;
  run.steps.push(step);
  if (run.steps.length > TIMELINE_LIMIT * 2) run.steps.splice(0, run.steps.length - TIMELINE_LIMIT);
  return step;
}
const sysStep = (run, brief, t, status, extra) => pushStep(run, { kind: 'system', brief, startedAt: t, endedAt: t, status, ...extra });
function setTask(run, id, status, t) {
  const task = run.bg.get(id);
  if (task) for (const obj of [task, run.steps.find((s) => s.taskId === id)]) if (obj) Object.assign(obj, { status, endedAt: t });
}
function isPassiveSys(run, content, wasFinal) {
  if (/priority=MESSAGE_PRIORITY_LOW\b|Reminder: work efficiently\b|Better View auto-open \(once per conversation\)/.test(content) || RESTART_RE.test(content)) return true;
  const ms = wasFinal ? [...content.matchAll(/Task id "([^"]+)" (finished|was canceled) with result/g)] : [];
  return ms.length > 0 && ms.every((m) => m[2] === 'was canceled' || run.bg.get(m[1])?.daemon === true);
}

export function applyRow(run, row, seenAt) {
  const t = ts(row.created_at), content = typeof row.content === 'string' ? row.content : '', errText = typeof row.error === 'string' ? row.error : '';
  const hasIdx = typeof row.step_index === 'number';
  if (row.type === 'PLANNER_RESPONSE' && hasIdx && run.seenPlannerStep === row.step_index) return run;
  run.rows++;
  if (Number.isNaN(run.firstAt)) run.firstAt = t;
  const stamp = (re) => { const m = row.type === 'GENERIC' && content.match(re); const v = m ? ts(m[1]) : NaN; return Number.isNaN(v) ? null : v; };
  const startAt = stamp(/^Created At: (\S+)/m), endAt = stamp(/^Completed At: (\S+)/m);
  run.lastRowAt = Math.max(Number.isNaN(run.lastRowAt) ? -Infinity : run.lastRowAt, endAt ?? t, seenAt ?? -Infinity);
  const wasFinal = !!run.lastRow?.final, passiveSys = row.type === 'SYSTEM_MESSAGE' && isPassiveSys(run, content, wasFinal);
  const failedPlanner = row.type === 'PLANNER_RESPONSE' && (row.status === 'ERROR' || row.status === 'CANCELED');
  if (row.type === 'SYSTEM_MESSAGE' && wasFinal && !passiveSys) { run.turnModelRows = 0; run.parked = false; }
  run.lastRow = {
    type: row.type, status: row.status, step: row.step_index,
    final: (!failedPlanner && row.type === 'PLANNER_RESPONSE' && !(row.tool_calls || []).length) || (wasFinal && passiveSys),
  };

  if (run.rows === 1 && row.type === 'SYSTEM_MESSAGE') {
    run.parentId = content.match(/sender=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/)?.[1] ?? null;
    const body = content.replace(/^[\s\S]*?content=/, '').replace(/<\/SYSTEM_MESSAGE>[\s\S]*$/, '');
    run.agentName = (body.match(/You are `([^`]+)`/) || body.match(/\.agents\/teamwork\/([^/\s`]+)\//))?.[1] ?? null;
    const rawBrief = body.match(/\bTask:\s*([\s\S]+)/)?.[1] ?? body.replace(/^\[swarm[^\]]*\]\s*/i, '').replace(/You are `[^`]+` \(archetype: `[^`]+`\)\.?/, '');
    run.brief = clip(rawBrief.split('\n').filter((l) => !/working directory|^\s*`?\/|Read these files|^\s*\d+\.\s+`?\//i.test(l)).join(' '), 200);
  }
  if (run.openThink) {
    run.openThink.endedAt = Math.max(run.openThink.startedAt, startAt ?? t);
    run.openThink = null;
  }
  if (!failedPlanner && /^(?:USER_INPUT|PLANNER_RESPONSE|GENERIC|CHECKPOINT)$/.test(row.type)) run.consecErrors = 0;
  if ((!failedPlanner && row.type === 'PLANNER_RESPONSE') || row.type === 'GENERIC') run.turnModelRows++;

  switch (row.type) {
    case 'USER_INPUT': {
      for (const p of run.pending) Object.assign(p, { status: 'CANCELED', endedAt: t });
      const req = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)?.[1];
      const model = content.match(/`Model Selection` from .*? to (.+?)(?:\.(?:\s|$)|\n|$)/m)?.[1]?.trim();
      resetWave(Object.assign(run, {
        pending: [], activeError: null, restartAt: NaN, parked: false, turnStartedAt: t, turnModelRows: 0,
        prompt: clip(req ?? content, 200), compactTurn: /^\/compact\b/i.test((req ?? '').trim()), ...(model ? { model } : {}),
      }));
      pushStep(run, { kind: 'user', brief: run.prompt, startedAt: t, endedAt: t, status: 'DONE' });
      break;
    }
    case 'PLANNER_RESPONSE': {
      if (hasIdx) run.seenPlannerStep = row.step_index;
      const inT = row.input_tokens ?? 0, cache = row.cache_read_tokens ?? 0, outT = row.output_tokens ?? 0;
      for (const tok of [run.tokens, run.turnTokens]) { tok.in += inT; tok.out += outT; tok.cacheRead += cache; }
      if (row.input_tokens != null) run.context = { used: inT + cache + outT, at: t, source: 'estimate' };
      if (failedPlanner) { if (errText.trim()) run.lastError = run.activeError = { at: t, brief: clip(errText), raw: errText.slice(0, 400), retriesLeft: null }; break; }
      for (const p of run.pending) if (p.status === 'RUNNING') Object.assign(p, { status: 'DONE', endedAt: t });
      Object.assign(run, { pending: [], activeError: null, restartAt: NaN, parked: false });
      run.turnPlannerCalls++;
      const calls = row.tool_calls || [], end = seenAt != null && seenAt >= t ? seenAt : undefined, stepAt = end ?? t;
      const think = pushStep(run, { kind: 'think', brief: clip(content.trim().split('\n')[0] || (calls.length ? '' : tr('回复完成', 'Replied')), 160), startedAt: t, endedAt: stepAt, status: 'DONE', outTokens: outT, final: !calls.length });
      if (end == null) { think.hadCalls = calls.length > 0; run.openThink = think; }
      if (!calls.length) { resetWave(run); break; }
      for (const c of calls) {
        const a = parseArgs(c.args), brief = briefOf(c.name, a, c.args);
        if (c.name === 'update_steps' && Array.isArray(a.steps) && a.steps.length) run.nativeSteps = { items: a.steps.filter((s) => typeof s?.title === 'string').slice(0, 40).map((s) => ({ text: stripMd(s.title), state: STEP_STATE[s.status] || 'todo', depth: 0 })), updatedAt: stepAt };
        const target = EDIT_RE.test(c.name) ? safePath(a.TargetFile ?? a.Path) : null;
        const ckPath = target && /(^|\/)(progress|task|tasks|todo|plan|checklist)\.md$/i.test(target) && /(^|\/)\.agents\/|\/brain\/[0-9a-f-]{36}\//i.test(target) ? target : null;
        const fp = READ_RE.test(c.name) || EDIT_RE.test(c.name) ? safePath(a.Path ?? a.AbsolutePath ?? a.TargetFile) : null;
        run.pending.push(pushStep(run, { kind: 'tool', tool: c.name, brief, ...(fp ? { path: fp } : {}), ...(ckPath ? { ckPath } : {}), args: a, startedAt: stepAt, status: 'RUNNING' }));
        if (!isMeta(c.name, brief)) run.turnToolCalls++;
      }
      break;
    }
    case 'GENERIC': {
      const dup = hasIdx ? run.seenGenSteps.get(row.step_index) : null;
      const step = dup || run.pending.shift() || pushStep(run, { kind: 'tool', tool: 'tool', brief: clip(content.split('\n').find((l) => l && !/^(Created|Completed) At:/.test(l)) ?? ''), startedAt: t, status: 'RUNNING' });
      if (hasIdx && !dup) {
        run.seenGenSteps.set(row.step_index, step);
        if (run.seenGenSteps.size > 64) run.seenGenSteps.delete(run.seenGenSteps.keys().next().value);
      }
      if (startAt != null) step.startedAt = startAt;
      const bgId = content.match(/background task with task id: (\S+)/)?.[1], a = step.args || {};
      if (row.status === 'RUNNING' && bgId) {
        Object.assign(step, { status: 'BACKGROUND', taskId: bgId });
        if (!run.bg.has(bgId)) run.bg.set(bgId, { id: bgId, brief: step.brief, startedAt: step.startedAt, status: 'RUNNING', stepId: step.id, daemon: a.IsDaemon === true });
      } else {
        const exit = content.match(/exited with code (-?\d+)/);
        if (exit) step.exitCode = Number(exit[1]);
        step.status = row.status === 'ERROR' || (exit && step.exitCode !== 0) ? 'ERROR' : /Tool execution was canceled/.test(content) ? 'CANCELED' : 'DONE';
        step.endedAt = endAt ?? t;
        if (step.status === 'DONE' && step.ckPath) run.checklistFile = step.ckPath;
        else if (step.status === 'ERROR' || step.status === 'CANCELED') delete step.path;
        const created = content.match(/Created the following subagent:\s*\{\s*"conversationId":\s*"([0-9a-f-]{36})"/)?.[1];
        if (created) run.children.set(created, { role: a.Role ?? null, type: a.TypeName ?? null });
        if (step.tool === 'manage_task' && a.Action === 'kill' && run.bg.get(a.TaskId)?.status === 'RUNNING') setTask(run, a.TaskId, 'KILLED', step.endedAt);
        if (step.status === 'DONE' && PARK_TOOLS.has(step.tool) && !run.pending.length) {
          Object.assign(run.lastRow, { final: true, parked: true });
          run.parked = true; run.activeError = null;
          resetWave(run);
        }
      }
      if (row.status !== 'RUNNING') { delete step.args; delete step.ckPath; }
      break;
    }
    case 'SYSTEM_MESSAGE': {
      if (RESTART_RE.test(content)) {
        run.restartAt = t;
        let orphaned = 0;
        for (const task of run.bg.values()) if (task.status === 'RUNNING') { setTask(run, task.id, 'ORPHANED', t); orphaned++; }
        if (!wasFinal || orphaned) sysStep(run, wasFinal ? tr('服务重启：后台任务已停止', 'Service restarted: background tasks were stopped') : tr('服务重启：所有子 agent 和后台任务已被停止', 'Service restarted: all subagents and background tasks were stopped'), t, wasFinal ? 'CANCELED' : 'ERROR');
      }
      for (const m of content.matchAll(/Task id "([^"]+)" (finished|was canceled) with result/g)) {
        if (!run.bg.has(m[1])) run.bg.set(m[1], { id: m[1], brief: '', startedAt: NaN });
        const exit = content.slice(m.index, m.index + 400).match(/exited with code (-?\d+)/);
        setTask(run, m[1], m[2] === 'finished' ? (exit && Number(exit[1]) !== 0 ? 'ERROR' : 'DONE') : 'CANCELED', t);
      }
      break;
    }
    case 'CHECKPOINT':
      if (!/compaction/i.test(content)) break;
      for (const p of run.pending) if (p.status === 'RUNNING') Object.assign(p, { status: 'DONE', endedAt: t });
      Object.assign(run, { pending: [], activeError: null, restartAt: NaN, compactedAt: t, compactions: run.compactions + 1 });
      run.lastRow.compaction = true;
      if (run.compactTurn) { run.lastRow.final = true; resetWave(run); }
      sysStep(run, run.compactTurn ? tr('上下文已压缩（你发送的 /compact）', 'Context compacted (your /compact)') : tr('上下文已压缩，从摘要继续', 'Context compacted; continuing from a summary'), t, 'DONE', run.compactTurn ? { final: true } : undefined);
      break;
    case 'ERROR_MESSAGE': {
      run.consecErrors = (run.consecErrors || 0) + 1;
      const src = content.trim() ? content : errText;
      const first = src.split('\n').map((l) => l.replace(/^Error:\s*/, '')).find((l) => l.trim());
      const left = src.match(/Retries remaining: (\d+)/);
      const err = { at: t, brief: clip(first || tr('模型返回错误（无详情）', 'The model returned an error (no details)')), raw: src.slice(0, 400), retriesLeft: left ? Number(left[1]) : null };
      run.lastError = err;
      run.activeError = err;
      sysStep(run, err.brief, t, 'ERROR');
      break;
    }
  }
  return run;
}

export function phaseOf(run, now, lsStatus, { killed = false } = {}) {
  if (killed) return 'IDLE';
  const lsKnown = typeof lsStatus === 'string', lsBusy = lsKnown && /RUNNING|BUSY|CANCELING/.test(lsStatus);
  const idle = [...run.bg.values()].some((b) => b.status === 'RUNNING' && (lsBusy || !(now - (b.startedAt || run.lastRowAt) > STALE_WITHOUT_LS_MS))) ? 'BG_TASK' : 'IDLE';
  if (lsKnown && !lsBusy) return idle;
  if (run.parked && !lsBusy) return idle;
  if (!lsKnown && (!turnOpen(run) || now - run.lastRowAt > STALE_WITHOUT_LS_MS)) return idle;
  if (run.pending.length) return run.pending.some((p) => p.tool === 'ask_question') ? 'WAITING_USER' : 'TOOL_RUNNING';
  return turnOpen(run) || lsBusy ? 'THINKING' : idle;
}
const pub = ({ args, hadCalls, ckPath, ...s }) => s;
export function snapshot(run, now, extra = {}) {
  const killed = !!extra.killed, open = turnOpen(run, { killed });
  const phase = phaseOf(run, now, extra.lsStatus, { killed }), tokIn = (run.tokens.in || 0) + (run.tokens.cacheRead || 0);
  const current = phase === 'TOOL_RUNNING' || phase === 'WAITING_USER'
    ? { ...pub(phase === 'WAITING_USER' ? run.pending.find((x) => x.tool === 'ask_question') : run.pending[0]), parallel: run.pending.length }
    : phase === 'THINKING' ? { kind: 'think', brief: tr('模型思考中', 'Model thinking'), startedAt: run.lastRowAt, status: 'RUNNING' } : run.steps.length ? pub(run.steps.at(-1)) : null;
  return {
    ...Object.fromEntries(SNAP_KEYS.map((k) => [k, run[k]])), phase, current, lastActivityAt: run.lastRowAt,
    context: extra.liveContext || run.context, cacheHitPct: tokIn > 0 ? Math.round((run.tokens.cacheRead / tokIn) * 100) : null,
    bgTasks: [...run.bg.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)).slice(0, 20).map((b) => ({ ...b, short: taskShort(b.id) })),
    turnOpen: open, killed, children: [...run.children], timeline: run.steps.slice(-TIMELINE_LIMIT).map(pub),
  };
}
