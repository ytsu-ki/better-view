#!/bin/sh
cd "$(dirname "$0")" || exit 1
v_ok() { case "$1" in v2[2-9].*|v[3-9][0-9].*|*/node/2[2-9].*|*/node/[3-9][0-9].*|*/v2[2-9].*|*/v[3-9][0-9].*) return 0;; esac; return 1; }
ok() { [ -x "${1:-}" ] && { v_ok "$(readlink "$1" 2>/dev/null || echo "$1")" || v_ok "$("$1" -v 2>/dev/null)"; }; }
for n in "${BETTER_VIEW_NODE:-}" "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node"; do
  ok "$n" && exec "$n" server.mjs
done
for d in "$HOME"/.nvm/versions/node/v*; do ok "$d/bin/node" && exec "$d/bin/node" server.mjs; done
echo "[better-view-mcp] Node >=22 not found; set BETTER_VIEW_NODE in mcp.json env" >&2; exit 127
