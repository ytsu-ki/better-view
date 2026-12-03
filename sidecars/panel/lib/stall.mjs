import { phaseOf, turnOpen } from './reducer.mjs';
import { tr, fmtMs } from './i18n.mjs';

export { fmtMs };
export const BUSY_RE = /RUNNING|BUSY|CANCELING/;
export const ALERT_LEVELS = new Set(['QUOTA', 'HALTED', 'DEAD']);
export const QUOTA_ERR_RE = /quota|exhausted|rate.?limit|\b429\b|resource_exhausted|out of capacity/i;
const ERROR_TERM_RE = /ERROR|FAIL|ABORT|QUOTA|TIMEOUT|EXHAUSTED|LIMIT|CRASH|INTERNAL/i;
const BENIGN_TERM_RE = /CUSTOM_HOOK|NO_TOOL_CALL|COMPLETED|SUCCESS|PARKED/i;
export const DEFAULTS = { haltedGrace: 30_000, haltFor: 5_000 };

const TOOL_NAME = {
  run_command: ['命令', 'Command'], read_file: ['读取', 'Read'], edit_file: ['编辑', 'Edit'], write_file: ['写入', 'Write'],
  search_web: ['搜索', 'Web search'], manage_task: ['管理任务', 'Task'], manage_subagents: ['子 agent', 'Subagents'],
};
const toolName = (t) => (TOOL_NAME[t] ? tr(...TOOL_NAME[t]) : t), ago = (ms) => tr(`${fmtMs(ms)}前`, `${fmtMs(ms)} ago`);

export function assess(run, ctx) {
  const { now } = ctx, killed = !!ctx.killed;
  const open = turnOpen(run, { killed }), phase = phaseOf(run, now, ctx.lsStatus, { killed }), waitingOn = ctx.activeChildren || 0;
  const lastAct = run.lastRowAt, pend = run.pending[0];
  const activeErr = run.activeError && run.activeError.at >= (run.turnStartedAt || 0) ? run.activeError : null;
  const v = (level, title, since, hint = '', ev = [], extra) => ({ level, title, since, evidence: ev.filter(Boolean), hint, phase, waitingOn, ...extra });
  const pendEv = (p) => tr(`未返回的工具：${toolName(p.tool)} ${p.brief}`, `Tool still pending: ${toolName(p.tool)} ${p.brief}`);
  const lastActEv = tr(`最后活动：${ago(now - lastAct)}`, `Last activity: ${ago(now - lastAct)}`);

  if (killed || (ctx.superseded && !BUSY_RE.test(ctx.lsStatus || ''))) return v('OK', '', lastAct);
  if (ctx.hubGone && open && !run.parked) return v('DEAD', tr('Antigravity 服务已退出，本轮中断', 'Antigravity exited; turn cut off'), lastAct,
    tr('重新打开 Antigravity，在会话里发送“继续”', 'Reopen Antigravity and send "continue"'),
    [tr('Antigravity 后台服务（agy hub）已不在运行', 'The Antigravity background service (agy hub) exited'), pend && pendEv(pend), activeErr && tr(`退出前报错：${activeErr.brief}`, `Error before exit: ${activeErr.brief}`), lastActEv]);

  const lsKnown = typeof ctx.lsStatus === 'string', lsIdle = lsKnown && !BUSY_RE.test(ctx.lsStatus);
  const term = ctx.termination || '', canceled = /USER_CANCELED/.test(term);
  const ask = !run.parked && !canceled ? run.pending.find((p) => p.tool === 'ask_question') : null;
  if (ask) return v('WAITING', tr('需要决策', 'Decision needed'), ask.startedAt ?? pend?.startedAt ?? lastAct, tr('到 Antigravity 会话中回答或确认', 'Answer or confirm in the Antigravity conversation'), [ask.brief], { waitingKind: 'decision' });
  if (waitingOn > 0 && (!pend || /invoke_subagent|manage_subagents/.test(pend.tool))) return v('OK', '', lastAct);

  if (lsIdle && open && !run.parked && now - lastAct > DEFAULTS.haltedGrace) {
    if (canceled) return v('STOPPED', tr('已由你停止', 'Stopped by you'), lastAct);
    const restarted = ctx.hubRestart?.at > lastAct || (Number.isFinite(run.restartAt) && run.restartAt >= (run.turnStartedAt || 0));
    if (!restarted && BENIGN_TERM_RE.test(term)) return v('OK', '', lastAct);
    if (!run.turnModelRows && !activeErr && !restarted) return v('STOPPED', tr('已停止，这轮还没有回复', 'Stopped before any reply'), lastAct);
    if (!activeErr && !restarted && !ERROR_TERM_RE.test(term)) return v('OK', '', lastAct);
    if (Number.isFinite(ctx.idleSince) && now - ctx.idleSince < DEFAULTS.haltFor) return v('OK', '', lastAct);
    const pids = ctx.hubRestart ? `pid ${ctx.hubRestart.from} → ${ctx.hubRestart.to}` : '', cleanTerm = term && !/UNSPECIFIED/.test(term) ? term.replace('EXECUTOR_TERMINATION_REASON_', '') : '';
    if ((activeErr && QUOTA_ERR_RE.test(`${activeErr.brief} ${activeErr.raw || ''}`)) || /QUOTA|EXHAUSTED/.test(term))
      return v('QUOTA', tr('额度已耗尽', 'Quota exhausted'), lastAct, tr('切换模型或等待额度重置后再继续', 'Switch models or wait for quota reset'), [activeErr?.brief, cleanTerm && tr(`终止原因：${cleanTerm}`, `Reason: ${cleanTerm}`), lastActEv]);
    return v('HALTED', tr('任务异常中断', 'Turn stopped with error'), lastAct, tr('在会话里发送“继续”重试', 'Send "continue" in the conversation to retry'),
      [activeErr && tr(`错误：${activeErr.brief}`, `Error: ${activeErr.brief}`), pend && pendEv(pend), cleanTerm && tr(`终止原因：${cleanTerm}`, `Reason: ${cleanTerm}`), restarted && (pids ? tr(`服务在 ${ago(now - ctx.hubRestart.at)}重启过（${pids}）`, `Service restarted ${ago(now - ctx.hubRestart.at)} (${pids})`) : tr('服务重启导致本轮中断', 'Service restart interrupted this turn')), lastActEv]);
  }
  return v('OK', '', lastAct);
}
