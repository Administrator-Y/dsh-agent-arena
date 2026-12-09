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
 *     createInitialState(): State
 *     turnOf(state): string               // side to move
 *     positionKey(state): string          // stable key for repetition detection
 *     legalMoves(state): Move[]           // empty when the game is over
 *     applyMove(state, move): State       // pure; throws RuleError when illegal
 *     outcome(state): Outcome | null      // null while the game continues
 *     formatMove(state, move): string     // canonical coordinate notation
 *     parseMove(state, text): Move        // inverse of formatMove
 *     renderText(state): string           // model-facing ASCII board
 *     describePiece(piece): { glyph, name }
 *   }
 *
 * `State` is a JSON-safe plain object owned by the rules module; the platform
 * only stores it and hands it back. Coordinates are `${file}${rank}` with
 * `file` in a..` and `rank` a decimal digit, so a move is `e0e1`.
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

/** Convert `{x, y}` to square notation (`a0`). */
export function toSquare(x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 8 || y < 0 || y > 9) {
    throw new RuleError(`square out of range: ${x},${y}`, 'bad-square')
  }
  return `${String.fromCharCode(97 + x)}${y}`
}

/** Parse square notation into `{x, y}`. */
export function fromSquare(square) {
  const match = /^([a-i])([0-9])$/.exec(String(square ?? '').trim().toLowerCase())
  if (match === null) throw new RuleError(`bad square: ${String(square)}`, 'bad-square')
  return { x: match[1].charCodeAt(0) - 97, y: Number(match[2]) }
}

/** Parse `e0e1`-style move text into `{ from, to }`. */
export function parseMovePair(text) {
  const raw = String(text ?? '').trim().toLowerCase().replace(/[\s,;]/g, '')
  const match = /^([a-i][0-9])[-]?([a-i][0-9])$/.exec(raw)
  if (match === null) throw new RuleError(`bad move text: ${String(text)}`, 'bad-move')
  return { from: fromSquare(match[1]), to: fromSquare(match[2]) }
}

/** Compare two squares. */
export function sameSquare(a, b) {
  return a !== undefined && b !== undefined && a.x === b.x && a.y === b.y
}
