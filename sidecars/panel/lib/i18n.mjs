import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';

export const PREFS_FILE = process.env.BETTER_VIEW_PREFS || join(homedir(), '.cache', 'better-view', 'prefs.json');
export const LANGS = ['zh', 'en'];
const norm = (s) => (/^zh/i.test(String(s || '')) ? 'zh' : 'en');
let system = null, cache = { file: null, mtimeMs: -1, prefs: {} };

export function systemLang() {
  if (system) return system;
  let first = '';
  if (process.platform === 'darwin') try { first = execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 2000 }).match(/"?([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*)"?/)?.[1] || ''; } catch {}
  return (system = norm(first || process.env.LC_ALL || process.env.LANG || 'en'));
}
export function readPrefs(file = PREFS_FILE) {
  let mtimeMs, prefs = {};
  try { mtimeMs = statSync(file).mtimeMs; } catch { return {}; }
  if (cache.file === file && mtimeMs === cache.mtimeMs) return cache.prefs;
  try { prefs = JSON.parse(readFileSync(file, 'utf8')) || {}; } catch {}
  return (cache = { file, mtimeMs, prefs }).prefs;
}
export function currentLang() {
  const p = process.env.BETTER_VIEW_LANG ? norm(process.env.BETTER_VIEW_LANG) : readPrefs().lang;
  return LANGS.includes(p) ? p : systemLang();
}
export function setLang(lang, file = PREFS_FILE) {
  const { lang: _prev, ...rest } = readPrefs(file);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(LANGS.includes(lang) ? { ...rest, lang } : rest, null, 2), { mode: 0o600 });
  cache.mtimeMs = -1;
  return currentLang();
}
export const tr = (zh, en) => (currentLang() === 'en' ? en : zh);
export const fmtMs = (ms, s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60)) =>
  (s < 60 ? tr(`${s} 秒`, `${s}s`) : m < 60 ? tr(`${m} 分 ${s % 60} 秒`, `${m}m ${s % 60}s`) : tr(`${Math.floor(m / 60)} 小时 ${m % 60} 分`, `${Math.floor(m / 60)}h ${m % 60}m`));
