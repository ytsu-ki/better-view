import { statSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { AG_DIR } from './hub.mjs';

export const CONV_DB_DIR = join(AG_DIR, 'conversations');
export const PROJECTS_DIR = process.env.BETTER_VIEW_PROJECTS_DIR || join(dirname(AG_DIR), 'config', 'projects');
export const SUMMARIES_DB = join(AG_DIR, 'conversation_summaries.db');
let DatabaseSync = null;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch {}

function varint(b, i) {
  for (let r = 0, mul = 1, k = 0; i < b.length; mul *= 128, k++) {
    if (k >= 10) throw new Error('overlong varint');
    const x = b[i++];
    r += (x & 0x7f) * mul;
    if (x < 0x80) return [r, i];
  }
  throw new Error('truncated');
}
export function fields(b) {
  const out = [];
  for (let i = 0, key, v, n; i < b.length;) {
    [key, i] = varint(b, i);
    const f = Math.floor(key / 8), w = key % 8;
    if (!f || !Number.isSafeInteger(key)) throw new Error('bad field');
    if (w === 0) [v, i] = varint(b, i);
    else if (w === 1 || w === 5) { const end = i + (w === 1 ? 8 : 4); if (end > b.length) throw new Error('truncated'); v = b.subarray(i, i = end); }
    else if (w === 2) { [n, i] = varint(b, i); if (!Number.isSafeInteger(n) || n < 0 || i + n > b.length) throw new Error('truncated'); v = b.subarray(i, i += n); }
    else throw new Error(`wire type ${w}`);
    out.push({ f, w, v });
  }
  return out;
}

const first = (fs, f) => fs.find((x) => x.f === f)?.v, sub = (fs, f) => fs.filter((x) => x.f === f && x.w === 2).map((x) => fields(x.v));
const walk = (b, path) => path.reduce((m, f) => (m ? first(fields(m), f) : null), b), text = (v) => (v ? Buffer.from(v).toString('utf8') : '');
const mtime = (p) => { try { return statSync(p).mtimeMs; } catch { return -1; } }, parseJson = (s) => { try { return JSON.parse(s); } catch { return null; } };
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } }, cap = (s) => s[0].toUpperCase() + s.slice(1);
const EFFORT_RE = /(?:^|[\s\-·(])(minimal|low|medium|high|xhigh|max)(?:$|[\s)])/i;

export function decodeModel(blob) {
  try { const id = text(walk(blob, [3, 28])) || text(walk(blob, [1, 19])); return /^[a-z0-9][\w.-]{2,80}$/i.test(id) ? id : null; } catch { return null; }
}
export const effortOf = (model) => (model ? String(model).match(EFFORT_RE)?.[1]?.toLowerCase() ?? null : null);
export function prettyModel(id) {
  if (!id) return null;
  const parts = String(id).toLowerCase().split('-').filter((p) => p && p !== 'tiered');
  const effort = /^(minimal|low|medium|high|xhigh|max)$/.test(parts.at(-1)) ? parts.pop() : null;
  const name = parts.join(' ').replace(/\b(\d+) (\d+)\b/g, '$1.$2').replace(/\S+/g, (w) => (w === 'gpt' || w === 'oss' || /^\d/.test(w) ? w.toUpperCase() : cap(w)));
  return effort ? `${name} · ${effort === 'xhigh' ? 'XHigh' : cap(effort)}` : name;
}
export function decodeBreakdown(blob) {
  try {
    const m = walk(blob, [1, 9, 10]), meta = m && fields(m), bd = meta && first(meta, 3);
    if (!bd) return null;
    const bf = fields(bd), groups = sub(bf, 1).map((g) => ({
      name: text(first(g, 1)), tokens: first(g, 4) || 0,
      top: sub(g, 5).map((k) => ({ name: text(first(k, 1)), tokens: first(k, 3) || 0 })).sort((a, b) => b.tokens - a.tokens).slice(0, 3),
    })).filter((g) => g.name && g.tokens > 0);
    return groups.length ? { used: first(meta, 1) ?? null, max: first(meta, 4) ?? null, total: first(bf, 2) ?? groups.reduce((s, g) => s + g.tokens, 0), groups } : null;
  } catch { return null; }
}

const dbCache = new Map(), projCache = new Map();
function cachedDb(file, queryFn, empty) {
  const m = DatabaseSync ? mtime(file) : -1;
  if (m < 0) return empty();
  const stamp = Math.max(m, mtime(`${file}-wal`)), hit = dbCache.get(file);
  if (hit?.stamp === stamp) return hit.value;
  let db;
  try {
    const value = queryFn(db = new DatabaseSync(file, { readOnly: true }));
    if (value instanceof Map) value._stamp = stamp;
    dbCache.delete(file); dbCache.set(file, { stamp, value });
    if (dbCache.size > 64) dbCache.delete(dbCache.keys().next().value);
    return value;
  } catch { return hit?.value ?? empty(); } finally { try { db?.close(); } catch {} }
}
export const convMeta = (id, dir = CONV_DB_DIR) => cachedDb(join(dir, `${id}.db`), (db) => {
  const row = db.prepare('SELECT data FROM gen_metadata ORDER BY idx DESC LIMIT 1').get();
  return row?.data ? { model: decodeModel(row.data), breakdown: decodeBreakdown(row.data) } : null;
}, () => null);
export const workspaceName = (uri) => (typeof uri === 'string' && uri ? safeDecode(uri.replace(/^file:\/\//, '')).split('/').filter(Boolean).pop() || null : null);
export function loadProjects(dir = PROJECTS_DIR) {
  let files;
  try { files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return new Map(); }
  const stamp = [mtime(dir), ...files.map((f) => `${f}:${mtime(join(dir, f))}`)].join('|');
  if (projCache.get(dir)?.stamp === stamp) return projCache.get(dir).map;
  const map = new Map();
  for (const f of files) try { const j = parseJson(readFileSync(join(dir, f), 'utf8')); if (j?.id && j?.name) map.set(j.id, j.name); } catch {}
  projCache.set(dir, { stamp, map });
  return map;
}

const SUMMARY_COLS = 'conversation_id title status project_id workspace_uris agent_name parent_conversation_id nesting_depth not_fully_idle killed group_id last_modified_time'.split(' ');
export const convSummaries = (dbFile = SUMMARIES_DB) => cachedDb(dbFile, (db) => {
  const cols = new Set(db.prepare('PRAGMA table_info(conversation_summaries)').all().map((c) => c.name));
  const wanted = SUMMARY_COLS.filter((c) => cols.has(c));
  if (!wanted.includes('conversation_id')) return new Map();
  const parents = new Map();
  try { for (const r of db.prepare('SELECT conversation_id, parent_id FROM conversation_parents').all()) if (r.conversation_id && r.parent_id) parents.set(r.conversation_id, r.parent_id); } catch {}
  return new Map(db.prepare(`SELECT ${wanted.join(', ')} FROM conversation_summaries`).all().filter((r) => r.conversation_id).map((r) => {
    const a = parseJson(r.workspace_uris || '');
    return [r.conversation_id, { title: r.title || null, status: r.status || null, projectId: r.project_id || null, workspaceUri: Array.isArray(a) && typeof a[0] === 'string' ? a[0] : null,
      agentName: r.agent_name || null, parentId: r.parent_conversation_id || parents.get(r.conversation_id) || null, nestingDepth: typeof r.nesting_depth === 'number' ? r.nesting_depth : null,
      notFullyIdle: Boolean(r.not_fully_idle), killed: Boolean(r.killed), groupId: r.group_id || null, lastModifiedTime: r.last_modified_time || null }];
  }));
}, () => new Map());
export const resolveProjectName = ({ projectId, workspaceUri } = {}, projectsMap) => (projectId && projectsMap?.get(projectId)) || workspaceName(workspaceUri) || null;
