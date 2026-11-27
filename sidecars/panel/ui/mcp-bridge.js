// MCP Apps bridge (SEP-1865, Antigravity 2.34+): active when running inside the host's sandboxed frame.
// JSON-RPC 2.0 over postMessage to window.parent:
//   app → host  ui/initialize, ui/notifications/initialized, tools/call, ui/message,
//               ui/update-model-context, com.google.antigravity/toggle-aux-pane
//   host → app  responses, ui/notifications/tool-input, ui/notifications/host-context-changed, pings
(() => {
  if (window.parent === window) return;
  const PROTOCOL = '2026-01-26';
  const POLL_VISIBLE_MS = 400;
  const POLL_HIDDEN_MS = 2000;
  let seq = 0;
  const pending = new Map();
  const send = (msg) => window.parent.postMessage(msg, '*');
  const notify = (method, params = {}) => send({ jsonrpc: '2.0', method, params });
  const request = (method, params = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
    setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} timed out`)); }, timeoutMs);
  });

  // Sync host dark/light theme and sans font without clobbering Better View's Aurora Glass palette.
  function applyContext(ctx) {
    if (!ctx) return;
    const root = document.documentElement;
    if (ctx.theme === 'dark' || ctx.theme === 'light') root.dataset.theme = ctx.theme;
    const font = ctx.styles?.variables?.['--font-sans'];
    if (typeof font === 'string' && font.trim()) root.style.setProperty('--font-sans', font);
  }

  let focusId = null;
  let lastFocusSent = undefined;
  let lastRev = null;
  let pollTimer = null;
  let triggerPoll = null;

  const host = {
    conversationId: null,
    onConversation: null,
    onTick: null,
    capabilities: {},
    canMessage: false,
    canContext: false,
    canOpenFile: true,
  };

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.id != null && !m.method) {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message || 'host error')) : p.resolve(m.result);
      return;
    }
    if (m.method === 'ui/notifications/host-context-changed') applyContext(m.params);
    else if (m.method === 'ui/notifications/tool-input') {
      const conv = m.params?.arguments?.conversationId;
      if (typeof conv === 'string') { host.conversationId = conv; host.onConversation?.(conv); }
    }
    if (m.id != null && m.method) send({ jsonrpc: '2.0', id: m.id, result: {} });
  });

  host.start = async (onState, onError) => {
    try {
      const init = await request('ui/initialize', { protocolVersion: PROTOCOL, appInfo: { name: 'Better View', version: '0.7.0' }, appCapabilities: {} });
      host.capabilities = init?.hostCapabilities || {};
      host.canMessage = !!host.capabilities.message;
      host.canContext = !!host.capabilities.updateModelContext;
      applyContext(init?.hostContext);
      host.onLocale?.(init?.hostContext?.locale);
      notify('ui/notifications/initialized');
    } catch (err) { onError(err); }

    let inFlight = false;
    let repoll = false;
    const poll = async () => {
      if (inFlight) { repoll = true; return; }
      inFlight = true;
      clearTimeout(pollTimer);
      const sentFocus = focusId;
      try {
        const args = {};
        if (sentFocus) args.focusId = sentFocus;
        if (lastRev != null && sentFocus === lastFocusSent) args.sinceRev = lastRev;
        const r = await request('tools/call', { name: 'state', arguments: args });
        const sc = r?.structuredContent;
        if (sc?.unchanged) {
          host.onTick?.(sc.now);
        } else if (sc) {
          lastRev = sc.rev ?? null;
          lastFocusSent = sentFocus;
          onState(sc);
        } else {
          onError(new Error('empty state'));
        }
      } catch (err) { lastRev = null; onError(err); }
      inFlight = false;
      if (repoll) {
        repoll = false;
        poll();
      } else {
        pollTimer = setTimeout(poll, document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
      }
    };
    triggerPoll = () => {
      clearTimeout(pollTimer);
      if (inFlight) { repoll = true; return; }
      poll();
    };
    document.addEventListener?.('visibilitychange', () => { if (!document.hidden) triggerPoll(); });
    window.addEventListener('focus', () => triggerPoll());
    poll();
  };

  host.setFocus = (id) => {
    const next = id || null;
    if (next === focusId) return;
    focusId = next;
    lastRev = null;
    triggerPoll?.();
  };

  host.callTool = (name, args = {}) => request('tools/call', { name, arguments: args });

  host.sendMessage = async (text, { target } = {}) => {
    if (!host.canMessage) throw new Error('message capability unavailable');
    // SEP-1865 (McpUiMessageRequestSchema) requires content to be ContentBlock[]
    const params = { role: 'user', content: [{ type: 'text', text: String(text) }] };
    if (target === 'new') params._meta = { 'com.google.antigravity/message': { target: 'new' } };
    const res = await request('ui/message', params);
    if (res?.isError) throw new Error(res.message || 'host rejected message');
    return res;
  };

  host.updateModelContext = (text) => {
    if (!host.canContext) return Promise.reject(new Error('updateModelContext capability unavailable'));
    return request('ui/update-model-context', { content: text ? [{ type: 'text', text: String(text) }] : [] });
  };

  host.openFile = (absPath) => {
    if (typeof absPath !== 'string' || !absPath.startsWith('/')) return Promise.resolve({ isError: true });
    const uri = 'file://' + absPath.split('/').map(encodeURIComponent).join('/');
    return request('com.google.antigravity/toggle-aux-pane', { tabType: 'fileView', uri }).catch(() => ({ isError: true }));
  };

  window.BV_HOST = host;
})();
