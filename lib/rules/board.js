/**
 * Generic board-game contract shared by the rule engines and the coordinator.
 *
 * A rules module is a plain object (no classes, no DSH imports) so it can be
 * unit-tested and reused outside the Harness:
 *
 *   interface Rules {
 *     id: string
 *     title: { en: string, zh: string }
 *     sides: readonly string[]            // e.g. ['red', 'black']
 *     geometry: { files, ranks, family }  // board shape and how to draw it
 *     createInitialState(): State
 *     turnOf(state): string               // side to move
 *     positionKey(state): string          // stable key for repetition detection
 *     legalMoves(state): Move[]           // empty when the game is over
 *     applyMove(state, move): State       // pure; throws RuleError when illegal
 *     outcome(state): Outcome | null      // null while the game continues
 *     formatMove(state, move): string     // canonical coordinate notation
 *     parseMove(state, text): Move        // inverse of formatMove
 *     renderText(state): string           // model-facing board, for the prompt
 *     renderCompact(state): CompactBoard  // board array, for the window
 *     isInCheck(board, side): boolean     // board, NOT state: see below
 *     describePiece(piece): { glyph, name }
 *   }
 *
 * `State` is a JSON-safe plain object owned by the rules module; the platform
 * only stores it and hands it back. A move is `${from}${to}`, each square being
 * `${file}${rank}` with `file` a lowercase letter and `rank` a decimal digit, so
 * a xiangqi opening is `b0c2`.
 *
 * Two of these are easy to miss and were missing from this document for a long
 * time while the coordinator already used them:
 *
 * - `renderCompact(state)` returns the board as a flat array of
 *   `{ side, type }`-bearing cells or null, indexed `rank * files + file`. The
 *   window renders it directly and replays history without shipping the rules.
 * - `isInCheck(board, side)` takes the compact BOARD, not the game state. The
 *   snapshot calls it per player to flag a king that is attacked.
 *
 * `geometry.family` selects how the window draws the board: `'xiangqi'` adds the
 * river and the palace diagonals, `'grid'` is a plain lattice. A game that adds a
 * family must also add its decoration to the client.
 */

/** Error raised for an illegal or malformed move. */
export class RuleError extends Error {
  /** @param {string} message @param {string} [code] */
  constructor(message, code = 'illegal-move') {
    super(message)
    this.name = 'RuleError'
    this.code = code
  }
}

/** Default board shape, so the helpers work without a geometry argument. */
export const DEFAULT_FILES = 9
export const DEFAULT_RANKS = 10

/** The widest supported rank digit; squares are letters + one digit. */
const MAX_WIDTH = 26

/**
 * Convert `{x, y}` to square notation (`a0`).
 *
 * `files`/`ranks` default to the xiangqi board so existing callers are
 * unchanged, but a game with a larger board passes its own geometry.
 */
export function toSquare(x, y, files = DEFAULT_FILES, ranks = DEFAULT_RANKS) {
  if (!Number.isInteger(x) || !Number.isInteger(y)
    || x < 0 || x >= files || y < 0 || y >= ranks) {
    throw new RuleError(`square out of range: ${x},${y} on ${files}x${ranks}`, 'bad-square')
  }
  const file = String.fromCharCode(97 + x)
  // A board taller than ten ranks needs more than one digit; keep the notation
  // unambiguous rather than silently truncating to a single character.
  return `${file}${y}`
}

/** Parse square notation into `{x, y}`. */
export function fromSquare(square, files = DEFAULT_FILES, ranks = DEFAULT_RANKS) {
  const match = /^([a-z])([0-9]+)$/.exec(String(square ?? '').trim().toLowerCase())
  if (match === null) throw new RuleError(`bad square: ${String(square)}`, 'bad-square')
  const x = match[1].charCodeAt(0) - 97
  const y = Number(match[2])
  if (x >= files || y >= ranks) {
    throw new RuleError(`square out of range: ${String(square)} on ${files}x${ranks}`, 'bad-square')
  }
  return { x, y }
}

/** Parse `e0e1`-style move text into `{ from, to }`. */
export function parseMovePair(text, files = DEFAULT_FILES, ranks = DEFAULT_RANKS) {
  const raw = String(text ?? '').trim().toLowerCase().replace(/[\s,;]/g, '')
  const match = /^([a-z][0-9]+)[-]?([a-z][0-9]+)$/.exec(raw)
  if (match === null || match[1].length > MAX_WIDTH) {
    throw new RuleError(`bad move text: ${String(text)}`, 'bad-move')
  }
  // Split an odd-length run such as `a0a1` at the point both halves parse. A
  // two-digit rank makes the boundary ambiguous, so try each split from the end.
  const body = match[0]
  const cut = body.search(/[-]|[a-z][0-9]+[a-z]/)
  const separator = body.indexOf('-')
  if (separator > 0) {
    return {
      from: fromSquare(body.slice(0, separator), files, ranks),
      to: fromSquare(body.slice(separator + 1), files, ranks),
    }
  }
  // No separator: `a0a1`, or `a10a11` on a tall board. Find the split by
  // validating both halves.
  for (let index = 1; index < body.length; index += 1) {
    const left = body.slice(0, index)
    const right = body.slice(index)
    if (!/^[a-z][0-9]+$/.test(left) || !/^[a-z][0-9]+$/.test(right)) continue
    try {
      return {
        from: fromSquare(left, files, ranks),
        to: fromSquare(right, files, ranks),
      }
    } catch {
      // Not this split; try the next one.
    }
  }
  throw new RuleError(`bad move text: ${String(text)}`, 'bad-move')
}

/** Compare two squares. */
export function sameSquare(a, b) {
  return a !== undefined && b !== undefined && a.x === b.x && a.y === b.y
}
