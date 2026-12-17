/**
 * Engine self-test with a scripted fake host: full AI-vs-AI and human-vs-AI
 * turn scheduling, no DSH, no network.
 *   ELECTRON_RUN_AS_NODE=1 <node> lib/engine.selftest.mjs
 */

import { chessRules } from './rules/xiangqi.js'
import { ArenaEngine } from './engine.js'
import { MATCH_STATUS } from './match.js'
import { createMoveTool, createResignTool } from './players.js'

let failures = 0
let checks = 0
function check(label, condition, detail) {
  checks += 1
  if (condition) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

async function expectRejects(label, fn, code) {
  try {
    await fn()
  } catch (error) {
    check(label, error.code === code, { got: error.code, message: error.message })
    return
  }
  check(label, false, 'did not reject')
}

/** In-memory store with the MatchStore surface. */
function memoryStore() {
  const matches = new Map()
  return {
    matches,
    async list() {
      return [...matches.values()].map((match) => structuredClone(match))
    },
    async get(id) {
      const value = matches.get(id)
      return value === undefined ? undefined : structuredClone(value)
    },
    async put(match) {
      matches.set(match.id, structuredClone(match))
    },
    async remove(id) {
      matches.delete(id)
    },
  }
}

/** Fake host: AI sessions play from a script; each wake consumes one entry. */
function fakeHost({ scripts = {}, models = [], hold = {} } = {}) {
  const calls = []
  const sessions = new Map()
  const pendingTool = new Map()
  // Wakes a test wants to keep open, keyed by side, so a turn stays in flight.
  const releaseWakes = new Map()
  let sessionCounter = 0
  return {
    calls,
    interruptions: [],
    sessions,
    pendingTool,
    announces: [],
    async listModels() {
      return { default: models[0] ?? null, groups: [], failures: [], routableProviders: [] }
    },
    async createPlayer({ side, name, model }) {
      sessionCounter += 1
      const sessionId = `s-${side}-${sessionCounter}`
      sessions.set(sessionId, { side, name, model })
      return { sessionId }
    },
    armTools({ sessionId, matchId, side, hooks }) {
      calls.push({ kind: 'arm', sessionId, side })
      pendingTool.set(sessionId, { matchId, side, hooks })
      return () => {
        pendingTool.delete(sessionId)
        calls.push({ kind: 'disarm', sessionId, side })
      }
    },
    async wake({ sessionId, text, isCurrent }) {
      calls.push({ kind: 'wake', sessionId, text })
      if (typeof isCurrent === 'function' && !isCurrent()) return { moved: false }
      const armed = pendingTool.get(sessionId)
      if (armed === undefined) return { moved: false }
      // A held wake models a seat that is still thinking: the turn is in flight
      // until the test releases it.
      if (hold[armed.side] === true) {
        hold[armed.side] = false
        await new Promise((resolve) => releaseWakes.set(armed.side, resolve))
        return { moved: false }
      }
      const script = scripts[armed.side] ?? []
      // Each wake consumes the next scripted entry for that side.
      const index = calls.filter((call) => call.kind === 'wake' && call.sessionId === sessionId).length - 1
      const entry = script[index]
      if (entry === undefined) return { moved: false }
      const verdict = armed.hooks.currentMatch()
      if (verdict === undefined) return { moved: false }
      // Simulate the model calling the tool through the engine's own path.
      const result = await this.simulateToolCall(armed, entry)
      if (result?.accepted === true) armed.hooks.onAccepted(result)
      else armed.hooks.onRejected?.()
      return { moved: result?.accepted === true }
    },
    lastEngine: undefined,
    async simulateToolCall(armed, entry) {
      return armed.__call?.(entry)
    },
    announce(match, message) {
      this.announces.push(message)
    },
    /** Release a wake a test is holding, so its turn settles. */
    releaseWake(side) {
      const release = releaseWakes.get(side)
      if (release !== undefined) {
        releaseWakes.delete(side)
        release()
      }
    },
    /** The engine reports a seat it had to interrupt because the match ended. */
    async interruptTurn(match, ending) {
      this.interruptions.push({ matchId: match.id, ...ending })
    },
    changed() {},
  }
}

/** Build an engine whose tool calls route into engine.applyMove. */
function makeEngine({ scripts, models, hold } = {}) {
  const store = memoryStore()
  const host = fakeHost({ scripts, models, hold })
  const engine = new ArenaEngine({
    rulesById: { xiangqi: chessRules },
    store,
    host,
    warn: (message) => console.log(`warn: ${message}`),
  })
  // Route fake tool calls through the engine's single write path.
  const originalArm = host.armTools.bind(host)
  host.armTools = (options) => {
    const armed = pendingToolOf(options)
    const dispose = originalArm(options)
    // Attach a caller the fake wake can use.
    const record = host.pendingTool.get(options.sessionId)
    if (record !== undefined) {
      record.__call = async (entry) => {
        if (entry.resign === true) {
          await engine.resign(options.matchId, options.side)
          return { accepted: false, resigned: true }
        }
        try {
          await engine.applyMove(
            engine.matches.get(options.matchId),
            options.side,
            `${entry.from}${entry.to}`,
          )
          return { accepted: true }
        } catch (error) {
          return { accepted: false, reason: error.message }
        }
      }
    }
    return dispose
  }
  function pendingToolOf(options) {
    return { sessionId: options.sessionId, side: options.side }
  }
  return { engine, store, host }
}

const models = [
  { provider: 'deepseek', model: 'deepseek-chat' },
  { provider: 'deepseek', model: 'deepseek-reasoner' },
]

// --- AI vs AI ---------------------------------------------------------------
{
  const { engine, store } = makeEngine({
    models,
    // Legality is the rules engine's call, so the script uses two verified
    // opening moves per side: a cannon capture and a chariot advance.
    scripts: {
      red: [
        { from: 'b2', to: 'b9' },
        { from: 'h0', to: 'h1' },
      ],
      black: [
        { from: 'a9', to: 'a8' },
        { from: 'a8', to: 'b8' },
      ],
    },
  })
  const view = await engine.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'ai', model: models[0], name: 'Red AI' },
    black: { kind: 'ai', model: models[1], name: 'Black AI' },
  })
  check('match created', view !== null && typeof view.id === 'string')
  check('both sessions bound', view.players.every((player) => typeof player.sessionId === 'string'))
  check('models recorded per side', view.players[0].model.model === 'deepseek-chat', view.players[0].model)
  check('black model distinct', view.players[1].model.model === 'deepseek-reasoner')

  // Let the scheduled turns settle.
  for (let index = 0; index < 60; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    const live = engine.matches.get(view.id)
    if (live.status !== MATCH_STATUS.active) break
    const stored = await store.get(view.id)
    if (stored.history.length >= 2) break
  }
  const live = engine.matches.get(view.id)
  check('AI vs AI produced moves', live.history.length >= 2, live.history.map((move) => move.text))
  check('moves alternate sides', live.history[0]?.side === 'red' && live.history[1]?.side === 'black')
  await engine.close()
}

// --- human vs AI ------------------------------------------------------------
{
  const { engine, store } = makeEngine({
    models,
    scripts: { black: [{ from: 'b9', to: 'c7' }] },
  })
  const view = await engine.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'human', name: 'You' },
    black: { kind: 'ai', model: models[0], name: 'Black AI' },
  })
  check('human seat has no session', view.players[0].sessionId === null)
  check('AI seat has a session', typeof view.players[1].sessionId === 'string')

  const afterHuman = await engine.humanMove(view.id, 'red', { from: 'b2', to: 'b3' })
  // The AI reply may already have landed: scheduling starts as soon as the
  // human move is persisted, so assert the human move is present rather than
  // that it is the only move.
  check('human move applied', afterHuman.history[0]?.text === 'b2b3', afterHuman.history.map((move) => move.text))

  // The AI answer is scheduled; wait for it.
  for (let index = 0; index < 60; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    const stored = await store.get(view.id)
    if (stored !== undefined && stored.history.length >= 2) break
  }
  const live = engine.matches.get(view.id)
  check('AI replied to the human move', live.history.length === 2, live.history.map((move) => move.text))
  check('AI reply came from black', live.history[1]?.side === 'black')

  // A human cannot move for the AI seat.
  await expectRejects(
    'human cannot move for an AI side',
    () => engine.humanMove(view.id, 'black', { from: 'a9', to: 'a8' }),
    'not-human',
  )
  await engine.close()
}

// --- validation -------------------------------------------------------------
{
  const { engine } = makeEngine({ models })
  await expectRejects(
    'AI seat without a model is refused',
    () => engine.createMatch({ gameId: 'xiangqi', red: { kind: 'ai' }, black: { kind: 'human' } }),
    'bad-request',
  )
  await expectRejects(
    'unknown game is refused',
    () => engine.createMatch({ gameId: 'go', red: { kind: 'human' }, black: { kind: 'human' } }),
    'unknown-game',
  )
  const human = await engine.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'human', name: 'P1' },
    black: { kind: 'human', name: 'P2' },
  })
  check('human vs human is allowed', human.status === MATCH_STATUS.active)
  const resign = await engine.resign(human.id, 'red')
  check('resign ends the match', resign.status === MATCH_STATUS.finished)
  check('resign winner is black', resign.result.winner === 'black')
  check('resign reason recorded', resign.result.reason === 'resign')
  await expectRejects('cannot move after finish', () => engine.humanMove(human.id, 'black', { from: 'b9', to: 'c7' }), 'finished')
  const forgotten = await engine.forget(human.id)
  check('finished match can be forgotten', forgotten === true)
  check('forgotten match is gone', engine.snapshotOf(human.id) === undefined)
  await engine.close()
}

// --- restart recovery -------------------------------------------------------
{
  const store = memoryStore()
  const host = fakeHost({ models })
  const ruleSet = { xiangqi: chessRules }
  const first = new ArenaEngine({ rulesById: ruleSet, store, host })
  const view = await first.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'human' },
    black: { kind: 'human' },
  })
  check('pre-restart match is active', view.status === MATCH_STATUS.active)

  const second = new ArenaEngine({ rulesById: ruleSet, store, host })
  await second.init()
  const recovered = second.snapshotOf(view.id)
  check('restarted engine loads stored matches', recovered !== undefined)
  check('interrupted match is parked as aborted', recovered.status === MATCH_STATUS.aborted, recovered.status)
  check('abort reason is explained', typeof recovered.lastError === 'string' && recovered.lastError.length > 0)
  await first.close()
  await second.close()
}

// --- a failing tool registration must surface, not hang ---------------------
// The first release called armTools() outside the guarded region; a rejected
// tool schema threw, the promise was dropped, and the seat stayed "thinking"
// forever with no error. This pins the corrected behaviour.
{
  const store = memoryStore()
  const host = fakeHost({ models })
  const engine = new ArenaEngine({
    rulesById: { xiangqi: chessRules },
    store,
    host,
    warn: () => {},
  })
  // Arm succeeds but the host's armTools throws, as tools.register() does for
  // an unsupported JSON schema.
  host.armTools = () => {
    throw new Error('tool "arena_move" must declare output { schema, render, presentationMeta? }')
  }

  const view = await engine.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'ai', model: models[0] },
    black: { kind: 'human' },
  })
  // Let the scheduled turn run.
  for (let index = 0; index < 40; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    const live = engine.matches.get(view.id)
    if (live.players[0].status === 'error') break
  }
  const live = engine.matches.get(view.id)
  check('a failed tool registration marks the seat as errored',
    live.players[0].status === 'error', live.players[0].status)
  check('the arm failure is explained on the seat',
    typeof live.players[0].lastError === 'string' && live.players[0].lastError.includes('arm'),
    live.players[0].lastError)
  check('the match is not left silently thinking',
    live.players[0].status !== 'thinking', live.players[0].status)
  await engine.close()
}

/* -------------------------------------------------------------------------- */
/* Turn timeouts                                                              */
/* -------------------------------------------------------------------------- */

/**
 * A host whose every wake reports that the seat ran out of time.
 *
 * The shared fake plays scripted moves; this one exists only to drive the timeout
 * policy, so it keeps nothing else.
 */
function timeoutEngine(policy) {
  const state = { wakes: 0, announces: [], retired: [] }
  const host = {
    async createPlayer({ side }) {
      return { sessionId: `seat-${side}` }
    },
    async wake() {
      state.wakes += 1
      return { moved: false, timedOut: true }
    },
    armTools() {
      return () => {}
    },
    announce(_match, message) {
      state.announces.push(message)
    },
    changed() {},
    async retirePlayers(_match, reason) {
      state.retired.push(reason)
    },
  }
  const engine = new ArenaEngine({
    rulesById: { xiangqi: chessRules },
    store: memoryStore(),
    host,
    warn: () => {},
    timeoutPolicy: () => policy,
  })
  return { engine, state }
}

/** Create an AI-vs-AI match and wait for its scheduled turn to settle. */
async function playOpening(engine) {
  const view = await engine.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'ai', model: { provider: 'p', model: 'm' } },
    black: { kind: 'ai', model: { provider: 'p', model: 'm' } },
  })
  // Every turn runs through the per-match chain; awaiting it lets the timeout policy
  // finish before the assertions look at the match.
  for (let round = 0; round < 6; round += 1) {
    const chain = engine.chains.get(view.id)
    if (chain === undefined) break
    await chain
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return view.id
}

{
  // `wait` is the default: the match stays where it is and the seat is marked.
  const { engine, state } = timeoutEngine({ timeoutMs: 600000, action: 'wait', retryCount: 0 })
  const id = await playOpening(engine)
  const view = engine.snapshotOf(id)
  check('a timeout under wait keeps the match open', view.status === 'active', view.status)
  const failed = view.players.find((player) => player.status === 'error')
  check('a timeout under wait marks the seat', failed?.lastError === 'timeout', view.players)
  check('a timeout under wait does not retire seats', state.retired.length === 0, state.retired)
}

{
  // `forfeit` ends the match and awards it to the other side.
  const { engine, state } = timeoutEngine({ timeoutMs: 600000, action: 'forfeit', retryCount: 0 })
  const id = await playOpening(engine)
  const view = engine.snapshotOf(id)
  check('a timeout under forfeit ends the match', view.status === 'finished', view.status)
  check('the reason is timeout', view.result?.reason === 'timeout', view.result)
  check('the other side wins', view.result?.winner === 'black', view.result)
  check('the match announces the forfeit',
    state.announces.some((line) => line.includes('ran out of time')), state.announces)
}

{
  // `retry` re-wakes the seat before giving the match away.
  const policy = { timeoutMs: 600000, action: 'retry', retryCount: 2 }
  const { engine, state } = timeoutEngine(policy)
  const id = await playOpening(engine)
  const view = engine.snapshotOf(id)
  // One original attempt plus two retries, then forfeit.
  check('retry wakes the seat again', state.wakes >= 3, state.wakes)
  check('retry ends the match once exhausted', view.status === 'finished', view.status)
  check('the exhausted retry sequence forfeits', view.result?.reason === 'timeout', view.result)
}

{
  // Zero retries means the first timeout decides the match.
  const { engine, state } = timeoutEngine({ timeoutMs: 600000, action: 'retry', retryCount: 0 })
  const id = await playOpening(engine)
  check('no retry means one wake', state.wakes === 1, state.wakes)
  check('no retry forfeits immediately', engine.snapshotOf(id).status === 'finished')
}

{
  // A zero limit disables the watchdog entirely.
  const { engine } = timeoutEngine({ timeoutMs: 0, action: 'wait', retryCount: 0 })
  check('a zero limit reads as unlimited', engine.timeoutLimit() === 0)
  const { engine: limited } = timeoutEngine({ timeoutMs: 90000, action: 'wait', retryCount: 0 })
  check('a finite limit is reported', limited.timeoutLimit() === 90000)
}

// --- a match ending while a seat is still thinking ---------------------------
// The tools used to be disposed the instant the other side resigned, so the seat's
// next move call became an "unknown tool" error with nothing saying the match was
// over. Now the seat is interrupted with the outcome, and its tools stay armed until
// its turn settles.
{
  const hold = { red: true }
  const { engine, host } = makeEngine({ models, hold })
  const view = await engine.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'ai', model: models[0] },
    black: { kind: 'human' },
  })
  for (let i = 0; i < 60 && host.calls.filter((c) => c.kind === 'wake').length === 0; i += 1) {
    await new Promise((r) => setTimeout(r, 5))
  }
  check('the held seat has a turn in flight', engine.turnState.has(view.id), [...engine.turnState.keys()])
  check('its tools are armed while it thinks', host.pendingTool.size === 1, host.pendingTool.size)

  await engine.resign(view.id, 'black')
  check('the thinking seat is interrupted with the outcome',
    host.interruptions.length === 1 && host.interruptions[0].side === 'red'
      && host.interruptions[0].winner === 'red' && host.interruptions[0].reason === 'resign',
    host.interruptions)
  check('tools stay armed until the thinking turn settles',
    host.pendingTool.size === 1, host.pendingTool.size)

  host.releaseWake('red')
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 5))
    if (host.pendingTool.size === 0) break
  }
  check('the tools are disposed once the turn settles', host.pendingTool.size === 0, host.pendingTool.size)
  check('the turn state is cleared', !engine.turnState.has(view.id), [...engine.turnState.keys()])
  await engine.close()
}

{
  // Aborting a match while a seat is thinking interrupts it the same way, with no
  // winner to report.
  const hold = { red: true }
  const { engine, host } = makeEngine({ models, hold })
  const view = await engine.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'ai', model: models[0] },
    black: { kind: 'human' },
  })
  for (let i = 0; i < 60 && host.calls.filter((c) => c.kind === 'wake').length === 0; i += 1) {
    await new Promise((r) => setTimeout(r, 5))
  }
  await engine.abort(view.id, 'user')
  check('aborting interrupts the thinking seat with no winner',
    host.interruptions.length === 1 && host.interruptions[0].side === 'red'
      && host.interruptions[0].reason === 'aborted' && host.interruptions[0].winner === null,
    host.interruptions)
  host.releaseWake('red')
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 5))
    if (host.pendingTool.size === 0) break
  }
  check('aborted match tools are disposed once the turn settles',
    host.pendingTool.size === 0, host.pendingTool.size)
  await engine.close()
}

{
  // A seat that resigns itself is finishing its own turn; it must not be cut off.
  const { engine, host } = makeEngine({ models, scripts: { red: [{ resign: true }] } })
  const view = await engine.createMatch({
    gameId: 'xiangqi',
    red: { kind: 'ai', model: models[0] },
    black: { kind: 'human' },
  })
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 5))
    if (engine.snapshotOf(view.id).status !== MATCH_STATUS.active) break
  }
  const live = engine.snapshotOf(view.id)
  check('an AI can resign in its own turn',
    live.status === MATCH_STATUS.finished && live.result?.reason === 'resign', live.result)
  check('the resigning seat is not interrupted', host.interruptions.length === 0, host.interruptions)
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 5))
    if (host.pendingTool.size === 0) break
  }
  check('the resigning seat tools are disposed when its turn settles',
    host.pendingTool.size === 0, host.pendingTool.size)
  await engine.close()
}

{
  // A move or resign call that arrives after the match ended explains the outcome
  // rather than running against a finished board.
  const ended = {
    status: MATCH_STATUS.finished,
    result: { winner: 'red', reason: 'resign' },
    state: null,
    players: [],
  }
  const move = createMoveTool({
    side: 'red',
    rules: chessRules,
    currentMatch: () => ended,
    submitMove: async () => { throw new Error('a finished match must not accept a move') },
  })
  const moved = await move.execute({ from: 'b2', to: 'b9' }, {})
  check('a move after the end says the match is over',
    moved.accepted === false && /match is over/i.test(moved.detail) && /resignation/.test(moved.detail),
    moved.detail)
  const resignTool = createResignTool({
    side: 'red',
    rules: chessRules,
    currentMatch: () => ended,
    submitResign: async () => { throw new Error('a finished match must not accept a resignation') },
  })
  const resigned = await resignTool.execute({}, {})
  check('a resign after the end says the match is over',
    resigned.resigned === false && /match is over/i.test(resigned.detail), resigned.detail)
}

console.log(`${checks - failures}/${checks} engine checks passed`)
if (failures > 0) process.exitCode = 1
