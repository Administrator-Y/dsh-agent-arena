/**
 * Chinese chess (Xiangqi) rule engine.
 *
 * Pure functions over a JSON-safe state: no DSH imports, no I/O. The
 * coordinator stores the returned state verbatim and asks this module every
 * question about legality, turn order, and the result.
 *
 * Board: 9 files (`a`..`i`, x) by 10 ranks (`0`..`9`, y). Red sits at y 0..4
 * and moves toward increasing y; black sits at y 5..9 and moves toward
 * decreasing y. Red palace is x 3..5 / y 0..2, black palace x 3..5 / y 7..9.
 * The river runs between y 4 and y 5.
 */

import { RuleError, parseMovePair, sameSquare, toSquare } from './board.js'

/** Side identifiers in play order. */
export const SIDES = ['red', 'black']

/**
 * Board shape and how the window should draw it.
 *
 * `family` picks the decoration: 'xiangqi' adds the river and the palace
 * diagonals. A plain lattice game uses 'grid'.
 */
export const geometry = Object.freeze({ files: 9, ranks: 10, family: 'xiangqi' })

const FILES = 9
const RANKS = 10
const BOARD_SIZE = FILES * RANKS

/** Piece kinds, shared by both sides. */
const KINDS = {
  K: { glyph: { red: '帅', black: '将' }, name: { red: 'King', black: 'King' }, zh: { red: '帅', black: '将' } },
  A: { glyph: { red: '仕', black: '士' }, name: { red: 'Advisor', black: 'Advisor' }, zh: { red: '仕', black: '士' } },
  E: { glyph: { red: '相', black: '象' }, name: { red: 'Elephant', black: 'Elephant' }, zh: { red: '相', black: '象' } },
  H: { glyph: { red: '马', black: '马' }, name: { red: 'Horse', black: 'Horse' }, zh: { red: '马', black: '马' } },
  R: { glyph: { red: '车', black: '车' }, name: { red: 'Chariot', black: 'Chariot' }, zh: { red: '车', black: '车' } },
  C: { glyph: { red: '炮', black: '炮' }, name: { red: 'Cannon', black: 'Cannon' }, zh: { red: '炮', black: '炮' } },
  P: { glyph: { red: '兵', black: '卒' }, name: { red: 'Pawn', black: 'Pawn' }, zh: { red: '兵', black: '卒' } },
}

/** Ranks without a capture or pawn advance that make the game a draw (120 plies = 60 rounds). */
const DRAW_IDLE_PLIES = 120
/** Repeats of one position that make the game a draw. */
const DRAW_REPETITIONS = 3

/** @typedef {{ s: 'red'|'black', t: keyof typeof KINDS }} Piece */

const FEN_LIKE_START = [
  'rheakaehr',
  '',
  ' c     c ',
  'p p p p p',
  '',
  '',
  'P P P P P',
  ' C     C ',
  '',
  'RHEAKAEHR',
]

/**
 * Build the standard opening state.
 * @returns {object} fresh state
 */
export function createInitialState() {
  /** @type {(Piece|null)[]} */
  const board = new Array(BOARD_SIZE).fill(null)
  for (let y = 0; y < RANKS; y += 1) {
    const row = FEN_LIKE_START[RANKS - 1 - y]
    for (let x = 0; x < FILES; x += 1) {
      const ch = row[x]
      if (ch === undefined || ch === ' ') continue
      const upper = ch === ch.toUpperCase()
      board[y * FILES + x] = { s: upper ? 'red' : 'black', t: ch.toUpperCase() }
    }
  }
  return {
    board,
    turn: 'red',
    ply: 0,
    idlePlies: 0,
    repetitions: {},
  }
}

/** @param {object} state @returns {string} side to move */
export function turnOf(state) {
  return state.turn
}

/** Index of a square on the board array. */
function indexOf(square) {
  return square.y * FILES + square.x
}

/** @param {(Piece|null)[]} board @param {{x:number,y:number}} square @returns {Piece|null} */
function at(board, square) {
  if (square.x < 0 || square.x >= FILES || square.y < 0 || square.y >= RANKS) return null
  return board[indexOf(square)] ?? null
}

/** Stable key for repetition detection. */
export function positionKey(state) {
  const cells = state.board.map((piece) => (piece === null ? '.' : `${piece.s === 'red' ? 'r' : 'b'}${piece.t}`))
  return `${state.turn}|${cells.join('')}`
}

/** Whether a square is inside the given side's palace. */
function inPalace(side, square) {
  if (square.x < 3 || square.x > 5) return false
  return side === 'red' ? square.y >= 0 && square.y <= 2 : square.y >= 7 && square.y <= 9
}

/** Whether a square is on the given side's own half of the river. */
function ownHalf(side, square) {
  return side === 'red' ? square.y <= 4 : square.y >= 5
}

/** Whether a piece has crossed the river into enemy territory. */
function crossedRiver(side, square) {
  return side === 'red' ? square.y >= 5 : square.y <= 4
}

/** Find the king of one side. */
function findKing(board, side) {
  for (let i = 0; i < BOARD_SIZE; i += 1) {
    const piece = board[i]
    if (piece !== null && piece.s === side && piece.t === 'K') {
      return { x: i % FILES, y: Math.floor(i / FILES) }
    }
  }
  return null
}

const ORTHOGONAL = [
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
]

const DIAGONAL = [
  { dx: 1, dy: 1 },
  { dx: 1, dy: -1 },
  { dx: -1, dy: 1 },
  { dx: -1, dy: -1 },
]

/**
 * Pseudo-legal destinations for one piece, ignoring self-check.
 * @param {(Piece|null)[]} board @param {{x:number,y:number}} from
 * @returns {{x:number,y:number}[]}
 */
function pseudoTargets(board, from) {
  const piece = at(board, from)
  if (piece === null) return []
  const side = piece.s
  /** @type {{x:number,y:number}[]} */
  const targets = []
  const push = (x, y) => {
    if (x < 0 || x >= FILES || y < 0 || y >= RANKS) return
    const occupant = board[y * FILES + x]
    if (occupant !== null && occupant.s === side) return
    targets.push({ x, y })
  }

  switch (piece.t) {
    case 'K': {
      for (const step of ORTHOGONAL) {
        const next = { x: from.x + step.dx, y: from.y + step.dy }
        const occupant = at(board, next)
        if (!inPalace(side, next)) continue
        if (occupant !== null && occupant.s === side) continue
        push(next.x, next.y)
      }
      break
    }
    case 'A': {
      for (const step of DIAGONAL) {
        const next = { x: from.x + step.dx, y: from.y + step.dy }
        const occupant = at(board, next)
        if (!inPalace(side, next)) continue
        if (occupant !== null && occupant.s === side) continue
        push(next.x, next.y)
      }
      break
    }
    case 'E': {
      for (const step of DIAGONAL) {
        const next = { x: from.x + step.dx * 2, y: from.y + step.dy * 2 }
        const eye = { x: from.x + step.dx, y: from.y + step.dy }
        if (!ownHalf(side, next)) continue
        if (at(board, eye) !== null) continue
        push(next.x, next.y)
      }
      break
    }
    case 'H': {
      // The horse leg is the orthogonal square in the direction of travel.
      const legs = [
        { dx: 0, dy: 1, far: [{ dx: -1, dy: 2 }, { dx: 1, dy: 2 }] },
        { dx: 0, dy: -1, far: [{ dx: -1, dy: -2 }, { dx: 1, dy: -2 }] },
        { dx: 1, dy: 0, far: [{ dx: 2, dy: -1 }, { dx: 2, dy: 1 }] },
        { dx: -1, dy: 0, far: [{ dx: -2, dy: -1 }, { dx: -2, dy: 1 }] },
      ]
      for (const leg of legs) {
        if (at(board, { x: from.x + leg.dx, y: from.y + leg.dy }) !== null) continue
        for (const far of leg.far) push(from.x + far.dx, from.y + far.dy)
      }
      break
    }
    case 'R':
    case 'C': {
      for (const step of ORTHOGONAL) {
        let x = from.x + step.dx
        let y = from.y + step.dy
        let screened = false
        while (x >= 0 && x < FILES && y >= 0 && y < RANKS) {
          const occupant = board[y * FILES + x]
          if (piece.t === 'R') {
            if (occupant === null) targets.push({ x, y })
            else {
              if (occupant.s !== side) targets.push({ x, y })
              break
            }
          } else if (!screened) {
            if (occupant === null) targets.push({ x, y })
            else screened = true
          } else if (occupant !== null) {
            if (occupant.s !== side) targets.push({ x, y })
            break
          }
          x += step.dx
          y += step.dy
        }
      }
      break
    }
    case 'P': {
      const forward = side === 'red' ? 1 : -1
      push(from.x, from.y + forward)
      if (crossedRiver(side, from)) {
        push(from.x - 1, from.y)
        push(from.x + 1, from.y)
      }
      break
    }
    default:
      break
  }
  return targets
}

/**
 * Whether `side`'s king is attacked by any enemy pseudo-legal move, including
 * the flying-general rule (the two kings may not face each other).
 * @param {(Piece|null)[]} board @param {'red'|'black'} side
 */
export function isInCheck(board, side) {
  const king = findKing(board, side)
  if (king === null) return true
  const enemy = side === 'red' ? 'black' : 'red'
  // Flying general: the two kings must not face each other with nothing between.
  const enemyKing = findKing(board, enemy)
  if (enemyKing !== null && enemyKing.x === king.x) {
    const step = king.y < enemyKing.y ? 1 : -1
    let y = king.y + step
    let blocked = false
    while (y !== enemyKing.y) {
      if (board[y * FILES + king.x] !== null) {
        blocked = true
        break
      }
      y += step
    }
    // Facing kings means both sides are "in check"; the mover cannot expose it.
    if (!blocked) return true
  }
  return isAttacked(board, enemy, king)
}

/** Copy a board array. */
function cloneBoard(board) {
  return board.map((piece) => (piece === null ? null : { s: piece.s, t: piece.t }))
}

/** Apply a pseudo-legal move on a board copy. */
function movedBoard(board, from, to) {
  const next = cloneBoard(board)
  next[indexOf(to)] = next[indexOf(from)]
  next[indexOf(from)] = null
  return next
}

/**
 * Every move the pieces could make, ignoring whether it exposes the mover's king.
 *
 * This is what the window needs to tell a player why a direction is unavailable:
 * a square that the piece can reach but that would leave the king in check must be
 * shown as forbidden rather than silently missing. The model never sees this list --
 * an AI is offered `legalMoves` only, so nothing here can invite an illegal move.
 *
 * @param {object} state
 * @param {number|null} [blind] board index of a piece the mover may not use
 * @returns {{from:{x:number,y:number},to:{x:number,y:number},piece:Piece,capture:Piece|null}[]}
 */
export function pseudoMoves(state, blind = null) {
  const board = state.board
  const side = state.turn
  /** @type {any[]} */
  const moves = []
  for (let i = 0; i < BOARD_SIZE; i += 1) {
    const piece = board[i]
    if (piece === null || piece.s !== side) continue
    if (blind !== null && i === blind) continue
    const from = { x: i % FILES, y: Math.floor(i / FILES) }
    for (const to of pseudoTargets(board, from)) {
      const capture = at(board, to)
      // A king that would capture the enemy king is never a real move: the
      // enemy king is not capturable, checkmate ends the game first.
      if (capture !== null && capture.t === 'K') continue
      moves.push({ from, to, piece, capture: capture ?? null })
    }
  }
  return moves
}

/**
 * All legal moves for the side to move.
 * `blind` optionally hides one piece (by board index) from the mover, which is
 * how a pinned or zeroed piece is modeled.
 * @param {object} state
 * @param {number|null} [blind] board index of a piece the mover may not use
 * @returns {{from:{x:number,y:number},to:{x:number,y:number},piece:Piece,capture:Piece|null}[]}
 */
export function legalMoves(state, blind = null) {
  const board = state.board
  const side = state.turn
  return pseudoMoves(state, blind).filter(
    (move) => !isInCheck(movedBoard(board, move.from, move.to), side),
  )
}

/**
 * Whether a square is attacked by `side`, ignoring the attacker's own king
 * safety. Used to decide whether a king move is legal and for the flying
 * general rule.
 * @param {(Piece|null)[]} board
 * @param {'red'|'black'} side
 * @param {{x:number,y:number}} square
 * @param {number|null} [blind]
 */
export function isAttacked(board, side, square, blind = null) {
  for (let i = 0; i < BOARD_SIZE; i += 1) {
    if (blind !== null && i === blind) continue
    const piece = board[i]
    if (piece === null || piece.s !== side) continue
    const from = { x: i % FILES, y: Math.floor(i / FILES) }
    for (const target of pseudoTargets(board, from)) {
      if (sameSquare(target, square)) return true
    }
  }
  return false
}

/**
 * Validate and apply a move.
 * @param {object} state
 * @param {{from:{x:number,y:number},to:{x:number,y:number}}} move
 * @returns {object} next state
 */
export function applyMove(state, move) {
  const legal = legalMoves(state).find(
    (candidate) => sameSquare(candidate.from, move.from) && sameSquare(candidate.to, move.to),
  )
  if (legal === undefined) {
    throw new RuleError(
      `illegal move ${toSquare(move.from.x, move.from.y)}${toSquare(move.to.x, move.to.y)}`,
    )
  }
  const next = movedBoard(state.board, move.from, move.to)
  const idlePlies = legal.capture === null && legal.piece.t !== 'P' ? state.idlePlies + 1 : 0
  const nextTurn = state.turn === 'red' ? 'black' : 'red'
  const ply = state.ply + 1
  const repetitions = { ...state.repetitions }
  const key = positionKey({ board: next, turn: nextTurn })
  repetitions[key] = (repetitions[key] ?? 0) + 1
  return { board: next, turn: nextTurn, ply, idlePlies, repetitions }
}

/**
 * Terminal result from already-computed facts. Pure, so the draw and
 * no-legal-move branches are directly testable.
 * @param {{moveCount:number, inCheck:boolean, side:'red'|'black', repeatCount:number, idlePlies:number}} facts
 * @returns {{winner: 'red'|'black'|'draw', reason: string} | null}
 */
export function terminalResult(facts) {
  if (facts.moveCount === 0) {
    const winner = facts.side === 'red' ? 'black' : 'red'
    return { winner, reason: facts.inCheck ? 'checkmate' : 'stalemate' }
  }
  if (facts.repeatCount >= DRAW_REPETITIONS) return { winner: 'draw', reason: 'repetition' }
  if (facts.idlePlies >= DRAW_IDLE_PLIES) return { winner: 'draw', reason: 'idle' }
  return null
}

/**
 * Terminal result, or null while the game continues.
 * Stalemate is a loss for the side with no legal move, as in Xiangqi.
 * @param {object} state
 * @returns {{winner: 'red'|'black'|'draw', reason: string} | null}
 */
export function outcome(state) {
  const side = state.turn
  const moves = legalMoves(state)
  const repeatCount = (state.repetitions[positionKey(state)] ?? 0) + 1
  return terminalResult({
    moveCount: moves.length,
    inCheck: isInCheck(state.board, side),
    side,
    repeatCount,
    idlePlies: state.idlePlies,
  })
}

/** Canonical coordinate notation for a move. */
export function formatMove(_state, move) {
  return `${toSquare(move.from.x, move.from.y)}${toSquare(move.to.x, move.to.y)}`
}

/** Parse coordinate notation. */
export function parseMove(state, text) {
  const { from, to } = parseMovePair(text)
  return { from, to }
}

/** Display metadata for one piece. */
export function describePiece(piece) {
  if (piece === null || piece === undefined) return { glyph: '', name: 'empty', zh: '' }
  const meta = KINDS[piece.t]
  return { glyph: meta.glyph[piece.s], name: `${piece.s} ${meta.name[piece.s]}`, zh: meta.zh[piece.s] }
}

/**
 * Model-facing ASCII board. Red pieces are uppercase glyphs, black lowercase,
 * and every file/rank is labelled so a model can read coordinates directly.
 * @param {object} state
 */
export function renderText(state) {
  const lines = []
  lines.push('   a b c d e f g h i')
  for (let y = RANKS - 1; y >= 0; y -= 1) {
    const cells = []
    for (let x = 0; x < FILES; x += 1) {
      const piece = state.board[y * FILES + x]
      if (piece === null) cells.push('.')
      else cells.push(piece.s === 'red' ? KINDS[piece.t].glyph.red : KINDS[piece.t].glyph.black)
    }
    lines.push(`${y}  ${cells.join(' ')}`)
  }
  // No `turn:`/`ply:` trailer: the prompt's own header already states whose turn
  // it is and which move this is, so repeating it only cost tokens on every turn
  // and gave the model two ways to say the same thing.
  return lines.join('\n')
}

/** Compact one-line board summary used by the platform status API. */
export function renderCompact(state) {
  return state.board.map((piece) => {
    if (piece === null) return null
    return { s: piece.s, t: piece.t }
  })
}

/** The exported rules module consumed by the coordinator. */
export const chessRules = {
  id: 'xiangqi',
  title: { en: 'Chinese chess', zh: '中国象棋' },
  sides: SIDES,
  geometry,
  createInitialState,
  turnOf,
  positionKey,
  legalMoves,
  applyMove,
  outcome,
  formatMove,
  parseMove,
  renderText,
  renderCompact,
  describePiece,
  isInCheck,
  pseudoMoves,
  /** Squares helper reused by the client renderer. */
  toSquare,
}

export default chessRules
