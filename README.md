# Better View

English | [简体中文](README.zh-CN.md)

A sidebar for Google Antigravity showing what your agents are doing, their progress, and whether anything is stuck—with a full Teamwork run, quota, and context on one screen.

> Unofficial plugin, not affiliated with Google.

<img src="assets/screenshot-en.png" width="380" alt="Better View in the side pane: quota rings, context bar, alerts, checklist, and Teamwork diagram">

## Features

- **Instant startup & event-driven idle.** Lazy-first cold boot + pre-hydrated `open` deliver the first frame in ~30ms even with 160+ historical conversations. Pure MCP async long-poll (`waitMs`, strict `default-src 'none'` CSP) combined with working-set `fs.watch` and macOS recursive FSEvents pushes main-session and subagent updates in ~1–2ms, while suspending periodic timers (0 idle RPC / 0 polling) whenever the panel is closed and all turns are idle. Keyed in-place DOM patching preserves text selection without full redraws.
- **Aurora Glass UI & state-gated Gemini cosmic aura.** Tonal glass cards (`light-dark()`) replace rigid table dividers, with a pure-CSS Gemini nebula and subtle vector starfield that blooms cleanly on active/completion transitions and drops to zero animations (`0 rAF`) when idle, alerting, hidden, or under `prefers-reduced-motion`.
- **Concentric dual quota rings (Outer = Weekly, Inner = 5h).** Shows **Gemini** and **Claude** side-by-side with outer weekly and inner 5h rings, always-visible percentages, and reset-countdown tooltips (Orchestrator aliases merge cleanly into Gemini — no bogus "Shared" pool).
- **Project-tagged active conversation follow & multi-session triage.** Displays `project / title` to tell identically named sessions apart and lets you switch recent sessions from the header `▾` menu. When other sessions alert or wait for a decision, click the banner to inspect or pick from the dropdown, and return with **Back to active** or `Esc` (also backs out of Agent Detail).
- **Context health & cache hit %.** Tracks the active auto-compaction ceiling (`512k`/`256k`, not nominal `1M`) from Antigravity's local SQLite store, segmented by system prompt, tools, and messages, with compaction count and cache hit %.
- **Zero-noise deterministic alerts.** No speculative "looks stuck" or "runaway" heuristics—only host-verified actionable states:

  | Verdict | When |
  |---|---|
  | Decision needed | Agent asked a question (`ask_question`, immediate) |
  | Quota exhausted | Any quota pool reaches 0%, or an active turn stops due to quota exhaustion |
  | Turn stopped with error | Antigravity stopped mid-turn due to a verified error or service restart (causal read barrier + 5s hysteresis) |
  | Service exited | Background service stopped while an agent was working |

  Normal active runs, manual stops, `/compact`, parked `swarm_wait` workers, `TERMINAL_CUSTOM_HOOK`, stale restart notices, killed subagents, and offline/historical sessions produce strictly 0 false alerts.
- **Universal multi-agent topology, archiving & progressive folding.** Built on Antigravity's native host metadata (Hub `trajectoryMetadata`, `.system_generated/subagents/*.json`, and `conversation_summaries.db`), automatically unifying Teamwork, Swarm, `invoke_subagent`, Browser, Workflow, and any future plugin into the same flowchart; 3+ finished ephemeral subagents of the same type fold into a single expandable summary pill, and killed subagents fold into an **Archived** drawer at the bottom.
- **Native macOS Better View notifications & permission probe.** Delivered via a tiny signed `BetterViewNotify.app` (`UNUserNotificationCenter`, never Script Editor) with a read-only startup permission probe (shows a dismissible top hint bar if denied), Better View's app icon, system sound, click-to-focus Antigravity, and foreground DND that automatically exempts after 60s of keyboard/mouse inactivity.
- **Clean activity log.** Steps across all agents, newest first; consecutive reads fold into one row, `update_focus`/`update_steps` meta-tools are filtered out, and file steps open directly in Antigravity's side pane.
- **Bilingual.** Follows Antigravity's language, with a top-right **中/EN** toggle (Option-click to follow Antigravity automatically).

> Zero idle polling and in-place DOM patching keep text selection intact while live steps stream in, so commands and errors are easy to copy.

## Requirements

- macOS (native notifications via `BetterViewNotify.app` / `UNUserNotificationCenter`)
- Antigravity 2.35+ (tested on 2.37.0)
- Node.js 22+ (auto-detected via `PATH`, Homebrew, Volta, nvm; override with `BETTER_VIEW_NODE`)

## Install

```bash
git clone https://github.com/ytsu-ki/better-view.git
cd better-view && sh scripts/install-plugin.sh
```

Validates via `agy plugin validate --strict` (if found) and installs to `~/.gemini/config/plugins/better-view`. Restart Antigravity (or refresh the `better-view_view` MCP server) after installing or updating.

- **Open:** Open side-by-side from the right pane **Plugins → Better View** (or ask the assistant to "Open Better View").
- **Uninstall:** Remove `~/.gemini/config/plugins/better-view` and restart Antigravity.

## Settings

Set via environment variables (under `env` in `mcp.json` / `mcp_config.json` for the plugin):

| Variable | Effect |
|---|---|
| `BETTER_VIEW_NOTIFY` | `0` disables notifications |
| `BETTER_VIEW_NOTIFY_FOREGROUND` | `1` notifies even while Antigravity is frontmost on the focused session |
| `BETTER_VIEW_LANG` | `zh` or `en` (overrides **中/EN** button) |
| `BETTER_VIEW_NODE` | Custom `node` path |
| `BETTER_VIEW_AG_DIR` | Antigravity data dir (default `~/.gemini/antigravity`) |

## Privacy & Data

Read-only toward Antigravity; nothing leaves your machine.

- **Reads:** `~/.gemini/antigravity/brain/` (transcripts, `task.md`), `annotations/` (titles), `conversation_summaries.db` & `conversations/<id>.db` (projects & context breakdown, read-only), and Antigravity's local language server on `127.0.0.1` (status, quota).
- **Writes:** `~/.cache/better-view/` (language, notification lease, stall calibration cache) and `~/Library/Logs/better-view/mcp.log` (start/stop and method names only, no content).

Runs strictly in Antigravity's side pane as a read-only MCP App.

## Development

```bash
npm test
```

Replay stall detection against local transcripts:

```bash
node scripts/replay_stalls.mjs
```

Design notes (in Chinese): [DESIGN.md](DESIGN.md).

## License

[MIT](LICENSE)
