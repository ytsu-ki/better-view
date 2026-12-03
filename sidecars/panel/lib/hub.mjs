import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const SERVICE = 'exa.language_server_pb.LanguageServerService';
export const AG_DIR = process.env.BETTER_VIEW_AG_DIR || join(homedir(), '.gemini', 'antigravity');
export const isAlive = (pid) => { const n = Number(pid); if (!Number.isInteger(n) || n <= 0) return false; try { process.kill(n, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const loopbackBase = (raw) => { try { const u = new URL(/^https?:\/\//.test(raw) ? raw : `http://${raw}`); return /^(127\.0\.0\.1|localhost|\[::1\]|::1)$/.test(u.hostname) && (u.protocol === 'http:' || u.protocol === 'https:') ? u.origin : null; } catch { return null; } };

export function findEndpoint({ dir, ppid = process.ppid, alive = isAlive } = {}) {
  if (process.env.BETTER_VIEW_NO_HUB) return null;
  const { ANTIGRAVITY_LS_ADDRESS: ls, ANTIGRAVITY_CSRF_TOKEN: csrf } = process.env;
  if (dir === undefined && ls && csrf) { const base = loopbackBase(ls); return base ? { name: 'sidecar-env', base, csrf } : null; }
  const scanDir = dir ?? join(AG_DIR, 'daemon');
  try {
    const d = readdirSync(scanDir).filter((f) => /^hub_\d+\.json$/.test(f)).flatMap((f) => {
      try {
        const p = join(scanDir, f), h = JSON.parse(readFileSync(p, 'utf8'));
        const port = Number(h.httpPort);
        return alive(h.pid) && typeof h.httpPort === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535 && typeof h.csrfToken === 'string' && h.csrfToken ? [{ h, m: statSync(p).mtimeMs }] : [];
      } catch { return []; }
    }).sort((a, b) => (Number(b.h.pid) === ppid) - (Number(a.h.pid) === ppid) || b.m - a.m)[0]?.h;
    return d ? { name: `hub:${d.pid}`, pid: Number(d.pid), base: `http://127.0.0.1:${d.httpPort}`, csrf: d.csrfToken, lsVersion: d.lsVersion } : null;
  } catch { return null; }
}
export async function unary(ep, method, body = {}, timeoutMs = 8000) {
  const res = await fetch(`${ep.base}/${SERVICE}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-codeium-csrf-token': ep.csrf }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const json = await res.json().catch(() => undefined);
  if (!res.ok) throw Object.assign(new Error(json?.message || `HTTP ${res.status}`), { status: res.status, code: json?.code });
  return json ?? {};
}
export function findAll(obj, key, out = [], depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 12) return out;
  if (!Array.isArray(obj) && key in obj) out.push(obj);
  for (const v of Array.isArray(obj) ? obj : Object.values(obj)) findAll(v, key, out, depth + 1);
  return out;
}
