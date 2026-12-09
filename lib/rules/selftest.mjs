/**
 * Standalone rule-engine checks. Run with:
 *   ELECTRON_RUN_AS_NODE=1 <dsh node executable> lib/rules/selftest.mjs
 */

import { chessRules } from './xiangqi.js'
import { RuleError } from './board.js'

let failures = 0
let checks = 0

/**
 * @param {string} label
 * @param {boolean} condition
 * @param {unknown} [detail]
 */
function check(label, condition, detail) {
  checks += 1
  if (condition) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

/** @param {object} state @param {string} text */
function play(state, text) {
  const move = chessRules.parseMove(state, text)
  return chessRules.applyMove(state, move)
}

/** Square text -> board index. */
function idx(square) {
  const file = square.charCodeAt(0) - 97
  const rank = Number(square[1])
  return rank * 9 + file
}

// --- opening position -------------------------------------------------------
let state = chessRules.createInitialState()
check('opening turn is red', chessRules.turnOf(state) === 'red')
check('opening red has 44 moves', chessRules.legalMoves(state).length === 44, chessRules.legalMoves(state).length)
check('opening is not terminal', chessRules.outcome(state) === null)
check('black king on e9', state.board[idx('e9')]?.t === 'K' && state.board[idx('e9')]?.s === 'black')
check('red king on e0', state.board[idx('e0')]?.t === 'K' && state.board[idx('e0')]?.s === 'red')
check('red chariot a0', state.board[idx('a0')]?.t === 'R' && state.board[idx('a0')]?.s === 'red')
check('black cannon b7', state.board[idx('b7')]?.t === 'C' && state.board[idx('b7')]?.s === 'black')

// Illegal: a chariot cannot jump over its own pawn (a3 blocks the a file).
let threw = false
try {
  play(state, 'a0a5')
} catch (error) {
  threw = error instanceof RuleError
}
check('chariot cannot jump its own pawn', threw)

// Illegal: horses cannot move without a clear leg.
threw = false
try {
  play(state, 'b0d1')
} catch (error) {
  threw = error instanceof RuleError
}
check('horse leg blocked at opening', threw)

// Legal: cannon moves along an empty file.
state = play(state, 'b2b3')
check('cannon advance legal', chessRules.turnOf(state) === 'black')
check('ply advanced', state.ply === 1)

// --- flying general ---------------------------------------------------------
// Only the two kings and a red chariot on e5 between them. Moving that chariot
// off the e file exposes the kings to each other, which is illegal.
const openBoard = new Array(90).fill(null)
openBoard[idx('e0')] = { s: 'red', t: 'K' }
openBoard[idx('e5')] = { s: 'red', t: 'R' }
openBoard[idx('e9')] = { s: 'black', t: 'K' }
const flying = { board: openBoard, turn: 'red', ply: 0, idlePlies: 0, repetitions: {} }
check('blocked kings are not in check', chessRules.isInCheck(openBoard, 'red') === false)
threw = false
try {
  chessRules.applyMove(flying, { from: { x: 4, y: 5 }, to: { x: 3, y: 5 } })
} catch (error) {
  threw = error instanceof RuleError
}
check('flying general forbids exposure', threw)
// Moving along the file keeps the kings apart, so it is legal.
let alongFile = true
try {
  chessRules.applyMove(flying, { from: { x: 4, y: 5 }, to: { x: 4, y: 7 } })
} catch {
  alongFile = false
}
check('chariot may stay on the king file', alongFile)

// A king genuinely in check from a chariot must be labelled as such.
const checkedBoard = new Array(90).fill(null)
checkedBoard[idx('e0')] = { s: 'red', t: 'K' }
checkedBoard[idx('a0')] = { s: 'black', t: 'R' }
checkedBoard[idx('e9')] = { s: 'black', t: 'K' }
check('red king in check on rank 0', chessRules.isInCheck(checkedBoard, 'red') === true)

// --- checkmate --------------------------------------------------------------
// Red: king d0, chariot e1 (checks along the e file), chariot a9 (covers rank
// 9). Black: king e9 alone. d9 and f9 fall to the a9 chariot once the king
// leaves e9, and e8 stays covered by the e1 chariot.
const mateBoard = new Array(90).fill(null)
mateBoard[idx('d0')] = { s: 'red', t: 'K' }
mateBoard[idx('e1')] = { s: 'red', t: 'R' }
mateBoard[idx('a9')] = { s: 'red', t: 'R' }
mateBoard[idx('e9')] = { s: 'black', t: 'K' }
const mateState = { board: mateBoard, turn: 'black', ply: 0, idlePlies: 0, repetitions: {} }
const mateOutcome = chessRules.outcome(mateState)
check('checkmate detected', mateOutcome !== null && mateOutcome.winner === 'red', mateOutcome)
check('checkmate reason', mateOutcome?.reason === 'checkmate', mateOutcome)
check('no legal moves after mate', chessRules.legalMoves(mateState).length === 0)
check('mate position is in check', chessRules.isInCheck(mateBoard, 'black'))

// --- stalemate is a loss ----------------------------------------------------
// Black king e9 is safe but immobile: chariots on d1 and f1 hold d9/f9, and the
// g7 horse covers e8 through the clear f7 leg.
const staleBoard = new Array(90).fill(null)
staleBoard[idx('d0')] = { s: 'red', t: 'K' }
staleBoard[idx('d1')] = { s: 'red', t: 'R' }
staleBoard[idx('f1')] = { s: 'red', t: 'R' }
staleBoard[idx('g7')] = { s: 'red', t: 'H' }
staleBoard[idx('e9')] = { s: 'black', t: 'K' }
const staleState = { board: staleBoard, turn: 'black', ply: 0, idlePlies: 0, repetitions: {} }
const staleOutcome = chessRules.outcome(staleState)
check('stalemate is not check', chessRules.isInCheck(staleBoard, 'black') === false)
check('stalemate is a black loss', staleOutcome !== null && staleOutcome.winner === 'red', staleOutcome)
check('stalemate reason', staleOutcome?.reason === 'stalemate', staleOutcome)
check('stalemate has no legal moves', chessRules.legalMoves(staleState).length === 0)

// --- repetition -------------------------------------------------------------
state = chessRules.createInitialState()
const cycle = ['b0c2', 'b9c7', 'c2b0', 'c7b9']
for (let round = 0; round < 4; round += 1) {
  for (const text of cycle) {
    if (chessRules.outcome(state) !== null) break
    state = play(state, text)
  }
}
check('threefold repetition draws', chessRules.outcome(state)?.reason === 'repetition', chessRules.outcome(state))

// --- idle counter -----------------------------------------------------------
state = chessRules.createInitialState()
state = play(state, 'b2b3')
check('non-capture non-pawn increments idle', state.idlePlies === 1)
state = play(state, 'b9c7')
check('horse move is idle too', state.idlePlies === 2)

// --- notation round trip ----------------------------------------------------
state = chessRules.createInitialState()
for (const text of ['b2b3', 'b9c7', 'b0c2', 'h9g7']) {
  const move = chessRules.parseMove(state, text)
  check(`format ${text}`, chessRules.formatMove(state, move) === text, chessRules.formatMove(state, move))
  state = chessRules.applyMove(state, move)
}

// --- text board -------------------------------------------------------------
const text = chessRules.renderText(chessRules.createInitialState())
check('text board has 10 rank rows', text.split('\n').length === 11, text.split('\n').length)
check('the board carries no turn trailer', !text.includes('turn:'))
check('text board mentions red king', text.includes('帅'))
check('text board mentions black king', text.includes('将'))

// --- every legal move applies ----------------------------------------------
state = chessRules.createInitialState()
const opening = chessRules.legalMoves(state)
let applied = 0
for (const move of opening) {
  const next = chessRules.applyMove(state, move)
  if (chessRules.turnOf(next) === 'black') applied += 1
}
check('all 44 opening moves apply', applied === 44, applied)

console.log(`${checks - failures}/${checks} checks passed`)
if (failures > 0) process.exitCode = 1
