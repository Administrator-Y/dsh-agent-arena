/**
 * Cross-check the rule engine against an independent implementation.
 *
 * The engine's own helpers are not trusted here. A second implementation of the
 * movement rules is written below straight from the rules of xiangqi, including the
 * legality filter the engine applies on top of them -- a move may not leave your own
 * king attacked, and the two kings may not face each other along a clear file.
 *
 * Every piece is then placed on every square it is allowed to occupy, for both sides,
 * with no blocker and with a blocker at distance one and two in all eight directions,
 * for both colours. The two implementations must agree on the complete destination
 * set every single time. This is what would have caught the reported pawn question in
 * one run instead of a conversation.
 */

import { legalMoves } from './rules/xiangqi.js'

const FILES = 9
const RANKS = 10
const at = (x, y) => y * FILES + x
const on = (x, y) => x >= 0 && x < FILES && y >= 0 && y < RANKS
const sq = (x, y) => `${String.fromCharCode(97 + x)}${y}`
const other = (side) => (side === 'red' ? 'black' : 'red')

const inPalace = (side, x, y) => x >= 3 && x <= 5
  && (side === 'red' ? y >= 0 && y <= 2 : y >= 7 && y <= 9)
const ownHalf = (side, y) => (side === 'red' ? y <= 4 : y >= 5)
const crossedRiver = (side, y) => (side === 'red' ? y >= 5 : y <= 4)

const ORTHO = [[0, 1], [0, -1], [1, 0], [-1, 0]]
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]]

/** Step targets of one piece, ignoring self-check. */
function steps(board, from) {
  const piece = board[at(from.x, from.y)]
  if (piece === null) return []
  const side = piece.s
  const out = []
  const add = (x, y) => {
    if (!on(x, y)) return
    const occupant = board[at(x, y)]
    if (occupant !== null && occupant.s === side) return
    out.push({ x, y, capture: occupant })
  }

  switch (piece.t) {
    case 'K':
      for (const [dx, dy] of ORTHO) {
        const x = from.x + dx
        const y = from.y + dy
        if (inPalace(side, x, y)) add(x, y)
      }
      break
    case 'A':
      for (const [dx, dy] of DIAG) {
        const x = from.x + dx
        const y = from.y + dy
        if (inPalace(side, x, y)) add(x, y)
      }
      break
    case 'E':
      for (const [dx, dy] of DIAG) {
        const x = from.x + dx * 2
        const y = from.y + dy * 2
        if (!on(x, y) || !ownHalf(side, y)) continue
        // The eye sits between the elephant and its destination.
        if (board[at(from.x + dx, from.y + dy)] !== null) continue
        add(x, y)
      }
      break
    case 'H':
      for (const [legX, legY, farX, farY] of [
        [0, 1, -1, 2], [0, 1, 1, 2], [0, -1, -1, -2], [0, -1, 1, -2],
        [1, 0, 2, -1], [1, 0, 2, 1], [-1, 0, -2, -1], [-1, 0, -2, 1],
      ]) {
        const lx = from.x + legX
        const ly = from.y + legY
        if (!on(lx, ly) || board[at(lx, ly)] !== null) continue
        add(from.x + farX, from.y + farY)
      }
      break
    case 'R':
    case 'C':
      for (const [dx, dy] of ORTHO) {
        let x = from.x + dx
        let y = from.y + dy
        let screened = false
        while (on(x, y)) {
          const occupant = board[at(x, y)]
          if (piece.t === 'R') {
            if (occupant === null) add(x, y)
            else { add(x, y); break }
          } else if (!screened) {
            // A cannon needs exactly one screen before it may take.
            if (occupant === null) add(x, y)
            else screened = true
          } else if (occupant !== null) {
            add(x, y)
            break
          }
          x += dx
          y += dy
        }
      }
      break
    case 'P':
      add(from.x, from.y + (side === 'red' ? 1 : -1))
      if (crossedRiver(side, from.y)) {
        add(from.x - 1, from.y)
        add(from.x + 1, from.y)
      }
      break
    default:
      break
  }
  return out
}

function kingOf(board, side) {
  for (let i = 0; i < FILES * RANKS; i += 1) {
    const piece = board[i]
    if (piece !== null && piece.s === side && piece.t === 'K') {
      return { x: i % FILES, y: Math.floor(i / FILES) }
    }
  }
  return null
}

function moved(board, from, to) {
  const next = board.slice()
  next[at(to.x, to.y)] = next[at(from.x, from.y)]
  next[at(from.x, from.y)] = null
  return next
}

/** Is `side`'s king attacked, or facing the enemy king down a clear file? */
function inCheck(board, side) {
  const king = kingOf(board, side)
  if (king === null) return true

  const enemyKing = kingOf(board, other(side))
  if (enemyKing !== null && enemyKing.x === king.x) {
    const step = king.y < enemyKing.y ? 1 : -1
    let clear = true
    for (let y = king.y + step; y !== enemyKing.y; y += step) {
      if (board[at(king.x, y)] !== null) { clear = false; break }
    }
    if (clear) return true
  }

  for (let i = 0; i < FILES * RANKS; i += 1) {
    const piece = board[i]
    if (piece === null || piece.s !== other(side)) continue
    const from = { x: i % FILES, y: Math.floor(i / FILES) }
    for (const target of steps(board, from)) {
      if (target.x === king.x && target.y === king.y) return true
    }
  }
  return false
}

/** Complete legal destinations for one piece. */
function legalRef(board, side, from) {
  const out = []
  for (const target of steps(board, from)) {
    // A king is never captured: mate ends the game first.
    if (target.capture !== null && target.capture !== undefined && target.capture.t === 'K') continue
    if (inCheck(moved(board, from, { x: target.x, y: target.y }), side)) continue
    out.push(sq(target.x, target.y))
  }
  return out.sort()
}

/**
 * A quiet board, with the enemy king parked in its palace.
 *
 * When the piece under test is a king, its own king must not also stand on the home
 * square: `kingOf` takes the first match, so a second one would be the king whose
 * safety is graded.
 */
function quietBoard(testSide, testType) {
  const board = new Array(FILES * RANKS).fill(null)
  if (!(testType === 'K' && testSide === 'red')) board[at(4, 0)] = { s: 'red', t: 'K' }
  if (!(testType === 'K' && testSide === 'black')) board[at(5, 9)] = { s: 'black', t: 'K' }
  return board
}

const HOMES = [[4, 0], [5, 9]]
const TYPES = ['K', 'A', 'E', 'H', 'R', 'C', 'P']

let positions = 0
let mismatches = 0
const failures = []

for (const side of ['red', 'black']) {
  for (const type of TYPES) {
    for (let y = 0; y < RANKS; y += 1) {
      for (let x = 0; x < FILES; x += 1) {
        if (HOMES.some(([hx, hy]) => hx === x && hy === y)) continue
        // A king or advisor only ever stands inside its own palace.
        if ((type === 'K' || type === 'A') && !inPalace(side, x, y)) continue

        const nearby = []
        for (const [dx, dy] of [...ORTHO, ...DIAG]) {
          for (const distance of [1, 2]) {
            const bx = x + dx * distance
            const by = y + dy * distance
            if (!on(bx, by)) continue
            if (HOMES.some(([hx, hy]) => hx === bx && hy === by)) continue
            nearby.push([bx, by])
          }
        }

        const configs = [[]]
        for (const [bx, by] of nearby) {
          configs.push([[bx, by, side]])
          configs.push([[bx, by, other(side)]])
        }

        for (const blockers of configs) {
          const board = quietBoard(side, type)
          board[at(x, y)] = { s: side, t: type }
          let clash = false
          for (const [bx, by, bs] of blockers) {
            if (bx === x && by === y) { clash = true; break }
            board[at(bx, by)] = { s: bs, t: 'P' }
          }
          if (clash) continue

          const from = { x, y }
          const want = legalRef(board, side, from)
          const got = legalMoves({ board, turn: side, ply: 0, idlePlies: 0, repetitions: {} })
            .filter((move) => move.from.x === x && move.from.y === y)
            .map((move) => sq(move.to.x, move.to.y))
            .sort()

          positions += 1
          const agree = want.length === got.length && want.every((value, index) => value === got[index])
          if (agree) continue
          mismatches += 1
          if (failures.length < 8) {
            failures.push({
              where: `${side} ${type} @ ${sq(x, y)}`,
              blockers: blockers.map(([bx, by, bs]) => `${sq(bx, by)}@${bs}`).join(',') || '无',
              missing: want.filter((value) => !got.includes(value)),
              extra: got.filter((value) => !want.includes(value)),
            })
          }
        }
      }
    }
  }
}

for (const failure of failures) {
  console.log(`FAIL ${failure.where} 挡子=${failure.blockers}`)
  if (failure.missing.length > 0) console.log(`     引擎缺少: ${failure.missing.join(', ')}`)
  if (failure.extra.length > 0) console.log(`     引擎多余: ${failure.extra.join(', ')}`)
}

if (mismatches > 0) {
  console.log(`${positions - mismatches}/${positions} cross-check positions passed`)
  console.log('rules cross-check FAILED')
  process.exitCode = 1
} else {
  console.log(`${positions}/${positions} cross-check positions passed`)
}
