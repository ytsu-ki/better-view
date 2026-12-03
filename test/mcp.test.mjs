import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { handle, TOOLS, APP_URI, appHtml } from '../mcp/server.mjs';

const ctx = { state: (opts) => ({ runs: [], teams: [], focusRequested: opts?.focusId ?? null }), html: () => '<html></html>' };

test('MCP: open declares aux_pane entrypoint; state, set_language & open_notify_settings are app-only and stripped of copy_compact', () => {
  assert.deepEqual(TOOLS.map((t) => t.name), ['open', 'set_language', 'state', 'open_notify_settings']);
  const open = TOOLS.find((t) => t.name === 'open');
  assert.equal(open._meta.ui.resourceUri, APP_URI);
  assert.ok(APP_URI.startsWith('ui://'), 'hosts drop UI metadata unless the URI is ui://');
  assert.deepEqual(open._meta['com.google.antigravity/ui'].entrypoints.map((e) => e.type), ['aux_pane']);
  assert.deepEqual(open.inputSchema.required, undefined, 'entrypoint launches call with {}');
  const st = TOOLS.find((t) => t.name === 'state');
  assert.deepEqual(st._meta.ui.visibility, ['app']);
  assert.equal(st.inputSchema.properties.focusId.type, 'string');
});

test('MCP: protocol answers', () => {
  assert.equal(handle('initialize', { protocolVersion: '2025-06-18' }, ctx).capabilities.resources.listChanged, false);
  assert.deepEqual(handle('tools/call', { name: 'state', arguments: { focusId: 'abc' } }, ctx).structuredContent, { runs: [], teams: [], focusRequested: 'abc' });
  assert.equal(handle('tools/call', { name: 'open', arguments: {} }, ctx).structuredContent.opened, true);
  assert.throws(() => handle('tools/call', { name: 'copy_compact', arguments: {} }, ctx), (e) => e.code === -32602);
  const r = handle('resources/read', { uri: APP_URI }, ctx).contents[0];
  assert.equal(r.mimeType, 'text/html;profile=mcp-app');
  assert.throws(() => handle('resources/read', { uri: 'ui://other' }, ctx), (e) => e.code === -32602);
  assert.throws(() => handle('nope', {}, ctx), (e) => e.code === -32601);
});

test('MCP: the app is one self-contained document with read-only MCP Apps bridge', () => {
  const html = appHtml();
  assert.ok(html.length < 10 * 1024 * 1024);
  assert.doesNotMatch(html, /<link[^>]+stylesheet|<script[^>]+src=/, 'no external stylesheet or script');
  assert.match(html, /window\.BV_HOST = host/);
  assert.match(html, /com\.google\.antigravity\/toggle-aux-pane/);
  assert.doesNotMatch(html, /ui\/message|ui\/update-model-context|copy_compact/, 'removed write/hack actions stay absent');
  assert.equal((html.match(/<\/script>/g) || []).length, 2, 'inlined code cannot close its own script tag');

  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 2, 'expected bridge and app inline scripts');
  scripts.forEach((code, i) => {
    new Script(code.replace(/<\\\/script/gi, '</script'), { filename: `inline-script-${i}.js` });
  });

  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const usedIds = [...scripts[1].matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(usedIds)].filter((id) => !htmlIds.has(id)), [], 'all $() IDs exist in HTML');
});
