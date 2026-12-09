/**
 * Coordinator self-test with scripted players: no DSH, no network.
 *   ELECTRON_RUN_AS_NODE=1 <node> lib/match.selftest.mjs
 */

import { chessRules as rules } from './rules/xiangqi.js'
import {
  MATCH_STATUS,
  abortMatch,
  checkMove,
  createMatch,
  currentPlayer,
  playMove,
  snapshot,
  startMatch,
} from './match.js'

let failures = 0
let checks = 0
function check(label, condition, detail) {
  checks += 1
  if (condition) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

function expectThrow(label, fn, code) {
  try {
    fn()
  } catch (error) {
    check(label, error.code === code, { got: error.code, message: error.message })
    return
  }
  check(label, false, 'did not throw')
}

const clock = () => 1700000000000

// --- lifecycle --------------------------------------------------------------
let match = createMatch({
  rules,
  now: clock,
  players: [
    { side: 'red', kind: 'human', name: 'You' },
    { side: 'black', kind: 'ai', name: 'DeepSeek', sessionId: 's-1', model: { provider: 'deepseek', model: 'deepseek-chat' } },
  ],
})
check('created pending', match.status === MATCH_STATUS.pending)
check('two players', match.players.length === 2)
check('red to move at start', rules.turnOf(match.state) === 'red')
expectThrow('move before start rejected', () => playMove(match, rules, 'red', 'b2b3', clock), 'not-started')
check('no player current while pending', currentPlayer(match) === null)

startMatch(match, clock)
check('started active', match.status === MATCH_STATUS.active)
check('red is current player', currentPlayer(match)?.side === 'red')

// --- turn order -------------------------------------------------------------
expectThrow('black cannot move first', () => playMove(match, rules, 'black', 'b9c7', clock), 'wrong-turn')

const result = playMove(match, rules, 'red', 'b2b3', clock)
check('red move accepted', result.notation === 'b2b3')
check('history grew', match.history.length === 1)
check('turn passed to black', currentPlayer(match)?.side === 'black')
check('red status moved', match.players[0].status === 'moved')
check('no result yet', match.result === null)

expectThrow('red cannot move twice', () => playMove(match, rules, 'red', 'b0c2', clock), 'wrong-turn')
expectThrow('illegal move rejected', () => playMove(match, rules, 'black', 'b9b2', clock), 'illegal-move')
check('rejected move did not advance ply', match.state.ply === 1)

// --- checkMove --------------------------------------------------------------
const verdict = checkMove(match, rules, 'black', 'b9c7')
check('checkMove accepts legal', verdict.ok === true && verdict.notation === 'b9c7')
const rejected = checkMove(match, rules, 'black', 'b9b2')
check('checkMove rejects illegal', rejected.ok === false)
check('checkMove lists legal moves on rejection', Array.isArray(rejected.legal) && rejected.legal.length > 0)
const wrongTurn = checkMove(match, rules, 'red', 'b0c2')
check('checkMove reports wrong turn', wrongTurn.ok === false && wrongTurn.reason.includes('black'))

// --- snapshot ---------------------------------------------------------------
const view = snapshot(match, rules)
check('snapshot has board', Array.isArray(view.board) && view.board.length === 90)
check('snapshot turn is black', view.turn === 'black')
check('snapshot players carry session id', view.players.find((p) => p.side === 'black')?.sessionId === 's-1')
check('snapshot players carry model', view.players.find((p) => p.side === 'black')?.model?.model === 'deepseek-chat')
check('snapshot exposes legal moves', view.legalMoves.length > 0)
check('snapshot game title localized', view.gameTitle.zh === '中国象棋')

// --- abort ------------------------------------------------------------------
const abortable = createMatch({ rules, now: clock, players: [
  { side: 'red', kind: 'human', name: 'You' },
  { side: 'black', kind: 'human', name: 'Friend' },
] })
startMatch(abortable, clock)
abortMatch(abortable, 'user cancelled', clock)
check('aborted status', abortable.status === MATCH_STATUS.aborted)
expectThrow('aborted match refuses moves', () => playMove(abortable, rules, 'red', 'b2b3', clock), 'aborted')

// --- full game to checkmate -------------------------------------------------
// Index helper: board index = y * 9 + x, with `y` the rank digit.
const sq = (notation) => Number(notation[1]) * 9 + (notation.charCodeAt(0) - 97)
check('index helper matches rules', sq('e9') === 85 && sq('d0') === 3, { e9: sq('e9'), d0: sq('d0') })

// Position it directly: black king e9 boxed by a red chariot on the e file and
// one on rank 9, with red's king safely on d0 (not facing the e file).
const mateBoard = new Array(90).fill(null)
mateBoard[sq('d0')] = { s: 'red', t: 'K' }
mateBoard[sq('e1')] = { s: 'red', t: 'R' } // checks along the e file
mateBoard[sq('a9')] = { s: 'red', t: 'R' } // covers rank 9
mateBoard[sq('e9')] = { s: 'black', t: 'K' }
let game = createMatch({ rules, now: clock, players: [
  { side: 'red', kind: 'ai', name: 'Red', sessionId: 's-r' },
  { side: 'black', kind: 'ai', name: 'Black', sessionId: 's-b' },
] })
game.state = { board: mateBoard, turn: 'black', ply: 0, idlePlies: 0, repetitions: {} }
startMatch(game, clock)
const mateVerdict = checkMove(game, rules, 'black', 'e9e8')
check('black has no escape', mateVerdict.ok === false, mateVerdict.ok === false ? mateVerdict.reason : undefined)
const mateSnapshot = snapshot(game, rules)
check('mate snapshot shows check', mateSnapshot.players.find((p) => p.side === 'black')?.inCheck === true)
check('mate snapshot lists no legal moves', mateSnapshot.legalMoves.length === 0, mateSnapshot.legalMoves)

// A scripted finishing move: red's a8 chariot swings to a9 for the mate.
let finishGame = createMatch({ rules, now: clock, players: [
  { side: 'red', kind: 'ai', name: 'Red', sessionId: 's-r' },
  { side: 'black', kind: 'ai', name: 'Black', sessionId: 's-b' },
] })
const preMate = new Array(90).fill(null)
preMate[sq('d0')] = { s: 'red', t: 'K' }
preMate[sq('e1')] = { s: 'red', t: 'R' } // already holds the e file
preMate[sq('a8')] = { s: 'red', t: 'R' }
preMate[sq('e9')] = { s: 'black', t: 'K' }
finishGame.state = { board: preMate, turn: 'red', ply: 0, idlePlies: 0, repetitions: {} }
startMatch(finishGame, clock)
const preVerdict = checkMove(finishGame, rules, 'red', 'a8a9')
check('finishing move is legal', preVerdict.ok === true, preVerdict.ok === false ? preVerdict.reason : undefined)
playMove(finishGame, rules, 'red', 'a8a9', clock)
check('finishing move recorded', finishGame.history.length === 1, finishGame.history)
check('game ended after finishing move', finishGame.status === MATCH_STATUS.finished, finishGame.result)
check('mate winner is red', finishGame.result?.winner === 'red', finishGame.result)
check('mate reason is checkmate', finishGame.result?.reason === 'checkmate', finishGame.result)
expectThrow('finished match refuses moves', () => playMove(finishGame, rules, rules.turnOf(finishGame.state), 'a9a8', clock), 'finished')

// --- draw by repetition through the coordinator -----------------------------
let drawGame = createMatch({ rules, now: clock, players: [
  { side: 'red', kind: 'ai', name: 'Red', sessionId: 's-r' },
  { side: 'black', kind: 'ai', name: 'Black', sessionId: 's-b' },
] })
startMatch(drawGame, clock)
const cycle = ['b0c2', 'b9c7', 'c2b0', 'c7b9']
let safety = 0
while (drawGame.status === MATCH_STATUS.active && safety < 40) {
  const side = rules.turnOf(drawGame.state)
  playMove(drawGame, rules, side, cycle[safety % 4], clock)
  safety += 1
}
check('repetition draw reached', drawGame.result?.reason === 'repetition', drawGame.result)
check('draw winner is draw', drawGame.result?.winner === 'draw', drawGame.result)

console.log(`${checks - failures}/${checks} coordinator checks passed`)
if (failures > 0) process.exitCode = 1
