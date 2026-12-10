/**
 * The games this arena can host.
 *
 * One entry per rules module. Adding a game is a two-part act:
 *
 *   1. write a rules module that satisfies the contract in `rules/board.js`;
 *   2. add it here.
 *
 * Everything downstream reads this map: the match coordinator resolves a game by
 * id, the `state` route publishes the roster to the window, and the new-match form
 * offers it. The window renders whatever `geometry.family` the entry declares, so
 * a plain-lattice game needs nothing on the client side.
 *
 * The registry is deliberately a plain object rather than a plugin hook: a game is
 * a pure rules module with no lifecycle, so there is nothing to load or unload.
 */

import { chessRules } from './rules/xiangqi.js'

/** Every playable game, keyed by id. */
export const GAMES = Object.freeze({
  [chessRules.id]: chessRules,
})

/** Order the games are offered in the new-match form. */
const ORDER = [chessRules.id]

/**
 * Resolve a game by id.
 *
 * The default matters: older clients and the resume path send no `gameId`, and
 * before this existed every match was Chinese chess by construction.
 *
 * @param {string} [gameId]
 * @returns {object} a rules module
 */
export function rulesFor(gameId) {
  if (typeof gameId === 'string' && Object.hasOwn(GAMES, gameId)) return GAMES[gameId]
  return GAMES[ORDER[0]]
}

/** Whether the id names a game this arena can play. */
export function hasGame(gameId) {
  return typeof gameId === 'string' && Object.hasOwn(GAMES, gameId)
}

/**
 * The roster the window sees.
 *
 * Only identity, title and geometry: the rules themselves never leave the Host,
 * and a client only needs the shape to draw a board.
 *
 * @returns {Array<{id: string, title: object, geometry: object}>}
 */
export function listGames() {
  return ORDER.map((id) => {
    const rules = GAMES[id]
    return { id, title: rules.title, geometry: rules.geometry ?? null }
  })
}
