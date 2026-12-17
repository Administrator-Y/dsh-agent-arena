/**
 * Player drivers: the tool definitions an AI player session uses to act, plus
 * the model-facing text those tools return.
 *
 * These definitions contain **no game logic**. They validate shape, delegate
 * the decision to a `submitMove` callback supplied by the platform
 * coordinator, and render the result. That keeps one write path for both the
 * UI and the model: persistence, turn scheduling, and win detection happen in
 * exactly one place (`ArenaEngine.applyMove`).
 */

import { ArenaError, MATCH_STATUS, playerOf } from './match.js'
import {
  composePersona,
  composeTurnPrompt,
  defaultPromptSettings,
  personaValues,
  turnValues,
} from './prompts.js'

/** Tool name an AI player calls to submit a move. */
export const MOVE_TOOL = 'arena_move'

/** Tool name an AI player calls to resign. */
export const RESIGN_TOOL = 'arena_resign'

/**
 * JSON Schema for the move tool's parameters.
 *
 * `ToolDefinition.parameters` is the model-facing JSON Schema itself (the
 * `defineTool` DSL compiles to this same shape), so a hand-built definition
 * must use standard JSON Schema `required: [...]`, not the authoring
 * shorthand `required: true` that would remain verbatim inside `properties`.
 */
export function moveToolParameters() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      from: {
        type: 'string',
        description: 'Origin square in coordinate notation, for example "b2".',
      },
      to: {
        type: 'string',
        description: 'Destination square in coordinate notation, for example "b9".',
      },
    },
    required: ['from', 'to'],
  }
}

/** JSON Schema for the resign tool's parameters. */
export function resignToolParameters() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      reason: { type: 'string', description: 'Optional short reason for resigning.' },
    },
  }
}

/** Model-facing text for an accepted move. */
export function acceptedMoveText({ match, rules, notation, result }) {
  const lines = [`Move ${notation} accepted.`]
  if (result !== null) {
    lines.push('', `The game is over: ${describeResult(result)}. Stop playing; the match is finished.`)
  } else {
    lines.push('', `It is now ${rules.turnOf(match.state) === 'red' ? 'Red' : 'Black'}'s turn. Wait for the next prompt.`)
  }
  return lines.join('\n')
}

/** Model-facing text for a rejected move, including the legal move list. */
export function rejectedMoveText({ verdict, side }) {
  const lines = [`Move rejected: ${verdict.reason}.`]
  if (Array.isArray(verdict.legal) && verdict.legal.length > 0) {
    const shown = verdict.legal.slice(0, 200)
    lines.push('', 'Legal moves from this position:', shown.join(' '))
    if (verdict.legal.length > shown.length) lines.push(`(${verdict.legal.length - shown.length} more omitted)`)
  }
  lines.push('', `It is still ${side === 'red' ? 'Red' : 'Black'}'s turn. Call ${MOVE_TOOL} again with a legal move.`)
  return lines.join('\n')
}

/** One-line English result description. */
export function describeResult(result) {
  if (result === null || result === undefined) return 'in progress'
  if (result.winner === 'draw') {
    const reason = result.reason === 'repetition'
      ? 'threefold repetition'
      : result.reason === 'idle'
        ? 'no capture or pawn move for 60 rounds'
        : result.reason
    return `draw by ${reason}`
  }
  const winner = result.winner === 'red' ? 'Red' : 'Black'
  const reason = result.reason === 'checkmate'
    ? 'checkmate'
    : result.reason === 'stalemate'
      ? 'stalemate (the side to move has no legal move)'
      : result.reason === 'resign'
        ? 'resignation'
        : result.reason
  return `${winner} wins by ${reason}`
}

/**
 * Model-facing text for an attempt to act after the match is already over.
 *
 * This is what a seat gets instead of an unknown-tool error: its tools can still be
 * armed for a moment after the deciding move, and a call has to be told the game
 * ended and how — not merely that the move was rejected.
 */
export function matchOverText(match) {
  const outcome = match?.result === null || match?.result === undefined
    ? 'The match is over.'
    : `The match is over: ${describeResult(match.result)}.`
  return `${outcome} Do not call ${MOVE_TOOL} or ${RESIGN_TOOL} again; reply to the user instead.`
}

/**
 * The move tool an AI player session can call.
 *
 * @param {object} options
 * @param {string} options.side the side this session plays
 * @param {object} options.rules
 * @param {() => object | undefined} options.currentMatch the live match, or undefined when it is gone
 * @param {(move: {from: string, to: string}) => Promise<object>} options.submitMove
 *   the platform's single write path; resolves to a match snapshot or throws
 * @param {(reason: string) => void} [options.onRejected]
 */
export function createMoveTool({ side, rules, currentMatch, submitMove, onRejected }) {
  return {
    name: MOVE_TOOL,
    description:
      `Submit your move in the current ${rules.title.en} match. Call this exactly once per turn with `
      + 'coordinate notation such as {from: "b2", to: "b9"}. A rejected move returns the legal move list.',
    parameters: moveToolParameters(),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          accepted: { type: 'boolean' },
          detail: { type: 'string' },
        },
        required: ['accepted', 'detail'],
      },
      render: (_args, value) => [{ type: 'text', text: value.detail }],
      presentationMeta: (_args, value) => ({ accepted: value.accepted === true, tool: MOVE_TOOL }),
    },
    /**
     * @param {unknown} args
     * @param {object} exec
     */
    execute: async (args, exec) => {
      exec?.signal?.throwIfAborted?.()
      const match = currentMatch()
      if (match === undefined) {
        return { accepted: false, detail: 'The match is no longer running.' }
      }
      // The match ended while this seat was thinking: explain that instead of running
      // a move against a finished board.
      if (match.status !== MATCH_STATUS.active) {
        return { accepted: false, detail: matchOverText(match) }
      }
      const from = String(args?.from ?? '').trim().toLowerCase()
      const to = String(args?.to ?? '').trim().toLowerCase()
      const verdict = checkCoordinates(rules, match, side, from, to)
      if (verdict !== null) {
        onRejected?.(verdict.reason)
        return { accepted: false, detail: rejectedMoveText({ verdict, side }) }
      }
      try {
        // Delegate to the platform: persistence, scheduling and terminal
        // detection all live behind this one call.
        const applied = await submitMove({ from, to })
        return {
          accepted: true,
          detail: acceptedMoveText({
            match: applied.match,
            rules,
            notation: applied.notation,
            result: applied.result,
          }),
        }
      } catch (error) {
        const reason = error instanceof ArenaError ? error.message : String(error)
        const legal = legalMoveText(rules, currentMatch())
        onRejected?.(reason)
        return {
          accepted: false,
          detail: rejectedMoveText({ verdict: { reason, legal }, side }),
        }
      }
    },
  }
}

/**
 * The resign tool an AI player session can call.
 *
 * @param {object} options
 * @param {string} options.side
 * @param {object} options.rules
 * @param {() => object | undefined} options.currentMatch
 * @param {(side: string, reason: string) => Promise<void>} options.submitResign
 */
export function createResignTool({ side, rules, currentMatch, submitResign }) {
  return {
    name: RESIGN_TOOL,
    description: `Resign the current ${rules.title.en} match. Only call this when you have decided not to continue.`,
    parameters: resignToolParameters(),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          resigned: { type: 'boolean' },
          detail: { type: 'string' },
        },
        required: ['resigned', 'detail'],
      },
      render: (_args, value) => [{ type: 'text', text: value.detail }],
      presentationMeta: (_args, value) => ({ resigned: value.resigned === true, tool: RESIGN_TOOL }),
    },
    /**
     * @param {unknown} args
     * @param {object} exec
     */
    execute: async (args, exec) => {
      exec?.signal?.throwIfAborted?.()
      const match = currentMatch()
      if (match === undefined) {
        return { resigned: false, detail: 'There is no active match to resign.' }
      }
      if (match.status !== MATCH_STATUS.active) {
        return { resigned: false, detail: matchOverText(match) }
      }
      const reason = typeof args?.reason === 'string' ? args.reason : ''
      try {
        await submitResign(side, reason)
        return { resigned: true, detail: 'You resigned. The match is over.' }
      } catch (error) {
        return {
          resigned: false,
          detail: `Could not resign: ${error instanceof ArenaError ? error.message : String(error)}`,
        }
      }
    },
  }
}

/** Local coordinate check, so an obviously malformed call never reaches the platform. */
function checkCoordinates(rules, match, side, from, to) {
  if (!/^[a-i][0-9]$/.test(from) || !/^[a-i][0-9]$/.test(to)) {
    return {
      ok: false,
      reason: `"${from}" → "${to}" is not coordinate notation (expected a square like b2)`,
      legal: legalMoveText(rules, match),
    }
  }
  return null
}

/** Every legal move in the current position, as `b2b9` strings. */
export function legalMoveText(rules, match) {
  if (match === undefined) return []
  try {
    return rules.legalMoves(match.state).map((move) => rules.formatMove(match.state, move))
  } catch {
    return []
  }
}

/**
 * Model-facing instruction block for one turn.
 *
 * The wording comes from the user's prompt settings; this function only decides
 * which values the template sees. The protected protocol footer is appended by
 * `composeTurnPrompt`, so a custom template can never remove the instruction
 * that makes a move possible.
 *
 * @param {object} input
 * @param {object} input.match
 * @param {object} input.rules
 * @param {'red'|'black'} input.side
 * @param {object} [input.prompts] normalized prompt settings; defaults to the
 *   built-in Chinese preset when the platform supplied none
 */
export function buildTurnPrompt({ match, rules, side, prompts }) {
  const settings = prompts ?? defaultPromptSettings()
  const participant = playerOf(match, side)
  const values = turnValues({
    match,
    rules,
    side,
    participant,
    moveTool: MOVE_TOOL,
    resignTool: RESIGN_TOOL,
    lang: settings.lang,
  })
  return composeTurnPrompt({ prompts: settings, values })
}

/**
 * Persona text written into a player session's system prompt.
 *
 * Called before the first move exists, so it takes the concrete facts rather
 * than a match with board state.
 */
export function buildPersonaPrompt({ matchId, side, playerName, model, prompts }) {
  const settings = prompts ?? defaultPromptSettings()
  const values = personaValues({
    matchId,
    side,
    moveTool: MOVE_TOOL,
    resignTool: RESIGN_TOOL,
    lang: settings.lang,
  })
  return composePersona({ prompts: settings, values })
}
