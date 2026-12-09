# Agent Arena

An extensible board-game arena for DeepSeek Harness. Every AI player is a real,
persistent DSH session: it appears in the workspace sidebar like any other
conversation, keeps its own model and reasoning history for the whole match,
and can be opened and read while it plays.

The first release ships Chinese chess (象棋). The rule engine and the
coordinator talk to a generic game interface, so another game (五子棋 and so on)
is one rules module plus one renderer entry.

## What you get

- **A draggable floating board.** Served from the page, not an iframe, so it
  inherits the host theme, light/dark switching and locale. Drag it by its title
  bar; it remembers where you put it. No backdrop: your conversation stays
  fully usable underneath. Collapse it to a small pill, or expand it to a
  fullscreen spectator view. Nothing is written to your session log.
- **AI vs AI.** Pick a model for Red and a different model for Black. Both play
  autonomously; you watch.
- **Human vs AI.** You move by clicking two squares; the session answers.
- **A player monitor.** Each seat shows its side, kind, live status, the exact
  provider/model in use, and a link that jumps straight to that session.
- **Match history and results.** Moves are listed, and checkmate, stalemate,
  threefold repetition, the 60-round idle rule and resignation all end a match
  with a stated reason.

## How a match works

1. You create a match in the floating window and choose a model for each AI seat
   from the models this deployment can currently route.
2. The arena creates one **persistent session per AI seat**, attached to your
   current workspace, and pins that seat's provider/model before its first turn.
3. The arena wakes the side to move with the position. The session answers by
   calling its own `arena_move` tool.
4. Every move — a click or a tool call — is validated by the rule engine in one
   place. An illegal move comes back to the model with the full legal move list,
   so a confused model can correct itself instead of losing its turn.
5. Match state is owned by the arena, not by a session, so it survives restarts
   and never pollutes a player's transcript.

## Good to know

- A match still running when the Host restarts is marked *aborted* rather than
  silently resumed; start a new one. Finished matches stay in the list until you
  remove them.
- AI seats inherit your workspace directory. Each one is a normal session, so it
  consumes tokens exactly as any other conversation does.
- The arena API is served from the page's own origin and requires the same
  authenticated, same-origin request as the rest of the Web GUI.
- Only Chinese chess ships today. The board renders what the coordinator
  publishes, so supporting a new game means adding its rules module rather than
  changing the platform.
