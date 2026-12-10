/**
 * Movement regressions for the two things that were reported against the board.
 *
 * The pawn cases are here because a player reported that a red pawn could not move
 * sideways after crossing. The engine was right, but nothing was watching it: the
 * only pawn coverage lived inside a hand-run audit. These keep it honest.
 *
 * The capture cases guard the reverse bug -- `playMove` recorded the captured piece
 * AFTER advancing the state, so every history entry said null and the window had no
 * capture to announce.
 */

import { chessRules as rules } from './rules/xiangqi.js'
import { createMatch, playMove, snapshot, startMatch } from './match.js'

let checks = 0
let failures = 0

function check(label, ok, detail) {
  checks += 1
  if (ok) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

const sq = (x, y) => `${String.fromCharCode(97 + x)}${y}`
const at = (x, y) => y * 9 + x

/** A board with the two kings on different files, so no flying general. */
function quietBoard() {
  const board = new Array(90).fill(null)
  board[at(4, 0)] = { s: 'red', t: 'K' }
  board[at(3, 9)] = { s: 'black', t: 'K' }
  return board
}

/** Destinations of the piece standing on `square`. */
function targetsFrom(board, side, square) {
  const state = { board, turn: side, ply: 0, idlePlies: 0, repetitions: {} }
  const x = square.charCodeAt(0) - 97
  const y = Number(square[1])
  return rules.legalMoves(state)
    .filter((move) => move.from.x === x && move.from.y === y)
    .map((move) => sq(move.to.x, move.to.y))
    .sort()
}

const same = (a, b) => a.length === b.length && a.every((value, index) => value === b[index])

/* -------------------------------------------------------------------------- */
/* 兵 / 卒                                                                     */
/* -------------------------------------------------------------------------- */

{
  // Before the river a pawn may only go straight ahead.
  for (const [side, y] of [['red', 3], ['black', 6]]) {
    const board = quietBoard()
    board[at(4, y)] = { s: side, t: 'P' }
    const got = targetsFrom(board, side, sq(4, y))
    const want = [sq(4, side === 'red' ? y + 1 : y - 1)]
    check(`${side} 兵未过河只能前进`, same(got, want), got)
  }

  // Across the river it may also step sideways -- this is the reported case.
  const crossed = [
    ['red', 5, ['e6', 'd5', 'f5']],
    ['red', 7, ['e8', 'd7', 'f7']],
    ['black', 4, ['e3', 'd4', 'f4']],
    ['black', 2, ['d2', 'e1', 'f2']],
  ]
  for (const [side, y, want] of crossed) {
    const board = quietBoard()
    board[at(4, y)] = { s: side, t: 'P' }
    const got = targetsFrom(board, side, sq(4, y))
    check(`${side} 兵在 y=${y} 可以左右走`, same(got, [...want].sort()), got)
  }

  // A pawn never moves backwards, whatever the rank.
  for (const [side, ys] of [['red', [0, 4, 5, 9]], ['black', [0, 4, 5, 9]]]) {
    for (const y of ys) {
      const board = quietBoard()
      board[at(4, y)] = { s: side, t: 'P' }
      const back = side === 'red' ? y - 1 : y + 1
      const got = targetsFrom(board, side, sq(4, y))
      check(`${side} 兵在 y=${y} 不倒走`, back < 0 || back > 9 || !got.includes(sq(4, back)), got)
    }
  }

  // The edge file offers exactly one sideways step.
  {
    const board = quietBoard()
    board[at(0, 5)] = { s: 'red', t: 'P' }
    check('红兵在边线过河后只有一侧', same(targetsFrom(board, 'red', 'a5'), ['a6', 'b5']),
      targetsFrom(board, 'red', 'a5'))
  }
}

/* -------------------------------------------------------------------------- */
/* The live position that was reported                                          */
/* -------------------------------------------------------------------------- */

{
  // Reproduces match mmxhqkf2z1: red pawn already on e5.
  const board = quietBoard()
  board[at(4, 5)] = { s: 'red', t: 'P' }
  board[at(4, 4)] = { s: 'black', t: 'P' }
  board[at(1, 5)] = { s: 'black', t: 'P' }
  const got = targetsFrom(board, 'red', 'e5')
  check('已过河的红兵可前可左右', same(got, ['d5', 'e6', 'f5']), got)
}

/* -------------------------------------------------------------------------- */
/* Capture is recorded in the history                                          */
/* -------------------------------------------------------------------------- */

{
  const match = createMatch({
    rules,
    players: [
      { side: 'red', kind: 'human', name: '' },
      { side: 'black', kind: 'human', name: '' },
    ],
  })
  startMatch(match, Date.now)

  // e3e4, e6e5 (black steps in front), e4e5 takes it.
  const script = ['e3e4', 'e6e5', 'e4e5']
  let captured = undefined
  for (const text of script) {
    const side = rules.turnOf(match.state)
    const legal = rules.legalMoves(match.state).map((move) => rules.formatMove(match.state, move))
    if (!legal.includes(text)) break
    playMove(match, rules, side, text, Date.now)
    captured = match.history[match.history.length - 1].captured
  }
  check('吃子被记录进历史', captured !== null && captured !== undefined, captured)
  check('记录的是被吃的棋子', captured?.t === 'P' && captured?.s === 'black', captured)
  check('同一个局面里普通走子记为 null',
    match.history.filter((entry) => entry.captured === null).length >= 1,
    match.history.map((entry) => entry.captured))

  // The snapshot the window reads must carry it too.
  const view = snapshot(match, rules)
  check('快照携带吃子信息', view.history.some((entry) => entry.captured !== null), null)
  check('快照的吃子带阵营和兵种',
    view.history.some((entry) => entry.captured !== null
      && typeof entry.captured.s === 'string' && typeof entry.captured.t === 'string'), null)
}

/* -------------------------------------------------------------------------- */

if (failures > 0) {
  console.log(`${checks - failures}/${checks} movement checks passed`)
  console.log('movement check FAILED')
  process.exitCode = 1
} else {
  console.log(`${checks}/${checks} movement checks passed`)
}
