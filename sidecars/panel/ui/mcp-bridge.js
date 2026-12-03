// MCP Apps bridge (SEP-1865, Antigravity 2.34+): zero-CSP async long-poll + pre-hydrated open.
(() => {
  if (window.parent === window) return;
  const LONG_WAIT_MS = 12000, FALLBACK_MS = 1000, MAX_BACKOFF_MS = 15000;
  let seq = 0, focusId = null, lastFocusSent, lastRev = null, pollGen = 0, pollTimer = null, errStreak = 0, okStreak = 0;
  let inFlight = false, dispatching = false, repoll = false, useLongPoll = true, earlyState = null, emitState = null, triggerPoll = null;
  const pending = new Map();
  const send = (msg) => window.parent.postMessage(msg, '*');
  const request = (method, params = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} timed out`)); }, timeoutMs);
    pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
    send({ jsonrpc: '2.0', id, method, params });
  });
  function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') document.documentElement.dataset.theme = ctx.theme;
    const font = ctx.styles?.variables?.['--font-sans'];
    if (typeof font === 'string' && font.trim()) document.documentElement.style.setProperty('--font-sans', font);
  }
  const deliver = (sc) => { dispatching = true; try { emitState?.(sc); } finally { dispatching = false; } };
  function hydrate(sc) {
    if (!sc || focusId || (sc.rev == null && !Array.isArray(sc.runs))) return;
    if (lastRev != null && sc.rev != null && sc.rev <= lastRev) return;
    lastRev = sc.rev ?? null; lastFocusSent = focusId;
    emitState ? deliver(sc) : (earlyState = sc);
  }

  window.addEventListener('message', (e) => {
    const m = e.source === window.parent ? e.data : null;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.id != null && !m.method) {
      const p = pending.get(m.id);
      if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error.message || 'host error')) : p.resolve(m.result); }
      return;
    }
    if (m.method === 'ui/notifications/host-context-changed') applyContext(m.params);
    else if (m.method === 'ui/notifications/tool-result') hydrate(m.params?.structuredContent || m.params?.result?.structuredContent);
    if (m.id != null && m.method) send({ jsonrpc: '2.0', id: m.id, result: {} });
  });

  const host = {
    onLocale: null, onTick: null,
    async start(onState, onError) {
      emitState = onState;
      if (earlyState) { const s = earlyState; earlyState = null; deliver(s); }
      try {
        const init = await request('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'Better View', version: '0.9.2' }, appCapabilities: {} });
        applyContext(init?.hostContext);
        host.onLocale?.(init?.hostContext?.locale);
        send({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
      } catch (err) { onError?.(err); }

      const ok = () => { errStreak = 0; if (!useLongPoll && ++okStreak >= 3) { useLongPoll = true; okStreak = 0; } };
      const poll = async () => {
        clearTimeout(pollTimer); pollTimer = null; if (document.hidden) return;
        const myGen = ++pollGen, sentFocus = focusId, args = {}; inFlight = true;
        if (sentFocus) args.focusId = sentFocus;
        if (lastRev != null && sentFocus === lastFocusSent) { args.sinceRev = lastRev; if (useLongPoll) args.waitMs = LONG_WAIT_MS; }
        const waitMs = args.waitMs || 0, t0 = Date.now(); let r, err;
        try { r = await request('tools/call', { name: 'state', arguments: args }, waitMs + 6000); } catch (e) { err = e; }
        if (myGen !== pollGen) return;
        let delay = FALLBACK_MS; const sc = r?.structuredContent;
        if (err) { lastRev = null; errStreak++; okStreak = 0; if (waitMs > 0) useLongPoll = false; delay = Math.min(MAX_BACKOFF_MS, FALLBACK_MS * (2 ** (errStreak - 1))); onError?.(err); }
        else if (sc?.unchanged) { ok(); if (sc.rev != null) lastRev = sc.rev; host.onTick?.(sc.now); if (useLongPoll && (waitMs === 0 || Date.now() - t0 >= 250)) delay = 0; }
        else if (sc) { ok(); const dup = lastRev != null && sc.rev === lastRev && sentFocus === lastFocusSent; lastRev = sc.rev ?? null; lastFocusSent = sentFocus; if (!dup) deliver(sc); if (useLongPoll) delay = 0; }
        else onError?.(new Error('empty state'));
        inFlight = false; if (document.hidden) return;
        if (repoll) { repoll = false; poll(); } else pollTimer = setTimeout(poll, delay);
      };
      triggerPoll = (force = false) => { clearTimeout(pollTimer); pollTimer = null; if (document.hidden) { pollGen++; inFlight = false; return; } if (dispatching) repoll = true; else if (force || !inFlight) poll(); };
      document.addEventListener?.('visibilitychange', () => { document.hidden ? (clearTimeout(pollTimer), pollTimer = null, pollGen++, inFlight = false) : triggerPoll(true); });
      window.addEventListener('focus', () => triggerPoll(false));
      poll();
    },
    setFocus(id) { const next = id || null; if (next !== focusId) { focusId = next; lastRev = null; triggerPoll?.(true); } },
    callTool: (name, args = {}) => request('tools/call', { name, arguments: args }),
    openFile: (p) => typeof p === 'string' && p.startsWith('/')
      ? request('com.google.antigravity/toggle-aux-pane', { tabType: 'fileView', uri: 'file://' + p.split('/').map(encodeURIComponent).join('/') }).catch(() => ({ isError: true }))
      : Promise.resolve({ isError: true }),
  };
  window.BV_HOST = host;
})();
