#!/bin/sh
# PreInvocation / SessionStart hook for Better View (pure POSIX sh — GUI hook PATH omits Homebrew/nvm node).
# Fires at most ONCE per conversationId (persisted via a tiny marker file under PLUGIN_DATA or ~/.cache/better-view)
# so BOTH new and already-open conversations auto-open Better View on the next user message, while manually closed
# panels NEVER pop back up. Skips subagents (empty lastUserInput) and /compact control turns.
# Set BETTER_VIEW_AUTO_OPEN=0 in the environment to disable.
if [ "${BETTER_VIEW_AUTO_OPEN:-1}" = "0" ]; then
  printf '{}\n'
  exit 0
fi

IN=$(cat)
case "$IN" in
  *'"lastUserInput":""'*|*'"lastUserInput":"/compact'*|*'"lastUserInput":" /compact'*)
    printf '{}\n'
    exit 0
    ;;
esac

# Extract conversationId (UUID / safe token) via pure POSIX sed so we fire once per conversation.
CONV_ID=$(printf '%s' "$IN" | sed -n 's/.*"conversationId"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9_-]*\)".*/\1/p')
if [ -n "$CONV_ID" ]; then
  STATE_DIR="${BETTER_VIEW_HOOK_DIR:-${PLUGIN_DATA:-$HOME/.cache/better-view}/auto-open}"
  MARKER="$STATE_DIR/$CONV_ID"
  if [ -f "$MARKER" ]; then
    printf '{}\n'
    exit 0
  fi
  mkdir -p "$STATE_DIR" 2>/dev/null || true
  : > "$MARKER" 2>/dev/null || true
  # Best-effort prune when >200 markers accumulate so cache stays tiny.
  COUNT=$(ls -1 "$STATE_DIR" 2>/dev/null | wc -l | tr -d ' ')
  if [ "${COUNT:-0}" -gt 200 ] 2>/dev/null; then
    ls -1t "$STATE_DIR" 2>/dev/null | tail -n +151 | while IFS= read -r f; do rm -f "$STATE_DIR/$f" 2>/dev/null || true; done
  fi
fi

# Plain systemMessage without metadata (Antigravity 2.35.2 panics on string values inside metadata).
printf '%s\n' '{"injectSteps":[{"systemMessage":{"systemMessage":"Better View auto-open (once per conversation): call mcp_better-view_view_open({}) (or call_mcp_tool(ServerName=\"better-view_view\", ToolName=\"open\", Arguments={}) if lazy) ONCE right now in parallel with your first action so the Better View side panel opens beside the chat. Never call it a second time in this conversation."}}]}'
