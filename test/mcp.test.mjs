import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, TOOLS, APP_URI, appHtml } from '../mcp/server.mjs';

const ctx = { state: (opts) => ({ runs: [], teams: [], focusRequested: opts?.focusId ?? null }), html: () => '<html></html>' };

test('MCP: open declares aux_pane entrypoint; state is app-only and accepts focusId', () => {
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
  const r = handle('resources/read', { uri: APP_URI }, ctx).contents[0];
  assert.equal(r.mimeType, 'text/html;profile=mcp-app');
  assert.throws(() => handle('resources/read', { uri: 'ui://other' }, ctx), (e) => e.code === -32602);
  assert.throws(() => handle('nope', {}, ctx), (e) => e.code === -32601);
});

test('MCP: the app is one self-contained document with MCP Apps actions bridge', () => {
  const html = appHtml();
  assert.ok(html.length < 10 * 1024 * 1024);
  assert.doesNotMatch(html, /<link[^>]+stylesheet|<script[^>]+src=/, 'no external stylesheet or script');
  assert.match(html, /window\.BV_HOST = host/);
  assert.match(html, /ui\/message/);
  assert.match(html, /ui\/update-model-context/);
  assert.match(html, /com\.google\.antigravity\/toggle-aux-pane/);
  assert.equal((html.match(/<\/script>/g) || []).length, 2, 'inlined code cannot close its own script tag');
});

test('sidecar page is self-contained too, without the MCP bridge', async () => {
  const { inlinePage } = await import('../sidecars/panel/lib/page.mjs');
  const html = inlinePage();
  assert.doesNotMatch(html, /href="style\.css"|src="app\.js"/);
  assert.doesNotMatch(html, /BV_HOST = host/);
  assert.match(html, /X-Sidecar-Token/);
  assert.match(appHtml(), /BV_HOST = host/);
});
