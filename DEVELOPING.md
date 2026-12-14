# Agent Arena — development notes

Working notes for maintaining `dsh-agent-arena`. Not shipped to users; the user-facing
document is `docs/DETAIL.md`.

## Layering

```
lib/rules/board.js      generic Rules contract + notation helpers (no deps)
lib/rules/xiangqi.js    Chinese chess: legality, terminal results, text board
lib/match.js            Match state machine: one validated write path (playMove)
lib/players.js          Tool definitions + model-facing prompts (no game logic)
lib/engine.js           Coordinator: turn scheduling, AI wake, persistence
lib/store.js            Atomic JSON document under $DSH_HOME/arena
index.js                DSH Host plugin: sessions, tools, HTTP API
client.js               Floating window: shell.overlay + board + monitor
```

The split exists so the rules and the coordinator can be tested with no
Harness running. `test:rules`, `test:coordinator`, `test:engine` and
`test:host` do exactly that.

## The one write path

Every accepted move goes through `ArenaEngine.applyMove`. The AI tool calls
`hooks.submitMove`, which calls `engine.submitAiMove`, which calls `applyMove`.
The UI calls `POST /dsh-arena/api/move` → `engine.humanMove` → `applyMove`.
Persistence, scheduling of the next turn, tool disposal and terminal detection
therefore happen in exactly one place. A tool that mutates match state itself
is a bug: an earlier version did, and the second player was never scheduled.

## Player sessions

`sessionController.create()` makes a real, persisted, workspace-attached
session — it shows up in the sidebar like any other conversation. The model is
pinned with `agent.model.select()` before the first turn, because
`agentOptions` is only a fallback that follows later default changes.

Turns are driven with `sessionController.prompt()` (the GUI's own admission
path, which resumes a cold session and throws a structured error) rather than
`agent.followup()` directly. The research note in `notes/host-apis.md`
documents why the direct call is fragile here.

An AI player's tools are registered on `agent.ctx`, so they are scoped to that
one session and unwind when it is disposed. `arena_move` and `arena_resign`
exist only for the side that session plays.

## What "moved" means

The authoritative signal is the match itself: `driveAiTurn` records
`state.ply` and `state.turn` before waking a session and checks them after.
Durable `turn/end` events settle the wait, but they are not trusted to decide
whether a move happened — a session can end its turn without calling the tool,
and an event listener can miss or lag.

## Verification

```sh
# everything: rules, coordinator, engine, host plugin, tool schemas, client render
node lib/run-tests.mjs
```

On Windows Desktop, `node` from PATH is fine for these — they touch only the
plugin's own sources. The schema suite loads the installed `dsh-tools` build
and skips itself when the ASAR is not readable.

`lib/host.selftest.mjs` stubs Cordis with a fake `ctx` (routes, effects,
sessionController, agents, workspaces) and asserts the HTTP contract, player
session creation, model pinning, tool arming, prompt-signal contract and a full
AI-vs-AI exchange.

`lib/render-check.mjs` evaluates `client.js` with a stub React and walks the
element tree, once with a modern history and once with a legacy entry that has
no `from`/`to`. That legacy case is real: it blanked the whole floating window
in the field, because `markStyle(undefined)` threw and the slot crashed.

## Client bundle reloading — the gotcha that cost a cycle

**A page refresh does not deliver new client code.** `dsh-hmr` watches plugin
*sources* only; it never rebuilds a browser bundle. `clientModules.rebuilt()`
publishes a new bundle revision, and it is reached from an entry restart, not
from a file change on disk. Consequence: editing `client.js` does nothing in a
running window, refreshes included — the entry must restart (restart DSH).

Host-side changes (`index.js`, `lib/*`) load with the module, so they need a
restart too. Plan changes accordingly instead of debugging a stale bundle: if a
client change appears to have no effect, confirm it is not a stale bundle before
touching the code again.

## Debugging a live match

The plugin writes `$DSH_HOME/arena/trace.log` (bounded to 512 KiB) recording
session creation, model pinning, prompt admission, failures, and `turn/end`
events. It is the fastest way to see why a seat stopped.

Prompt admission is the fragile step: `sessionController.prompt(request, signal)`
reads the signal before anything else, so a missing `AbortSignal` throws
immediately and the turn never starts. When a seat sits at "thinking" forever,
read the trace first — `prompt FAILED` names the reason.

`lib/inspect-session.mjs <sessionId…>` decompresses a player's session log
(multi-frame zstd) and prints its event counts, which confirms whether real
turns ran: `turn/start` above zero means the session is past blank and will
appear in the sidebar.

## Model-facing tool schemas

`tools.register()` validates both `parameters` and `output.schema` with
`assertSupportedJsonSchema` **at registration time**. Two ways to get this
wrong:

- Writing the `defineTool` authoring shorthand (`{ type: 'string', required: true }`)
  into a hand-built `ToolDefinition`. `parameters` and `output.schema` are plain
  JSON Schema: use `required: ['field']`, never a per-property `required: true`.
- Publishing an unsupported keyword. The subset is `type`/`oneOf`/`properties`/
  `required`/`additionalProperties`/`items`/`enum`/`const` plus annotations.

A rejected schema throws while arming, so `armTools()` must sit inside the
guarded region of `driveAiTurn` — otherwise the seat stalls at "thinking" with
no error anywhere. `lib/validate-schemas.mjs` runs the real validator.

## State ownership

Match state lives in `$DSH_HOME/arena/matches.json`, written through a temp file
+ rename (retried briefly: Windows refuses a rename while another handle holds
the target). Nothing is appended to a player's session log: a match spans two
sessions, outlives either one, and must not appear in a transcript.

A match still `active`/`pending` at startup is parked as `aborted` with an
explanation, because the pending AI turn cannot be resumed safely.

## Adding a game

1. Add `lib/rules/<game>.js` exporting the `Rules` object described in
   `lib/rules/board.js`.
2. Register it in `index.js` (`rulesById`).
3. Render it in `client.js` — `Board` draws a 9×10 grid and reads the generic
   `board` array from the snapshot; a differently shaped game needs its own
   renderer keyed by `gameId`.
4. Add a suite under `lib/` and keep the existing ones green.
