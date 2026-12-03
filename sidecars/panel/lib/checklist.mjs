import { lstatSync, readFileSync } from 'node:fs';

const ITEM = /^(\s*)[-*+]\s+\[([ xX/\-~])\]\s+(.+?)\s*$/, MAX_BYTES = 512_000, cache = new Map();
const strip = (s) => s.replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();

export function parseChecklist(md) {
  const items = [...String(md ?? '').matchAll(new RegExp(ITEM, 'gm'))].map(([, indent, mark, text]) => ({
    text: strip(text), state: /[xX]/.test(mark) ? 'done' : mark === ' ' ? 'todo' : 'doing',
    depth: Math.min(3, indent.replace(/\t/g, '  ').length >> 1),
  }));
  const next = !items.some((i) => i.state === 'doing') && items.some((i) => i.state === 'done') && items.find((i) => i.state === 'todo');
  if (next) next.state = 'next';
  return items;
}
export function summarizeItems(items) {
  const list = items.some((i) => !i.depth) ? items.filter((i) => !i.depth) : items;
  return { done: list.filter((i) => i.state === 'done').length, total: list.length };
}
export function lastNote(md) {
  const last = String(md ?? '').split('\n').findLast((l) => /^\s*[-*+]\s+/.test(l) && !ITEM.test(l));
  return last ? strip(last.replace(/^\s*[-*+]\s+(\*\*[^*]+\*\*:?\s*)?/, '')).slice(0, 160) : null;
}
export function readProgress(path) {
  let st;
  try { st = lstatSync(path); } catch { cache.delete(path); return null; }
  if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_BYTES) return cache.delete(path), null;
  const hit = cache.get(path);
  if (hit?.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.value;
  try {
    const md = readFileSync(path, 'utf8'), value = { items: parseChecklist(md), note: lastNote(md), mtimeMs: st.mtimeMs };
    cache.delete(path); cache.set(path, { mtimeMs: st.mtimeMs, size: st.size, value });
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    return value;
  } catch { return hit?.value ?? null; }
}
