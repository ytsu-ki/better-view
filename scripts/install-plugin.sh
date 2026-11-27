#!/bin/sh
# Installs/updates Better View as an Antigravity MCP App plugin in ~/.gemini/config/plugins/better-view.
# Usage: scripts/install-plugin.sh            stage, validate with `agy plugin validate --strict`, then install
#        scripts/install-plugin.sh --check    stage and validate only
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$HOME/.gemini/config/plugins/better-view"
STAGE="$ROOT/build/plugin/better-view"
AGY="${AGY:-}"
for c in "$AGY" "$(command -v agy 2>/dev/null || true)" /Applications/Antigravity.app/Contents/Helpers/agy /Applications/Antigravity.app/Contents/Resources/bin/agy /Applications/Gemini.app/Contents/Helpers/agy; do
  if [ -n "$c" ] && [ -x "$c" ]; then AGY="$c"; break; fi
done

rm -rf "$STAGE"
mkdir -p "$STAGE/sidecars/panel" "$STAGE/mcp" "$STAGE/hooks"
cp "$ROOT/plugin.json" "$ROOT/LICENSE" "$ROOT/hooks.json" "$STAGE/"
cp -R "$ROOT/assets" "$STAGE/"
# Shared library & UI used by the MCP App (no sidecar.json — avoids launching a duplicate background process).
for f in lib ui; do cp -R "$ROOT/sidecars/panel/$f" "$STAGE/sidecars/panel/"; done
cp "$ROOT/mcp/server.mjs" "$ROOT/mcp/run.sh" "$STAGE/mcp/"
chmod +x "$STAGE/mcp/run.sh"
cp "$ROOT/hooks/session-start.sh" "$STAGE/hooks/"
chmod +x "$STAGE/hooks/session-start.sh"
# Both configs: mcp.json under Agent Plugins spec, mcp_config.json for native loading.
cp "$ROOT/mcp.json" "$ROOT/mcp_config.json" "$STAGE/"
# Native macOS notification helper with Better View's own app icon (falls back cleanly if swiftc absent).
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/plugin.json")
if [ -x "$ROOT/scripts/build-notifier.sh" ]; then
  mkdir -p "$STAGE/bin"
  sh "$ROOT/scripts/build-notifier.sh" "$STAGE/bin/BetterViewNotify.app" "$VER" || true
fi

if [ -n "$AGY" ]; then
  "$AGY" plugin validate "$STAGE" --strict
else
  echo "找不到 agy，跳过校验" >&2
fi
[ "${1:-}" = "--check" ] && exit 0

mkdir -p "$DEST"
# Replace plugin files; preserve host-managed logs/ and data/
rsync -a --delete --exclude logs/ --exclude data/ "$STAGE/" "$DEST/"
echo "已更新插件：${DEST}（版本 $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/plugin.json")）"
