// Better View MCP App server: stdio JSON-RPC 2.0, lazy-first boot, pre-hydrated open, async long-poll state.
import { readFileSync, appendFileSync, mkdirSync, statSync, renameSync, chmodSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { Store } from '../sidecars/panel/lib/store.mjs';
import { inlinePage } from '../sidecars/panel/lib/page.mjs';
import { attachNotifier, openNotifySettings, checkNotifyAuth } from '../sidecars/panel/lib/notify.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')).version;
export const APP_URI = 'ui://better-view/panel.html';
const APP_MIME = 'text/html;profile=mcp-app', APP_META = { ui: { resourceUri: APP_URI, visibility: ['app'] } };
const LOG_FILE = process.env.BETTER_VIEW_MCP_LOG ?? join(homedir(), 'Library', 'Logs', 'better-view', 'mcp.log');
export const appHtml = (uiDir) => inlinePage(uiDir);
export const TOOLS = [
  { name: 'open', title: 'Better View',
    description: 'Opens the Better View side panel (concentric weekly/5h quota rings, context breakdown, actionable alerts, and universal multi-agent topology).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: { ui: { resourceUri: APP_URI }, 'ui/resourceUri': APP_URI, 'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'Better View' }] } } },
  { name: 'set_language', title: 'Better View language', _meta: APP_META,
    description: "Internal to the Better View panel UI (its 中/EN switch): sets the panel's display language to 'zh', 'en' or 'auto'. Do not call this from the assistant.",
    inputSchema: { type: 'object', properties: { lang: { type: 'string', enum: ['zh', 'en', 'auto'] } }, required: ['lang'], additionalProperties: false } },
  { name: 'state', title: 'Better View state', _meta: APP_META,
    description: 'Internal data feed of the Better View panel UI, polled by the panel itself. Never call this from the assistant. To open the panel, use the open tool.',
    inputSchema: { type: 'object', properties: { focusId: { type: 'string' }, sinceRev: { type: 'number' }, waitMs: { type: 'number' } }, additionalProperties: false } },
  { name: 'open_notify_settings', title: 'Better View notification settings', _meta: APP_META, description: 'Internal to the Better View panel UI: opens macOS Notification Settings for Better View. Do not call from the assistant.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
];
const STATIC = { ping: {}, 'tools/list': { tools: TOOLS }, 'resources/templates/list': { resourceTemplates: [] }, 'resources/list': { resources: [{ uri: APP_URI, name: 'Better View', mimeType: APP_MIME }] } };
const ok = (text, structuredContent) => ({ content: [{ type: 'text', text }], structuredContent });
function log(...a) {
  const line = `${new Date().toISOString()} [${process.pid}] ${a.join(' ')}\n`;
  process.stderr.write(`[better-view-mcp] ${line}`);
  if (!LOG_FILE || LOG_FILE === '0') return;
  try {
    mkdirSync(dirname(LOG_FILE), { recursive: true, mode: 0o700 });
    try { if (statSync(LOG_FILE).size > 1_000_000) renameSync(LOG_FILE, `${LOG_FILE}.1`); } catch {}
    appendFileSync(LOG_FILE, line, { mode: 0o600 });
  } catch {}
}
function tightenStateFiles() {
  const logDir = dirname(LOG_FILE), cacheDir = join(homedir(), '.cache', 'better-view');
  for (const d of [logDir, cacheDir]) { try { chmodSync(d, 0o700); } catch {} try { for (const f of readdirSync(d)) { const p = join(d, f); /^(calib|models)\.json$|^(app|server)\.log$/.test(f) ? rmSync(p, { force: true }) : chmodSync(p, 0o600); } } catch {} }
}

export function handle(method, params, ctx) {
  if (method === 'initialize') return { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false }, resources: { listChanged: false } }, serverInfo: { name: 'better-view', title: 'Better View', version: VERSION } };
  if (method in STATIC) return STATIC[method];
  if (method === 'resources/read') {
    if (params?.uri !== APP_URI) throw { code: -32602, message: `unknown resource: ${params?.uri}` };
    return { contents: [{ uri: APP_URI, mimeType: APP_MIME, text: ctx.html(), _meta: { ui: { prefersBorder: false } } }] };
  }
  if (method !== 'tools/call') throw { code: -32601, message: `method not found: ${method}` };
  const name = params?.name, a = params?.arguments || {};
  if (name === 'open') return ok('Better View panel opened.', { ...(ctx.state?.({}) || {}), opened: true });
  if (name === 'set_language') { const lang = ctx.setLang(a.lang); return ok(`Better View language: ${lang}`, { lang }); }
  if (name === 'open_notify_settings') return ok('Opened notification settings.', { ok: !!ctx.openNotifySettings?.() });
  if (name === 'state') {
    const o = { focusId: typeof a.focusId === 'string' && a.focusId ? a.focusId : null, sinceRev: typeof a.sinceRev === 'number' ? a.sinceRev : null };
    const waitMs = typeof a.waitMs === 'number' && a.waitMs > 0 ? Math.min(15_000, Math.floor(a.waitMs)) : 0;
    return waitMs && ctx.waitState ? ctx.waitState({ ...o, waitMs }).then((sc) => ok('Better View panel state.', sc)) : ok('Better View panel state.', ctx.state(o));
  }
  throw { code: -32602, message: `unknown tool: ${name}` };
}

function main() {
  if (LOG_FILE && LOG_FILE !== '0' && LOG_FILE === join(homedir(), 'Library', 'Logs', 'better-view', 'mcp.log')) tightenStateFiles();
  const store = new Store(), ensure = () => { if (!store.started) store.start(); };
  attachNotifier(store, { log: (a) => log(`alert ${a.level} ${String(a.id || '').slice(0, 8)}`.trim()), diag: (m) => log(m) });
  let recheckUntil = 0, lastRecheck = 0;
  const maybeRecheck = () => { const t = Date.now(); if (t < recheckUntil && t - lastRecheck > 1500 && !store.notifyHealth?.ok) { lastRecheck = t; checkNotifyAuth().then((r) => { store.setNotifyHealth(r); if (r?.ok) recheckUntil = 0; }).catch(() => {}); } };
  const ctx = { state: (o) => (ensure(), maybeRecheck(), store.state(o)), waitState: (o) => (ensure(), maybeRecheck(), store.waitState(o)), html: () => appHtml(), setLang: (l) => (ensure(), store.setLang(l)), openNotifySettings: () => (recheckUntil = Date.now() + 120_000, openNotifySettings()) };
  const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
  const err = (id, e) => out({ jsonrpc: '2.0', id, error: { code: e.code ?? -32603, message: e.message ?? String(e) } });
  let stateLogged = false;
  const rl = createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return;
    let msg; try { msg = JSON.parse(line); } catch { return err(null, { code: -32700, message: 'parse error' }); }
    if (msg.id == null) return log(`notify ${msg.method}`);
    if (msg.method !== 'tools/call' || msg.params?.name !== 'state') log(`${msg.method} ${msg.params?.name || msg.params?.uri || ''}`.trim());
    else if (!stateLogged) { stateLogged = true; log('tools/call state (first; later polls not logged)'); }
    try {
      const r = handle(msg.method, msg.params, ctx);
      r?.then ? r.then((result) => out({ jsonrpc: '2.0', id: msg.id, result }), (e) => err(msg.id, e)) : out({ jsonrpc: '2.0', id: msg.id, result: r });
    } catch (e) { err(msg.id, e); }
  });
  const boot = setTimeout(ensure, 50); boot.unref?.();
  rl.on('close', () => { clearTimeout(boot); log('stdin closed, exiting'); store.stop(); process.stdout.write('', () => process.exit(0)); });
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { log(`${s}, exiting`); store.stop(); process.exit(0); });
  process.on('uncaughtException', (e) => { log(`uncaught: ${e?.stack || e}`); process.exit(1); });
  log(`v${VERSION} ready`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
