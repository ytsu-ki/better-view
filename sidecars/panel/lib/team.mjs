import { tr } from './i18n.mjs';

const FAMILY_RULES = [
  ['explore', /explorer|research|survey|search/i],
  ['review', /review|challeng|audit|verif|\bqa\b/i],
  ['lead', /orchestrator|interviewer|sentinel|coordinator|monitor|planner/i],
  ['build', /worker|test_writer|browser|image/i],
  ['lead', /teamwork/i],
];
export const familyOf = (type, name) => FAMILY_RULES.find(([, re]) => re.test(`${type ?? ''} ${name ?? ''}`))?.[0] ?? 'build';
export const prettyName = (s) => String(s ?? '').replace(/^teamwork_/, '').replace(/_/g, ' ').replace(/\b([a-z])/g, (c) => c.toUpperCase());
const unwrapRole = (role) => String(role ?? '').match(/^Swarm\s+Worker\s*\(([^)]+)\)$/i)?.[1]?.trim() || role;
export const shortName = (role, agentName) => { const c = unwrapRole(role); return c && c.length <= 20 ? c : agentName ? prettyName(agentName) : c || ''; };

export function buildTeams(runs) {
  const byId = new Map(runs.map((r) => [r.id, r])), meta = new Map(), info = new Map(), groups = new Map();
  for (const r of runs) for (const [cid, m] of r.children || []) meta.set(cid, { parentId: r.id, ...m });
  const parentOf = (id) => {
    const r = byId.get(id), p = r?.parentId || meta.get(id)?.parentId || null;
    return p && p !== id && byId.has(p) ? p : r?.rootId && r.rootId !== id && byId.has(r.rootId) ? r.rootId : p;
  };
  for (const r of runs) {
    const m = meta.get(r.id) || {}, parent = parentOf(r.id), seen = new Set([r.id]);
    let rootId = r.id, depth = 0;
    for (let p; depth < 20 && (p = parentOf(rootId)) && byId.has(p) && !seen.has(p); depth++) { seen.add(p); rootId = p; }
    const role = r.role || m.role || null, type = r.subagentType || m.type || null;
    info.set(r.id, {
      rootId, parentId: parent && byId.has(parent) ? parent : null, depth, role, type,
      family: depth === 0 ? 'lead' : familyOf(type, role || r.agentName),
      name: depth === 0 ? tr('你的会话', 'Your conversation') : shortName(role, r.agentName) || r.title,
    });
    if (!groups.has(rootId)) groups.set(rootId, { rootId, memberIds: [] });
    groups.get(rootId).memberIds.push(r.id);
  }
  for (const g of groups.values()) {
    g.memberIds.sort((a, b) => info.get(a).depth - info.get(b).depth || (byId.get(a)?.firstAt || 0) - (byId.get(b)?.firstAt || 0));
    g.isTeam = g.memberIds.length > 1;
  }
  return { info, groups: [...groups.values()] };
}
