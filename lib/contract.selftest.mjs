/**
 * The rules contract, exercised by a game that is not Chinese chess.
 *
 * The point of this suite is the contract itself: the coordinator, the snapshot
 * builder and the prompt composer must drive any rules module through the same
 * calls, and nothing may quietly depend on xiangqi's board size or piece names. A
 * five-in-a-row board on a 15x15 lattice is the stand-in: it has a different
 * geometry, different piece vocabulary and different state shape, so anything the
 * platform takes for granted surfaces here.
 *
 * If this suite ever fails, adding a game is not a matter of writing a rules
 * module -- something in the platform has grown a xiangqi-shaped assumption.
 */

import {
  DEFAULT_FILES,
  DEFAULT_RANKS,
  RuleError,
  fromSquare,
  parseMovePair,
  toSquare,
} from './rules/board.js'
import { GAMES, hasGame, listGames, rulesFor } from './games.js'
import { chessRules } from './rules/xiangqi.js'
import { snapshot } from './match.js'

let checks = 0
let failures = 0

function check(label, ok, detail) {
  checks += 1
  if (ok) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail).slice(0, 200)}`}`)
}

/* -------------------------------------------------------------------------- */
/* 1. A minimal game that is deliberately NOT Chinese chess                   */
/* -------------------------------------------------------------------------- */

const SIZE = 15

/** A five-in-a-row board: one cell per intersection, flat array. */
function createInitialState() {
  return { cells: new Array(SIZE * SIZE).fill(null), turn: 'black', ply: 0 }
}

/**
 * Rules for the stand-in game.
 *
 * It exposes exactly the contract in rules/board.js and nothing else, so any
 * helper it needs has to come from the shared module.
 */
const gomokuLike = {
  id: 'gomoku-like',
  title: { en: 'Five in a row', zh: '五子棋' },
  sides: ['black', 'white'],
  geometry: { files: SIZE, ranks: SIZE, family: 'grid' },
  createInitialState,
  turnOf: (state) => state.turn,
  positionKey: (state) => state.cells.map((cell) => (cell === null ? '.' : cell)).join(''),
  legalMoves: (state) => {
    const moves = []
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        if (state.cells[y * SIZE + x] !== null) continue
        moves.push({ from: null, to: { x, y } })
      }
    }
    return moves
  },
  applyMove: (state, move) => {
    const index = move.to.y * SIZE + move.to.x
    if (state.cells[index] !== null) throw new RuleError('square taken', 'illegal-move')
    const cells = state.cells.slice()
    cells[index] = state.turn
    return { cells, turn: state.turn === 'black' ? 'white' : 'black', ply: state.ply + 1 }
  },
  outcome: (state) => (state.ply >= SIZE * SIZE ? { winner: 'draw', reason: 'board-full' } : null),
  formatMove: (_state, move) => toSquare(move.to.x, move.to.y, SIZE, SIZE),
  parseMove: (state, text) => ({ from: null, to: fromSquare(text, SIZE, SIZE) }),
  renderText: (state) => state.cells.map((cell) => (cell === null ? '.' : cell[0])).join(''),
  renderCompact: (state) => state.cells.map((cell) => (cell === null ? null : { s: cell, t: 'S' })),
  isInCheck: () => false,
  describePiece: () => ({ glyph: '●', name: 'stone' }),
}

/* -------------------------------------------------------------------------- */
/* 2. The registry                                                            */
/* -------------------------------------------------------------------------- */

check('the registry knows Chinese chess', hasGame('xiangqi'))
check('an unknown id is rejected', !hasGame('nope'))
check('an unknown id falls back to the first game', rulesFor('nope').id === chessRules.id)
check('a missing id falls back too', rulesFor(undefined).id === chessRules.id)
check('a known id resolves to its rules', rulesFor('xiangqi') === chessRules)
check('the roster is an array', Array.isArray(listGames()) && listGames().length >= 1)

{
  const entry = listGames().find((game) => game.id === 'xiangqi')
  check('the roster carries a title', typeof entry?.title?.zh === 'string')
  check('the roster carries the geometry', entry?.geometry?.files === 9 && entry?.geometry?.ranks === 10)
  // The rules themselves must not leak to the window.
  check('the roster ships no rules functions',
    Object.keys(entry ?? {}).every((key) => typeof entry[key] !== 'function'), Object.keys(entry ?? {}))
}

/* -------------------------------------------------------------------------- */
/* 3. The contract is enough to build a snapshot                              */
/* -------------------------------------------------------------------------- */

{
  // Anything that reads the rules lives in snapshot(); driving it with the
  // stand-in game is what proves no call is xiangqi-specific.
  const match = {
    id: 'fake-1',
    gameId: gomokuLike.id,
    status: 'active',
    state: gomokuLike.createInitialState(),
    history: [],
    players: [
      { side: 'black', kind: 'ai', name: 'B', sessionId: null, model: null, status: 'moved', lastError: null },
      { side: 'white', kind: 'ai', name: 'W', sessionId: null, model: null, status: 'idle', lastError: null },
    ],
    result: null,
    lastError: null,
    createdAt: 0,
    updatedAt: 0,
  }
  const view = snapshot(match, gomokuLike)
  check('a foreign game builds a snapshot', typeof view === 'object' && view !== null)
  check('the snapshot keeps the game id', view.gameId === 'gomoku-like')
  check('the snapshot carries the board', Array.isArray(view.board) && view.board.length === SIZE * SIZE)
  check('the snapshot carries the geometry',
    view.geometry?.files === SIZE && view.geometry?.ranks === SIZE && view.geometry?.family === 'grid')
  check('the snapshot reports whose turn it is', view.turn === 'black')
  check('the snapshot lists legal moves', Array.isArray(view.legalMoves) && view.legalMoves.length === SIZE * SIZE)
  check('the snapshot flags check per player', view.players.every((player) => player.inCheck === false))
  check('the opening board is captured for replay',
    Array.isArray(view.startBoard) && view.startBoard.length === SIZE * SIZE)
}

/* -------------------------------------------------------------------------- */
/* 4. The shared coordinate helpers are not hard-wired to 9x10                */
/* -------------------------------------------------------------------------- */

{
  check('the defaults are the xiangqi board', DEFAULT_FILES === 9 && DEFAULT_RANKS === 10)
  check('a 9x10 square still round-trips', toSquare(8, 9) === 'i9')
  check('a 15x15 square round-trips', toSquare(14, 14, SIZE, SIZE) === 'o14')

  try {
    toSquare(9, 0)
    check('9 is out of range on a 9-wide board', false)
  } catch (error) {
    check('9 is out of range on a 9-wide board', error.code === 'bad-square')
  }

  try {
    fromSquare('o14')
    check('o14 is out of range by default', false)
  } catch (error) {
    check('o14 is out of range by default', error.code === 'bad-square')
  }

  check('a move pair on a wide board parses',
    JSON.stringify(parseMovePair('a10b11', 15, 15))
    === JSON.stringify({ from: { x: 0, y: 10 }, to: { x: 1, y: 11 } }))
  check('a xiangqi move pair still parses',
    JSON.stringify(parseMovePair('b0c2')) === JSON.stringify({ from: { x: 1, y: 0 }, to: { x: 2, y: 2 } }))
}

/* -------------------------------------------------------------------------- */
/* 5. Every registered game satisfies the documented contract                 */
/* -------------------------------------------------------------------------- */

{
  const required = [
    'id', 'title', 'sides', 'geometry',
    'createInitialState', 'turnOf', 'positionKey', 'legalMoves', 'applyMove',
    'outcome', 'formatMove', 'parseMove', 'renderText', 'renderCompact',
    'isInCheck', 'describePiece',
  ]
  for (const [id, rules] of Object.entries(GAMES)) {
    const missing = required.filter((key) => rules[key] === undefined)
    check(`${id}: implements the whole contract`, missing.length === 0, missing)
    // The two members that were undocumented for a long time get their own guard.
    check(`${id}: has renderCompact`, typeof rules.renderCompact === 'function')
    check(`${id}: has isInCheck`, typeof rules.isInCheck === 'function')

    const state = rules.createInitialState()
    check(`${id}: state is JSON-safe`, (() => {
      try { JSON.parse(JSON.stringify(state)); return true } catch { return false }
    })())
    check(`${id}: declares a playable geometry`,
      Number.isInteger(rules.geometry?.files) && rules.geometry.files > 1
      && Number.isInteger(rules.geometry?.ranks) && rules.geometry.ranks > 1)
    check(`${id}: declares a drawing family`, typeof rules.geometry?.family === 'string')
    check(`${id}: compact board is an array`, Array.isArray(rules.renderCompact(state)))
    check(`${id}: compact board matches its geometry`,
      rules.renderCompact(state).length === rules.geometry.files * rules.geometry.ranks)
    check(`${id}: the window can name every piece it draws`,
      (() => {
        const board = rules.renderCompact(state)
        const seen = board.filter((cell) => cell !== null)
        return seen.every((cell) => {
          const described = rules.describePiece(cell)
          return described !== null && described !== undefined && typeof described.glyph === 'string'
        })
      })())
  }
}

/* -------------------------------------------------------------------------- */
/* 6. A refused move reports the legal ones, whatever the game                */
/* -------------------------------------------------------------------------- */

{
  const state = gomokuLike.createInitialState()
  const listed = gomokuLike.legalMoves(state).map((move) => gomokuLike.formatMove(state, move))
  check('a foreign game formats its own moves', listed.length === SIZE * SIZE && listed[0] === 'a0')
  const parsed = gomokuLike.parseMove(state, 'h7')
  check('a foreign game parses its own moves', parsed.to.x === 7 && parsed.to.y === 7)
}

if (failures > 0) {
  console.log(`${checks - failures}/${checks} contract checks passed`)
  console.log('rules contract check FAILED')
  process.exitCode = 1
} else {
  console.log(`${checks}/${checks} contract checks passed`)
}
