import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export const UI_DIR = fileURLToPath(new URL('../ui', import.meta.url));
const cache = new Map(), esc = (s) => s.replace(/<\/script/gi, '<\\/script');
const trim = (s, css) => (css ? s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]+/gm, '').replace(/\n+/g, '\n').replace(/([{};,])\s+/g, '$1').replace(/\s+([{}])/g, '$1') : s.replace(/^[ \t]*\/\/.*$/gm, '').replace(/^[ \t]+/gm, '').replace(/\n+/g, '\n'));
export function inlinePage(opts = {}) {
  const { uiDir = UI_DIR, bridge = true } = typeof opts === 'string' ? { uiDir: opts } : opts || {};
  const files = ['index.html', 'style.css', ...(bridge ? ['mcp-bridge.js'] : []), 'app.js'], key = `${uiDir}|${+!!bridge}`;
  const sig = files.map((f) => statSync(`${uiDir}/${f}`)).map((s) => `${s.mtimeMs}:${s.size}`).join();
  if (cache.get(key)?.sig === sig) return cache.get(key).html;
  const [h, css, ...js] = files.map((f) => readFileSync(`${uiDir}/${f}`, 'utf8'));
  return cache.set(key, { sig, html: h.replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${trim(css, true)}\n</style>`).replace('<script src="app.js" type="module"></script>', () => `${bridge ? `<script>\n${esc(trim(js[0]))}\n</script>\n` : ''}<script type="module">\n${esc(trim(js.at(-1)))}\n</script>`) }).get(key).html;
}
