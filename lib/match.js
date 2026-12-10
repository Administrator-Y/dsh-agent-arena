/**
 * Platform coordinator: owns Match state, whose turn it is, and what a
 * validated move does to that state.
 *
 * This module is deliberately free of DSH imports: it receives a rules module
 * and a set of driver callbacks (how to wake a player), so the same logic can
 * be exercised by a test harness with scripted players.
 *
 * Layering:
 *   rules/*      legality and terminal results only
 *   match.js     this file: Match lifecycle, turn order, move validation
 *   players.js   how a participant is driven (human UI or AI session)
 *   service.js   DSH wiring: sessions, tools, HTTP API
 *
 * Match status:
 *   pending   created, players binding, not yet started
 *   active    waiting for or applying moves
 *   finished  terminal result recorded
 *   aborted   cancelled by a user
 */

import { RuleError } from './rules/board.js'

/** Lifecycle states a match can be in. */
export const MATCH_STATUS = {
  pending: 'pending',
  active: 'active',
  finished: 'finished',
  aborted: 'aborted',
}

let counter = 0

/** Monotonic-enough id for a match, stable across restarts within one process. */
export function createMatchId() {
  counter += 1
  const stamp = Date.now().toString(36)
  return `m${stamp}${counter.toString(36)}`
}

/**
 * @typedef {object} Participant
 * @property {'red'|'black'} side
 * @property {'human'|'ai'} kind
 * @property {string} name
 * @property {string|null} sessionId   AI participant's persistent session
 * @property {{provider:string,model:string}|null} model
 * @property {string} status           idle | thinking | moved | error
 * @property {string|null} lastError
 */

/**
 * @typedef {object} Match
 * @property {string} id
 * @property {string} gameId
 * @property {string} status
 * @property {object} state          rules state, opaque to the coordinator
 * @property {Participant[]} players
 * @property {{seq:number, side:string, move:object, text:string, at:number}[]} history
 * @property {{winner:string, reason:string}|null} result
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {string|null} lastError
 */

/**
 * Build one match around a rules module.
 * @param {object} options
 * @param {object} options.rules
 * @param {Participant[]} options.players two participants, one per side
 * @param {() => number} [options.now]
 * @returns {Match} fresh match in `pending`
 */
export function createMatch({ rules, players, now = Date.now }) {
  const time = now()
  return {
    id: createMatchId(),
    gameId: rules.id,
    status: MATCH_STATUS.pending,
    state: rules.createInitialState(),
    players: players.map((player) => ({
      side: player.side,
      kind: player.kind,
      name: player.name,
      sessionId: player.sessionId ?? null,
      model: player.model ?? null,
      status: 'idle',
      lastError: null,
    })),
    history: [],
    result: null,
    createdAt: time,
    updatedAt: time,
    lastError: null,
  }
}

/** Participants keyed by side. */
export function playerOf(match, side) {
  return match.players.find((player) => player.side === side)
}

/** The participant whose turn it is. */
export function currentPlayer(match) {
  if (match.status !== MATCH_STATUS.active) return null
  return playerOf(match, match.state.turn) ?? null
}

/**
 * Start the match: the first turn is announced to the side to move.
 * @param {Match} match
 * @returns {Match} same object, mutated in place
 */
export function startMatch(match, now = Date.now) {
  if (match.status !== MATCH_STATUS.pending) {
    throw new ArenaError(`match ${match.id} is not pending`, 'not-pending')
  }
  match.status = MATCH_STATUS.active
  match.updatedAt = now()
  return match
}

/** Abort a match; no further moves are accepted. */
export function abortMatch(match, reason = 'aborted', now = Date.now) {
  if (match.status === MATCH_STATUS.finished || match.status === MATCH_STATUS.aborted) return match
  match.status = MATCH_STATUS.aborted
  match.lastError = reason
  match.updatedAt = now()
  return match
}

/** Error raised by coordinator operations. */
export class ArenaError extends Error {
  /** @param {string} message @param {string} code */
  constructor(message, code = 'arena-error') {
    super(message)
    this.name = 'ArenaError'
    this.code = code
  }
}

/**
 * The piece a move captures, read from the position before the move is applied,
 * or null for a quiet move. Used only for presentation.
 * @param {object} rules
 * @param {object} match position BEFORE the move
 * @param {{from:object,to:object}} move
 */
function moveCapture(rules, match, move) {
  try {
    const legal = rules.legalMoves(match.state).find(
      (candidate) => candidate.from.x === move.from.x && candidate.from.y === move.from.y
        && candidate.to.x === move.to.x && candidate.to.y === move.to.y,
    )
    if (legal?.capture == null) return null
    return { s: legal.capture.s, t: legal.capture.t }
  } catch {
    return null
  }
}

/**
 * Validate one move for the side to move and advance the match.
 *
 * This is the single write path into match state: UI clicks and AI tool calls
 * both funnel through it, so a rule is enforced once.
 *
 * @param {Match} match
 * @param {object} rules
 * @param {string} side            the side attempting the move
 * @param {{from:object,to:object}|string} move
 * @param {() => number} [now]
 * @returns {{match:Match, notation:string, result:object|null}}
 * @throws {ArenaError} on wrong turn, illegal move, or finished match
 */
export function playMove(match, rules, side, move, now = Date.now) {
  if (match.status === MATCH_STATUS.finished) throw new ArenaError('match already finished', 'finished')
  if (match.status === MATCH_STATUS.aborted) throw new ArenaError('match aborted', 'aborted')
  if (match.status === MATCH_STATUS.pending) throw new ArenaError('match has not started', 'not-started')

  const turn = rules.turnOf(match.state)
  if (side !== turn) {
    throw new ArenaError(`it is ${turn}'s turn, not ${side}'s`, 'wrong-turn')
  }

  const parsed = typeof move === 'string' ? rules.parseMove(match.state, move) : move
  /** @type {object} */
  let next
  try {
    next = rules.applyMove(match.state, parsed)
  } catch (error) {
    if (error instanceof RuleError) throw new ArenaError(error.message, error.code)
    throw error
  }
  const notation = rules.formatMove(match.state, parsed)

  // The capture has to be read from the position BEFORE the move: moveCapture looks
  // the move up in legalMoves, and after `match.state = next` that move is no longer
  // there -- so every entry recorded null and the window had nothing to announce.
  const captured = moveCapture(rules, match, parsed)

  match.state = next
  match.history.push({
    seq: match.history.length + 1,
    side,
    move: parsed,
    text: notation,
    at: now(),
    // What stood on the destination square, so a renderer can animate the
    // capture without re-deriving the previous position.
    captured,
  })
  match.updatedAt = now()
  const player = playerOf(match, side)
  if (player !== undefined) {
    player.status = 'moved'
    player.lastError = null
  }

  const outcome = rules.outcome(match.state)
  if (outcome !== null) {
    match.status = MATCH_STATUS.finished
    match.result = outcome
    match.updatedAt = now()
  }
  return { match, notation, result: outcome }
}

/**
 * Validate a requested move without applying it. Returns a readable rejection
 * so an AI player can be corrected rather than silently losing its turn.
 * @param {Match} match @param {object} rules @param {string} side @param {unknown} move
 * @returns {{ok:true, move:{from:object,to:object}, notation:string} | {ok:false, reason:string, legal:string[]}}
 */
export function checkMove(match, rules, side, move) {
  const turn = rules.turnOf(match.state)
  if (match.status !== MATCH_STATUS.active) {
    return { ok: false, reason: `match is ${match.status}`, legal: [] }
  }
  if (side !== turn) {
    return { ok: false, reason: `it is ${turn}'s turn`, legal: [] }
  }
  let parsed
  try {
    parsed = typeof move === 'string' ? rules.parseMove(match.state, move) : move
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error), legal: [] }
  }
  try {
    const next = rules.applyMove(match.state, parsed)
    return { ok: true, move: parsed, notation: rules.formatMove(match.state, parsed), next }
  } catch (error) {
    if (error instanceof RuleError) {
      return { ok: false, reason: error.message, legal: rules.legalMoves(match.state).map((m) => rules.formatMove(match.state, m)) }
    }
    throw error
  }
}

/** Opening position per rules module, computed once. */
const openingBoards = new WeakMap()

/**
 * The compacted opening position for a rules module.
 * @param {object} rules
 */
function openingBoard(rules) {
  const cached = openingBoards.get(rules)
  if (cached !== undefined) return cached
  const value = rules.renderCompact(rules.createInitialState())
  openingBoards.set(rules, value)
  return value
}

/**
 * The moves the side to move may play, split from the ones it may not.
 *
 * `blocked` is the set difference: moves the piece could physically make that would
 * leave its own king attacked. A rules module without `pseudoMoves` simply reports no
 * blocked moves, so an older game keeps working.
 *
 * @param {object} rules @param {Match} match
 * @returns {{ui: string[], blocked: string[]}}
 */
function describePlayable(rules, match) {
  if (match.status !== MATCH_STATUS.active) return { ui: [], blocked: [] }
  const state = match.state
  const legal = rules.legalMoves(state)
  const ui = legal.map((move) => rules.formatMove(state, move))
  if (typeof rules.pseudoMoves !== 'function') return { ui, blocked: [] }
  const playable = new Set(ui)
  const blocked = rules.pseudoMoves(state)
    .map((move) => rules.formatMove(state, move))
    .filter((text) => !playable.has(text))
  return { ui, blocked }
}

/**
 * Snapshot for the client: everything the floating window renders plus the
 * identity fields it needs to link to player sessions.
 * @param {Match} match @param {object} rules
 */
export function snapshot(match, rules) {
  const turn = match.status === MATCH_STATUS.active ? rules.turnOf(match.state) : null
  const playable = describePlayable(rules, match)
  return {
    id: match.id,
    gameId: match.gameId,
    gameTitle: rules.title,
    // Board shape travels with every snapshot. The window used to assume 9x10
    // everywhere; carrying it here is what lets another game be rendered at all.
    geometry: rules.geometry ?? null,
    status: match.status,
    turn,
    ply: match.state.ply ?? 0,
    board: rules.renderCompact(match.state),
    // The opening position, so a client can replay history for a preview
    // without shipping the rules engine.
    startBoard: openingBoard(rules),
    history: match.history.map((entry) => ({
      seq: entry.seq,
      side: entry.side,
      text: entry.text,
      from: `${String.fromCharCode(97 + entry.move.from.x)}${entry.move.from.y}`,
      to: `${String.fromCharCode(97 + entry.move.to.x)}${entry.move.to.y}`,
      captured: entry.captured ?? null,
      at: entry.at,
    })),
    result: match.result,
    players: match.players.map((player) => ({
      side: player.side,
      kind: player.kind,
      name: player.name,
      sessionId: player.sessionId,
      model: player.model,
      status: player.status,
      lastError: player.lastError,
      inCheck: match.status === MATCH_STATUS.active && rules.isInCheck
        ? rules.isInCheck(match.state.board, player.side)
        : false,
    })),
    legalMoves: playable.ui,
    // Moves the pieces can make but the king does not allow. The window uses this to
    // answer "why can't I go that way" -- a direction that exists but would leave the
    // king in check. The model is still given `legalMoves` only.
    blockedMoves: playable.blocked,
    lastError: match.lastError,
    createdAt: match.createdAt,
    updatedAt: match.updatedAt,
  }
}
