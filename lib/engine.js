/**
 * Arena engine: the platform coordinator.
 *
 * Owns the live match table, schedules whose turn it is, wakes AI sessions,
 * and funnels every move — human click or model tool call — through one
 * validated path (`match.playMove`).
 *
 * Everything DSH-specific sits behind the `host` adapter passed to the
 * constructor, so this module is testable with a scripted fake host:
 *
 *   host.createPlayer({name, model, systemPrompt}) -> Promise<{sessionId}>
 *   host.wake({sessionId, text, matchId, side})    -> Promise<{moved: boolean}>
 *   host.armTools({sessionId, matchId, side, hooks}) -> () => void
 *   host.selectModel({sessionId, model})           -> Promise<void>
 *   host.listModels()                              -> Promise<ModelCatalog>
 *   host.retirePlayers(match, reason)               -> Promise<void> (optional)
 *   host.announce(match, message)                  -> void   (optional)
 *   host.changed()                                 -> void   (optional)
 */

import {
  ArenaError,
  MATCH_STATUS,
  abortMatch,
  createMatch,
  currentPlayer,
  playerOf,
  playMove,
  snapshot,
  startMatch,
} from './match.js'
import { buildTurnPrompt, describeResult } from './players.js'
import { defaultPromptSettings } from './prompts.js'

/** Games this build ships. */
export const GAMES = {
  xiangqi: 'xiangqi',
}

/** Turn watchdog: an AI player that has not moved after this long is nudged. */
const TURN_WATCHDOG_MS = 10 * 60 * 1000

/**
 * @typedef {object} EngineOptions
 * @property {Record<string, object>} rulesById
 * @property {object} store a MatchStore-shaped object
 * @property {object} host DSH adapter (see module doc)
 * @property {(message: string, error?: unknown) => void} [warn]
 */

export class ArenaEngine {
  /** @param {EngineOptions} options */
  constructor({ rulesById, defaultGameId, store, host, warn, prompts, timeoutPolicy }) {
    this.rulesById = rulesById
    // A persisted match may name a game this build no longer ships. Falling back
    // to a named game (`xiangqi`) would render the wrong board for that match;
    // the first registered game is the honest default.
    this.defaultGameId = defaultGameId ?? Object.keys(rulesById)[0]
    this.store = store
    this.host = host
    this.warn = warn ?? (() => {})
    /** Prompt configuration; replaced live when the plugin page saves. */
    this.prompts = prompts ?? defaultPromptSettings()
    /**
     * Turn-timeout policy, read per turn so a change lands on the next turn.
     * @type {() => {timeoutMs: number, action: string, retryCount: number}}
     */
    this.timeoutPolicy = timeoutPolicy ?? (() => ({ timeoutMs: 0, action: 'wait', retryCount: 0 }))
    /** @type {Map<string, object>} live matches by id */
    this.matches = new Map()
    /** @type {Map<string, Promise<void>>} per-match turn chain */
    this.chains = new Map()
    /** @type {Map<string, () => void>} tool disposers keyed by match id */
    this.toolDisposers = new Map()
    /** @type {Map<string, {moved: boolean, timer: any}>} */
    this.turnState = new Map()
    /**
     * Timeout retries already spent, keyed by `match:ply:side`.
     *
     * The key includes the ply, so a turn that finally produces a move starts from a
     * clean budget while a seat that keeps stalling runs out of it.
     * @type {Map<string, number>}
     */
    this.turnRetries = new Map()
    this.closed = false
  }

  /**
   * Replace the prompt configuration.
   * Applies to the next turn; already-sent messages are unaffected.
   * @param {object} next normalized prompt settings
   */
  setPrompts(next) {
    this.prompts = next
  }

  /** Load persisted matches into memory. */
  async init() {
    // A previous crash can leave half-written temp files beside the document.
    if (typeof this.store.sweepTempFiles === 'function') {
      await this.store.sweepTempFiles().catch(() => 0)
    }
    const stored = await this.store.list()
    for (const match of stored) {
      // A match that was running when the process stopped cannot resume its
      // pending AI turn: its session may be gone and its turn timing is
      // unknown. Park it as aborted so the user can start a fresh one instead
      // of a window that silently waits forever.
      if (match.status === MATCH_STATUS.active || match.status === MATCH_STATUS.pending) {
        match.status = MATCH_STATUS.aborted
        match.lastError = 'restart'
        match.updatedAt = Date.now()
        await this.store.put(match)
      }
      this.matches.set(match.id, match)
    }
    return this
  }

  /** Stop scheduling, dispose every tool registration, and mark matches aborted. */
  async close() {
    this.closed = true
    for (const dispose of this.toolDisposers.values()) {
      try {
        dispose()
      } catch (error) {
        this.warn('arena: disposing a tool registration failed', error)
      }
    }
    this.toolDisposers.clear()
    for (const state of this.turnState.values()) clearTimeout(state.timer)
    this.turnState.clear()
    for (const match of this.matches.values()) {
      if (match.status === MATCH_STATUS.active) {
        match.status = MATCH_STATUS.aborted
        match.lastError = 'unloaded'
        match.updatedAt = Date.now()
        await this.store.put(match).catch(() => {})
      }
    }
  }

  /** Rules module for a match, or undefined when the game is unknown. */
  rulesFor(gameId) {
    return this.rulesById[gameId]
  }

  /** Rules for a match whose game is missing, so a snapshot never throws. */
  fallbackRules() {
    return this.rulesById[this.defaultGameId]
  }

  /** Public snapshot list for the client, newest first. */
  listSnapshots() {
    return [...this.matches.values()]
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .map((match) => snapshot(match, this.rulesFor(match.gameId) ?? this.fallbackRules()))
  }

  /** One snapshot by id. */
  snapshotOf(id) {
    const match = this.matches.get(id)
    if (match === undefined) return undefined
    return snapshot(match, this.rulesFor(match.gameId) ?? this.fallbackRules())
  }

  /** The match a given session belongs to, if any. */
  matchOfSession(sessionId) {
    for (const match of this.matches.values()) {
      if (match.players.some((player) => player.sessionId === sessionId)) return match
    }
    return undefined
  }

  /** Model catalog for the start dialog. */
  listModels() {
    return this.host.listModels()
  }

  /**
   * Create and (when `autoStart`) begin a match.
   * @param {object} request
   * @param {string} request.gameId
   * @param {{kind:'human'|'ai', model?: {provider:string,model:string}, name?: string}} request.red
   * @param {{kind:'human'|'ai', model?: {provider:string,model:string}, name?: string}} request.black
   * @param {string} [request.workspaceId] workspace the player sessions join
   * @param {boolean} [request.autoStart]
   */
  async createMatch(request) {
    const rules = this.rulesFor(request.gameId)
    if (rules === undefined) throw new ArenaError(`unknown game ${request.gameId}`, 'unknown-game')
    const sides = [
      { side: 'red', seat: request.red },
      { side: 'black', seat: request.black },
    ]
    for (const { side, seat } of sides) {
      if (seat === undefined || seat === null) throw new ArenaError(`missing ${side} player`, 'bad-request')
      if (seat.kind !== 'human' && seat.kind !== 'ai') {
        throw new ArenaError(`${side} player kind must be human or ai`, 'bad-request')
      }
      if (seat.kind === 'ai') {
        const model = seat.model
        if (model === undefined || model === null
          || typeof model.provider !== 'string' || typeof model.model !== 'string'
          || model.provider === '' || model.model === '') {
          throw new ArenaError(`${side} AI player needs a provider and model`, 'bad-request')
        }
      }
    }

    const match = createMatch({
      rules,
      players: sides.map(({ side, seat }) => ({
        side,
        kind: seat.kind,
        // A human seat keeps an empty name when none was given, so the client
        // can label it in the user's own language instead of baking in English.
        name: seat.name ?? (seat.kind === 'human' ? '' : defaultAiName(rules, side)),
        sessionId: null,
        model: seat.kind === 'ai' ? { provider: seat.model.provider, model: seat.model.model } : null,
      })),
    })

    // Create the AI sessions before announcing the match, so a failure leaves
    // no half-built match in the list.
    for (const { side, seat } of sides) {
      if (seat.kind !== 'ai') continue
      const participant = playerOf(match, side)
      try {
        const created = await this.host.createPlayer({
          matchId: match.id,
          workspaceId: request.workspaceId,
          side,
          name: participant.name,
          model: {
            provider: seat.model.provider,
            model: seat.model.model,
            reasoningEffort: seat.model.reasoningEffort,
          },
          rules,
        })
        participant.sessionId = created.sessionId
        participant.model = { provider: seat.model.provider, model: seat.model.model }
      } catch (error) {
        throw new ArenaError(
          `could not create the ${side} player session: ${error instanceof Error ? error.message : String(error)}`,
          'player-session-failed',
        )
      }
    }

    this.matches.set(match.id, match)
    await this.store.put(match)
    this.host.changed?.()

    if (request.autoStart !== false) await this.begin(match.id)
    return this.snapshotOf(match.id)
  }

  /** Start a pending match and schedule its first turn. */
  async begin(id) {
    const match = this.matches.get(id)
    if (match === undefined) throw new ArenaError(`no match ${id}`, 'not-found')
    if (match.status === MATCH_STATUS.finished) throw new ArenaError('the match already finished', 'finished')
    if (match.status === MATCH_STATUS.active) return this.snapshotOf(id)

    startMatch(match)
    await this.store.put(match)
    this.host.changed?.()
    this.schedule(id)
    return this.snapshotOf(id)
  }

  /** Abort a match and release its tool registrations. */
  async abort(id, reason = 'user') {
    const match = this.matches.get(id)
    if (match === undefined) throw new ArenaError(`no match ${id}`, 'not-found')
    abortMatch(match, reason)
    await this.endMatchSeats(match, { winner: null, reason: 'aborted' })
    await this.retirePlayers(match, 'aborted')
    await this.store.put(match)
    this.host.changed?.()
    return this.snapshotOf(id)
  }

  /** Remove a finished or aborted match from the store. */
  async forget(id) {
    const match = this.matches.get(id)
    if (match === undefined) return false
    if (match.status === MATCH_STATUS.active) throw new ArenaError('cannot forget a running match', 'active')
    this.disposeTools(id)
    // Also covers a match that reached a terminal state before retirement existed.
    await this.retirePlayers(match, 'forgotten')
    this.matches.delete(id)
    await this.store.remove(id)
    this.host.changed?.()
    return true
  }

  /**
   * Apply a move from a human player in the floating window.
   * @param {string} id match id
   * @param {string} side side the caller claims to control
   * @param {{from:string,to:string}} move
   */
  async humanMove(id, side, move) {
    const match = this.matches.get(id)
    if (match === undefined) throw new ArenaError(`no match ${id}`, 'not-found')
    const participant = playerOf(match, side)
    if (participant === undefined) throw new ArenaError(`no ${side} player`, 'bad-request')
    if (participant.kind !== 'human') {
      throw new ArenaError(`the ${side} player is an AI session and moves on its own`, 'not-human')
    }
    const applied = await this.applyMove(match, side, `${move?.from ?? ''}${move?.to ?? ''}`)
    return this.snapshotOf(applied.match.id)
  }

  /**
   * One write path for both callers.
   *
   * Every accepted move — a click in the floating window or a model's tool
   * call — arrives here, so persistence, scheduling and terminal detection
   * happen exactly once. Returns the notation and terminal result for the
   * caller's own reporting.
   *
   * @param {object} match
   * @param {string} side
   * @param {string} text coordinate notation such as `b2b9`
   * @returns {Promise<{match: object, notation: string, result: object|null}>}
   */
  async applyMove(match, side, text) {
    const rules = this.rulesFor(match.gameId)
    let applied
    try {
      applied = playMove(match, rules, side, text)
    } catch (error) {
      if (error instanceof ArenaError) throw error
      throw new ArenaError(error instanceof Error ? error.message : String(error), 'illegal-move')
    }
    const participant = playerOf(match, side)
    if (participant !== undefined) {
      participant.status = 'idle'
      participant.lastError = null
    }
    await this.store.put(match)
    this.host.changed?.()
    if (applied.result !== null) {
      // The match is decided: no seat is "thinking" any more.
      for (const player of match.players) {
        if (player.status !== 'error') player.status = 'idle'
      }
      await this.endMatchSeats(match, {
        winner: applied.result.winner,
        reason: applied.result.reason,
        by: side,
      })
      await this.retirePlayers(match, 'finished')
      this.host.announce?.(match, `Match over: ${describeResult(applied.result)}.`)
    } else {
      this.schedule(match.id)
    }
    return { match, notation: applied.notation, result: applied.result }
  }

  /**
   * Apply a move on behalf of an AI session's tool call, resolving the match
   * and side from the session that called it.
   * @param {string} matchId
   * @param {string} side
   * @param {{from: string, to: string}} move
   */
  async submitAiMove(matchId, side, move) {
    const match = this.matches.get(matchId)
    if (match === undefined) throw new ArenaError(`match ${matchId} is no longer running`, 'not-found')
    return this.applyMove(match, side, `${move.from}${move.to}`)
  }

  /** A player resigned. */
  async resign(id, side) {
    const match = this.matches.get(id)
    if (match === undefined) throw new ArenaError(`no match ${id}`, 'not-found')
    if (match.status !== MATCH_STATUS.active) throw new ArenaError('the match is not running', 'not-active')
    const winner = side === 'red' ? 'black' : 'red'
    match.status = MATCH_STATUS.finished
    match.result = { winner, reason: 'resign' }
    match.updatedAt = Date.now()
    // Both seats return to idle: the match is over, so "thinking" would be a
    // lie in the monitor.
    for (const player of match.players) {
      if (player.status !== 'error') player.status = 'idle'
    }
    await this.endMatchSeats(match, { winner, reason: 'resign', by: side })
    await this.retirePlayers(match, 'resigned')
    await this.store.put(match)
    this.host.changed?.()
    this.host.announce?.(match, `${side === 'red' ? 'Red' : 'Black'} resigned.`)
    return this.snapshotOf(id)
  }

  /**
     * Stop whatever a seat is still doing for a match that just ended.
     *
     * A seat can be mid-turn when the other side resigns or the match is aborted. If
     * its move tool disappeared at that moment the model would see an unknown-tool
     * error it cannot explain and keep guessing. Instead the seat is told the match is
     * over and its turn is cut short; the tools stay armed until that turn settles (see
     * `driveAiTurn`) so a late call still gets an explanation.
     *
     * The seat whose own action ended the match (its move, its resignation, its
     * timeout) is allowed to finish its own turn; its tools are disposed when it
     * settles.
     *
     * @param {object} match
     * @param {{winner: string|null, reason: string, by?: string}} ending
     */
  async endMatchSeats(match, ending) {
    const state = this.turnState.get(match.id)
    if (state === undefined) {
      this.disposeTools(match.id)
      return
    }
    const inFlight = state.key.split(':').pop()
    if (ending.by === inFlight) return
    if (typeof this.host.interruptTurn === 'function') {
      try {
        await this.host.interruptTurn(match, { ...ending, side: inFlight })
      } catch (error) {
        this.warn('arena: could not interrupt the seat that was still thinking', error)
      }
    }
    // Tools stay armed until that turn settles: the seat may still try a move, and an
    // answer that says the match is over beats a tool that no longer exists.
  }

  /**
     * Hand the seat sessions back once the match can no longer move.
   *
   * A seat is a real conversation in the user's workspace, so a finished match that
   * keeps it leaves a growing row of identically named entries in the sidebar. The
   * adapter decides what "back" means (the Host archives them); a failure here is
   * reported but must never change the outcome of the match itself.
   */
  async retirePlayers(match, reason) {
    if (typeof this.host.retirePlayers !== 'function') return
    try {
      await this.host.retirePlayers(match, reason)
    } catch (error) {
      this.host.announce?.(
        match,
        `Seat cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  /** Serialize work per match so two schedules cannot double-wake a session. */
  enqueue(id, work) {
    const previous = this.chains.get(id) ?? Promise.resolve()
    const next = previous.then(work, work)
    this.chains.set(id, next.then(() => undefined, () => undefined))
    return next
  }

  /**
   * Make sure the side to move gets its chance to move.
   *
   * A human simply waits. An AI session is woken with the board; the move
   * arrives later through its tool call. Scheduling is idempotent per position,
   * so a duplicate call cannot produce two overlapping turns.
   */
  schedule(id) {
    if (this.closed) return
    const match = this.matches.get(id)
    if (match === undefined || match.status !== MATCH_STATUS.active) return
    const turn = currentPlayer(match)
    if (turn === null) return
    if (turn.kind !== 'ai') return

    const key = `${id}:${match.state.ply}:${turn.side}`
    const existing = this.turnState.get(id)
    if (existing !== undefined && existing.key === key) return
    if (existing !== undefined) clearTimeout(existing.timer)

    const state = { key, moved: false, timer: undefined }
    this.turnState.set(id, state)
    // The watchdog only narrates; it must use the same limit the wake timer enforces,
    // and stay silent when the user chose no limit at all.
    const limit = this.timeoutLimit()
    if (limit > 0) {
      state.timer = setTimeout(() => {
        const live = this.turnState.get(id)
        if (live !== state || state.moved) return
        this.warn(`arena: the ${turn.side} player did not move within the watchdog window`)
      }, limit)
      state.timer?.unref?.()
    }

    void this.enqueue(id, () => this.driveAiTurn(match, turn, state)).catch((error) => {
      this.warn('arena: driving a turn failed', error)
    })
  }

  /** The configured turn limit in milliseconds; 0 means no limit. */
  timeoutLimit() {
    try {
      const value = this.timeoutPolicy()?.timeoutMs
      return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
    } catch {
      return 0
    }
  }

  /** The configured action for a turn that ran out of time. */
  timeoutAction() {
    try {
      return this.timeoutPolicy()?.action ?? 'wait'
    } catch {
      return 'wait'
    }
  }

  /**
   * End a match because one side ran out of time.
   *
   * Recorded with the same shape as a resignation, so the window needs no new branch:
   * the winner is the other side and the reason is `timeout`.
   */
  async forfeitOnTimeout(match, side) {
    if (match.status !== MATCH_STATUS.active) return
    const winner = side === 'red' ? 'black' : 'red'
    match.status = MATCH_STATUS.finished
    match.result = { winner, reason: 'timeout' }
    match.updatedAt = Date.now()
    for (const player of match.players) {
      if (player.status !== 'error') player.status = 'idle'
    }
    await this.endMatchSeats(match, { winner, reason: 'timeout', by: side })
    await this.retirePlayers(match, 'timeout')
    await this.store.put(match).catch(() => {})
    this.host.changed?.()
    this.host.announce?.(match, `${side === 'red' ? 'Red' : 'Black'} ran out of time.`)
  }

  /** Wake one AI session, arm its tools, and record whether it moved. */
  async driveAiTurn(match, turn, state) {
    if (this.closed || match.status !== MATCH_STATUS.active) return
    if (match.state.turn !== turn.side) return
    const rules = this.rulesFor(match.gameId)
    const participant = playerOf(match, turn.side)
    participant.status = 'thinking'
    this.host.changed?.()

    // The authoritative "did this side move" signal is the match itself: the
    // platform records every accepted move, so the ply tells the truth even if
    // a session's durable events arrive late or are interrupted.
    const plyBefore = match.state.ply
    const turnBefore = match.state.turn

    // Arming happens inside the guarded region: a rejected tool registration
    // must surface as this seat's error instead of leaving the match stuck in
    // "thinking" with no explanation.
    try {
      this.armTools(match, turn.side)
    } catch (error) {
      participant.status = 'error'
      participant.lastError = `could not arm this player's tools: ${
        error instanceof Error ? error.message : String(error)
      }`
      this.warn(`arena: arming tools for the ${turn.side} player failed`, error)
      this.host.changed?.()
      await this.store.put(match).catch(() => {})
      return
    }

    try {
      const outcome = await this.host.wake({
        sessionId: turn.sessionId,
        matchId: match.id,
        side: turn.side,
        text: buildTurnPrompt({ match, rules, side: turn.side, prompts: this.prompts }),
        isCurrent: () => match.status === MATCH_STATUS.active
          && match.state.turn === turn.side
          && this.matches.get(match.id) === match,
      })
      const movedByState = match.state.ply > plyBefore || match.state.turn !== turnBefore
        || match.status === MATCH_STATUS.finished
      if (outcome?.moved === true || movedByState) {
        state.moved = true
        this.turnRetries.delete(state.key)
        return
      }
      if (this.closed) return

      // The seat ran out of time. What happens next is the user's choice, not ours.
      if (outcome?.timedOut === true) {
        if (match.status !== MATCH_STATUS.active) return
        const action = this.timeoutAction()
        if (action === 'retry') {
          const allowed = Math.max(0, Number(this.timeoutPolicy()?.retryCount ?? 0))
          const spent = this.turnRetries.get(state.key) ?? 0
          if (spent < allowed) {
            this.turnRetries.set(state.key, spent + 1)
            this.warn(`arena: retrying the ${turn.side} player (${spent + 1}/${allowed})`)
            participant.status = 'thinking'
            this.host.changed?.()
            await this.store.put(match).catch(() => {})
            // Re-enter through the normal scheduler so the retry behaves exactly like a
            // fresh turn: re-armed tools, a new prompt, a new timer.
            this.turnState.delete(match.id)
            clearTimeout(state.timer)
            this.schedule(match.id)
            return
          }
        }
        if (action === 'forfeit' || action === 'retry') {
          await this.forfeitOnTimeout(match, turn.side)
          return
        }
        // 'wait': leave the match where it is and say so on the seat.
        participant.status = 'error'
        participant.lastError = 'timeout'
        this.host.changed?.()
        await this.store.put(match).catch(() => {})
        return
      }
      if (match.status !== MATCH_STATUS.active) {
        // The match ended while this seat was thinking (e.g. the opponent
        // resigned); clear the transient status instead of leaving it stuck.
        if (participant.status === 'thinking') participant.status = 'idle'
        this.host.changed?.()
        return
      }
      if (match.state.turn !== turn.side) return
      // The model ended its turn without calling the move tool.
      participant.status = 'error'
      participant.lastError = 'no-move'
      this.host.changed?.()
      await this.store.put(match)
    } catch (error) {
      if (this.closed || this.matches.get(match.id) !== match) return
      const movedByState = match.state.ply > plyBefore || match.status === MATCH_STATUS.finished
      if (movedByState) {
        state.moved = true
        return
      }
      participant.status = 'error'
      participant.lastError = error instanceof Error ? error.message : String(error)
      this.warn(`arena: waking the ${turn.side} session failed`, error)
      this.host.changed?.()
      await this.store.put(match).catch(() => {})
    } finally {
      // When the match ended while this seat was thinking, its tools were kept armed
      // on purpose until this moment (see endMatchSeats).
      if (match.status !== MATCH_STATUS.active) this.disposeTools(match.id)
      const live = this.turnState.get(match.id)
      if (live === state) {
        clearTimeout(live.timer)
        this.turnState.delete(match.id)
      }
    }
  }

  /** Register the move/resign tools on one AI session, once per match. */
  armTools(match, side) {
    const key = `${match.id}:${side}`
    if (this.toolDisposers.has(key)) return
    const participant = playerOf(match, side)
    if (participant?.sessionId == null) return
    const rules = this.rulesFor(match.gameId)
    const dispose = this.host.armTools({
      sessionId: participant.sessionId,
      matchId: match.id,
      side,
      rules,
      hooks: {
        currentMatch: () => (this.matches.get(match.id) === match ? match : undefined),
        // These two callbacks are the platform's single write path. The tool
        // definitions never touch match state themselves.
        submitMove: (move) => this.submitAiMove(match.id, side, move),
        submitResign: (reason) => this.resign(match.id, side).then(() => undefined, (error) => {
          this.warn('arena: resign failed', error)
          throw error
        }),
        onAccepted: () => {
          const state = this.turnState.get(match.id)
          if (state !== undefined) state.moved = true
        },
        onRejected: () => {
          const player = playerOf(match, side)
          if (player !== undefined) player.status = 'thinking'
          this.host.changed?.()
        },
      },
    })
    if (typeof dispose === 'function') this.toolDisposers.set(key, dispose)
  }

  /** Remove every tool registration for a match. */
  disposeTools(id) {
    for (const [key, dispose] of [...this.toolDisposers.entries()]) {
      if (!key.startsWith(`${id}:`)) continue
      try {
        dispose()
      } catch (error) {
        this.warn('arena: disposing a tool registration failed', error)
      }
      this.toolDisposers.delete(key)
    }
    const state = this.turnState.get(id)
    if (state !== undefined) {
      clearTimeout(state.timer)
      this.turnState.delete(id)
    }
  }

  /** Attach an extra human seat to an existing match (not used by the first release). */
  describe(id) {
    const match = this.matches.get(id)
    if (match === undefined) throw new ArenaError(`no match ${id}`, 'not-found')
    const rules = this.rulesFor(match.gameId)
    return {
      ...snapshot(match, rules),
      resultText: describeResult(rules, match.result),
      boardText: rules.renderText(match.state),
    }
  }
}

/** Default display name for an AI seat. */
function defaultAiName(_rules, side) {
  return side === 'red' ? 'Red AI' : 'Black AI'
}
