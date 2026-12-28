/**
 * Host plugin integration test with a stub Cordis context: exercises route
 * registration, the HTTP contract, and player-session creation without a
 * running Harness.
 *   ELECTRON_RUN_AS_NODE=1 <node> lib/host.selftest.mjs
 */

import { apply, inject, ROUTES, seatEndNotice } from '../index.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Every block of this suite must see an empty store: matches are persisted to
// the real Harness home by default, so point the suite at a scratch directory.
const scratch = await mkdtemp(join(tmpdir(), 'dsh-arena-test-'))
process.env.DSH_HOME = scratch
process.on('exit', () => {
  void rm(scratch, { recursive: true, force: true })
})

let failures = 0
let checks = 0
function check(label, condition, detail) {
  checks += 1
  if (condition) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

/** Build a stub Cordis context with just enough surface for the plugin. */
function stubContext({ workspaceId = 'ws-1', legacyWorkspaces = false } = {}) {
  const routes = new Map()
  const effects = []
  const agents = new Map()
  const created = []
  const sections = []
  const globalListeners = new Map()
  let agentCounter = 0

  const ctx = {
    logger: { warn: () => {} },
    on(event, listener) {
      const entry = { listener }
      const bucket = globalListeners.get(event) ?? []
      bucket.push(entry)
      globalListeners.set(event, bucket)
      return () => {
        const current = globalListeners.get(event) ?? []
        const index = current.indexOf(entry)
        if (index >= 0) current.splice(index, 1)
      }
    },
    /** Deliver one session event to every registered listener. */
    dispatch(sessionId, event) {
      for (const entry of [...(globalListeners.get('session/event') ?? [])]) {
        entry.listener({ id: sessionId }, event)
      }
    },
    get(name) {
      return this[name]
    },
    effect(fn, label) {
      effects.push({ fn, label })
      // Cordis effects register and may return a disposer.
      let disposer
      try {
        disposer = fn()
      } catch {
        disposer = undefined
      }
      return disposer
    },
    webServer: {
      register(route) {
        if (routes.has(route.path)) throw new Error(`duplicate route ${route.path}`)
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    modelController: {
      // DSH 0.3 keeps the catalogue here; the shape is what the window parses.
      async catalog() {
        return {
          default: { provider: 'deepseek', model: 'deepseek-chat' },
          routableProviders: ['deepseek'],
          groups: [{
            id: 'deepseek',
            name: 'DeepSeek',
            models: [
              { id: 'deepseek-chat', name: 'DeepSeek Chat' },
              { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
            ],
          }],
          failures: [],
        }
      },
    },
    sessionController: {
      async create() {
        agentCounter += 1
        const sessionId = `session-${agentCounter}`
        const agent = makeAgent(sessionId, sections, (id, event) => ctx.dispatch(id, event))
        agents.set(sessionId, agent)
        created.push(sessionId)
        return { sessionId }
      },
      async prompt({ sessionId, content }, signal) {
        // The real service reads the signal before doing anything else.
        if (signal === undefined || typeof signal.throwIfAborted !== 'function') {
          throw new TypeError("Cannot read properties of undefined (reading 'throwIfAborted')")
        }
        signal.throwIfAborted()
        const agent = agents.get(sessionId)
        if (agent === undefined) throw new Error('session ' + sessionId + ' is not live')
        // Admit the prompt through the same path the GUI uses: wake the agent.
        agent.followup({ id: 'prompt-' + sessionId, role: 'user', content: content ?? [], source: { kind: 'user' } })
        return { accepted: true }
      },
      cancel({ sessionId }) {
        const agent = agents.get(sessionId)
        if (agent !== undefined) agent.status = 'idle'
        return { accepted: true }
      },
      async rename({ sessionId, title }) {
        renamed.push({ sessionId, title })
        return { title, seq: 1, sessionId }
      },
    },
    agents: {
      get(sessionId) {
        return agents.get(sessionId)
      },
    },
    sessions: { async flush() { return true } },
    tools: {},
    systemPrompt: {},
    workspaceRegistry: {
      // Retirement archives a seat; opening one restores it first. Both are recorded
      // so the tests can assert who was archived, with what options, and how often.
      async archiveSession(sessionId, options) {
        archived.push({ sessionId, options })
      },
      async unarchiveSession(sessionId) {
        unarchived.push(sessionId)
      },
      // DSH 0.4 shape: the directory lives on the workspace's default environment,
      // not on the workspace record itself. A DSH 0.3 registry carries `path` on
      // the workspace and has no `environments` service.
      list() {
        if (legacyWorkspaces) {
          return [
            { id: 'ws-old', path: 'C:/old', title: 'Old', updatedAt: '2026-01-01T00:00:00.000Z' },
            { id: workspaceId, path: 'C:/workspace', title: 'ws', updatedAt: '2026-12-01T00:00:00.000Z' },
          ]
        }
        return [
          { id: 'ws-old', defaultEnvironmentId: 'env-old', title: 'Old', updatedAt: '2026-01-01T00:00:00.000Z' },
          { id: workspaceId, defaultEnvironmentId: 'env-ws', title: 'ws', updatedAt: '2026-12-01T00:00:00.000Z' },
        ]
      },
      ...(legacyWorkspaces ? {} : {
        environments: {
          mainDirectory(id) {
            return { 'env-old': 'C:/old', 'env-ws': 'C:/workspace' }[id]
          },
        },
      }),
    },
  }
  /** Seat-session titles the host asked for, in order. */
  const renamed = []
  /** { sessionId, options } for every archive call. */
  const archived = []
  /** Every session the window asked to restore. */
  const unarchived = []
  return { ctx, routes, effects, agents, created, sections, renamed, archived, unarchived }
}

/** A minimal live Agent stand-in. */
function makeAgent(sessionId, sections, dispatch = () => {}) {
  const agent = {
    id: sessionId,
    status: 'idle',
    model: { _selected: null, select(sel) { this._selected = sel } },
    cancel() {},
    /**
     * Default behaviour: accept the turn and end it without playing a move.
     * The turn ends on a macrotask so the coordinator has registered its
     * `turn/end` listener (it arms inside the prompt-admission promise chain).
     */
    followup(message) {
      agent.lastMessage = message
      agent.status = 'running'
      setTimeout(() => {
        agent.status = 'idle'
        dispatch(sessionId, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
      }, 5)
    },
    ctx: {
      systemPrompt: {
        section(section) {
          sections.push(section)
          return () => {
            const index = sections.indexOf(section)
            if (index >= 0) sections.splice(index, 1)
          }
        },
      },
      tools: {
        register(tool) {
          agent.tools = agent.tools ?? new Map()
          agent.tools.set(tool.name, tool)
          return () => agent.tools.delete(tool.name)
        },
      },
    },
  }
  return agent
}

/** Minimal request/response doubles. */
function makeRequest({ method = 'GET', body, contentType = 'application/json' } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]
  return {
    method,
    headers: body === undefined ? {} : { 'content-type': contentType },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
    resume() {},
  }
}

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value
    },
    end(chunk) {
      if (typeof chunk === 'string') this.body += chunk
    },
  }
}

/** Call one registered route. */
async function callRoute(routes, path, request) {
  const route = routes.get(path)
  if (route === undefined) throw new Error(`no route registered for ${path}`)
  const res = makeResponse()
  await route.handler(request, res)
  let json = null
  try {
    json = JSON.parse(res.body)
  } catch {
    json = null
  }
  return { status: res.statusCode, json, raw: res.body, headers: res.headers }
}

// --- wiring -----------------------------------------------------------------
{
  check('inject declares webServer', inject.includes('webServer'))
  check('inject declares sessionController', inject.includes('sessionController'))
  check('inject declares systemPrompt', inject.includes('systemPrompt'))

  const { ctx, routes } = stubContext()
  apply(ctx)
  check('state route registered', routes.has(ROUTES.state))
  check('models route registered', routes.has(ROUTES.models))
  check('create route registered', routes.has(ROUTES.create))
  check('move route registered', routes.has(ROUTES.move))
  check('resign route registered', routes.has(ROUTES.resign))
  check('abort route registered', routes.has(ROUTES.abort))
  check('forget route registered', routes.has(ROUTES.forget))
}

// --- HTTP contract ----------------------------------------------------------
{
  const { ctx, routes, created, agents, sections } = stubContext()
  apply(ctx)

  const state = await callRoute(routes, ROUTES.state, makeRequest())
  check('state answers 200', state.status === 200, state.raw)
  check('state is ok', state.json?.ok === true)
  check('state lists no matches initially', Array.isArray(state.json?.matches) && state.json.matches.length === 0)
  check('state advertises the game', state.json?.games?.[0]?.id === 'xiangqi')
  check('state sets JSON content type', String(state.headers['content-type'] ?? '').includes('application/json'))

  const models = await callRoute(routes, ROUTES.models, makeRequest())
  check('models answers 200', models.status === 200, models.raw)
  check('models returns groups', models.json?.catalog?.groups?.length === 1)

  // Method mismatch is refused.
  const badMethod = await callRoute(routes, ROUTES.create, makeRequest({ method: 'GET' }))
  check('GET on create is 405', badMethod.status === 405, badMethod.status)

  // Wrong content type is refused.
  const badType = await callRoute(routes, ROUTES.create, makeRequest({ method: 'POST', body: {}, contentType: 'text/plain' }))
  check('non-JSON body is 415', badType.status === 415, badType.status)

  // Human vs AI match: creates one session.
  const created1 = await callRoute(routes, ROUTES.create, makeRequest({
    method: 'POST',
    body: { gameId: 'xiangqi', red: { kind: 'human' }, black: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-chat' } } },
  }))
  check('create answers 200', created1.status === 200, created1.raw)
  check('create returns a match', typeof created1.json?.match?.id === 'string')
  check('create made one session', created.length === 1, created)
  check('human seat has no session', created1.json.match.players[0].sessionId === null)
  check('AI seat has the session', created1.json.match.players[1].sessionId === created[0])
  check('AI seat records the model', created1.json.match.players[1].model?.model === 'deepseek-chat')

  // The model was pinned on the live agent before any turn.
  const agent = agents.get(created[0])
  check('model pinned on the agent', agent?.model?._selected?.model === 'deepseek-chat', agent?.model?._selected)
  check('player prompt section added', sections.length === 1, sections.map((section) => section.name))
  check('player prompt mentions arena', sections[0].text.includes('arena'))

  // A legal human move is accepted.
  const moved = await callRoute(routes, ROUTES.move, makeRequest({
    method: 'POST',
    body: { matchId: created1.json.match.id, side: 'red', from: 'b2', to: 'b3' },
  }))
  check('human move accepted', moved.status === 200, moved.raw)
  check('history recorded the move', moved.json?.match?.history?.length === 1, moved.json?.match?.history)

  // An illegal move is refused with a reason.
  const illegal = await callRoute(routes, ROUTES.move, makeRequest({
    method: 'POST',
    body: { matchId: created1.json.match.id, side: 'red', from: 'a0', to: 'a5' },
  }))
  check('illegal move is 400', illegal.status === 400, illegal.status)
  check('illegal move explains itself', typeof illegal.json?.error?.message === 'string', illegal.json)

  // Wait for the AI answer scheduled by the coordinator.
  for (let index = 0; index < 80; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    const stateNow = await callRoute(routes, ROUTES.state, makeRequest())
    const live = stateNow.json.matches.find((match) => match.id === created1.json.match.id)
    if (live !== undefined && live.history.length >= 2) break
  }
  const afterAi = await callRoute(routes, ROUTES.state, makeRequest())
  const live = afterAi.json.matches.find((match) => match.id === created1.json.match.id)
  check('AI turn was scheduled and woke the session', agent?.lastMessage !== undefined, Boolean(agent?.lastMessage))
  check('the wake prompt includes the board', typeof agent?.lastMessage?.content?.[0]?.text === 'string'
    && agent.lastMessage.content[0].text.includes('arena_move'), agent?.lastMessage?.content?.[0]?.text?.slice(0, 120))
  check('the wake message is a user-role message', agent?.lastMessage?.role === 'user')
  check('the wake message carries a user source', agent?.lastMessage?.source?.kind === 'user')
  check('AI move tools were armed', agent?.tools?.has('arena_move') === true, [...(agent?.tools?.keys?.() ?? [])])

  // The move tool rejects an out-of-turn call rather than corrupting state.
  const tool = agent.tools.get('arena_move')
  const toolResult = await tool.execute({ from: 'a0', to: 'a1' }, {})
  check('tool call out of turn is rejected', toolResult.accepted === false, toolResult)
  check('rejection names the turn or the move', /turn|rejected|legal/i.test(toolResult.detail), toolResult.detail)

  // Resign ends the match.
  const resigned = await callRoute(routes, ROUTES.resign, makeRequest({
    method: 'POST',
    body: { matchId: created1.json.match.id, side: 'red' },
  }))
  check('resign accepted', resigned.status === 200, resigned.raw)
  check('resign finished the match', resigned.json?.match?.status === 'finished')
  check('resign winner is black', resigned.json?.match?.result?.winner === 'black')
}

// --- AI vs AI ---------------------------------------------------------------
{
  const { ctx, routes, created, agents } = stubContext()
  apply(ctx)

  // Make the stub sessions actually play so the match progresses.
  const originalCreate = ctx.sessionController.create
  ctx.sessionController.create = async (request) => {
    const created1 = await originalCreate(request)
    const agent = agents.get(created1.sessionId)
    const originalFollowup = agent.followup.bind(agent)
    agent.followup = (message) => {
      agent.lastMessage = message
      setTimeout(async () => {
        const moveTool = agent.tools?.get('arena_move')
        if (moveTool !== undefined) {
          let played = false
          for (const [from, to] of [['b2', 'b3'], ['b9', 'c7'], ['a0', 'a1'], ['a9', 'a8'], ['h0', 'h1'], ['h9', 'g7']]) {
            const result = await moveTool.execute({ from, to }, {})
            if (result.accepted === true) { played = true; break }
          }
          void played
        }
        agent.status = 'idle'
        ctx.dispatch(agent.id, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
      }, 8)
      agent.status = 'running'
      void originalFollowup
    }
    return created1
  }

  const createdMatch = await callRoute(routes, ROUTES.create, makeRequest({
    method: 'POST',
    body: {
      gameId: 'xiangqi',
      red: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-chat' } },
      black: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-reasoner' } },
    },
  }))
  check('AI vs AI created', createdMatch.status === 200, createdMatch.raw)
  check('AI vs AI made two sessions', created.length === 2, created)
  check('AI vs AI pins distinct models',
    agents.get(created[0])?.model?._selected?.model === 'deepseek-chat'
    && agents.get(created[1])?.model?._selected?.model === 'deepseek-reasoner')

  for (let index = 0; index < 120; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    const stateNow = await callRoute(routes, ROUTES.state, makeRequest())
    const live = stateNow.json.matches.find((match) => match.id === createdMatch.json.match.id)
    if (live !== undefined && live.history.length >= 3) break
    if (live !== undefined && live.status !== 'active') break
  }
  const final = await callRoute(routes, ROUTES.state, makeRequest())
  const live = final.json.matches.find((match) => match.id === createdMatch.json.match.id)
  check('AI vs AI produced several moves', live.history.length >= 3, live.history.map((move) => move.text))
  check('AI vs AI alternates sides', live.history[0].side === 'red' && live.history[1].side === 'black', live.history)
}

// --- prompt admission contract ----------------------------------------------
// `sessionController.prompt(request, signal)` reads the signal before doing
// anything else. A missing signal threw inside the servicio and left the seat
// stuck at "thinking"; this pins that the plugin always supplies a real,
// non-aborted signal.
{
  const { ctx, routes, agents } = stubContext()
  let received
  const originalPrompt = ctx.sessionController.prompt
  ctx.sessionController.prompt = async (request, signal) => {
    received = signal
    return originalPrompt(request, signal)
  }
  apply(ctx)

  const created1 = await callRoute(routes, ROUTES.create, makeRequest({
    method: 'POST',
    body: {
      gameId: 'xiangqi',
      red: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-chat' } },
      black: { kind: 'human' },
    },
  }))
  check('match with one AI seat created', created1.status === 200, created1.raw)

  for (let index = 0; index < 40; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (received !== undefined) break
  }
  check('prompt received an AbortSignal', received !== undefined
    && typeof received.throwIfAborted === 'function', String(received))
  check('prompt signal was not pre-aborted', received?.aborted === false, received?.aborted)

  // The seat must not be left silently thinking after a completed turn. The
  // stub ends its turn on a timer, so wait for the coordinator to observe it.
  let finalStatus
  for (let index = 0; index < 80; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    const after = await callRoute(routes, ROUTES.state, makeRequest())
    const live = after.json.matches.find((match) => match.id === created1.json.match.id)
    finalStatus = live?.players?.[0]?.status
    if (finalStatus !== 'thinking') break
  }
  check('AI seat did not stay stuck in thinking', finalStatus !== 'thinking', finalStatus)
}

// --- workspace placement ----------------------------------------------------
// Player sessions are real conversations; they must be attached to a workspace
// the user can find. The host must never invent a path.
{
  const { ctx, routes, created, agents } = stubContext()
  const requests = []
  const originalCreate = ctx.sessionController.create
  ctx.sessionController.create = async (request) => {
    requests.push(request)
    return originalCreate(request)
  }
  apply(ctx)

  // Listing offers every workspace plus a default.
  const listed = await callRoute(routes, ROUTES.workspaces, makeRequest())
  check('workspaces route answers 200', listed.status === 200, listed.raw)
  check('lists every workspace', listed.json?.workspaces?.length === 2, listed.json?.workspaces)
  check('names a default workspace', typeof listed.json?.defaultId === 'string', listed.json?.defaultId)
  // The default is the registry's first entry (the order the sidebar shows),
  // not the most recently updated one: creating a match bumps that timestamp.
  check('default follows registry order', listed.json?.defaultId === 'ws-old', listed.json?.defaultId)
  // DSH 0.4 removed Workspace.path; the main directory comes from the workspace's
  // default environment. A workspace listing that lost `path` would leave the window
  // with no tooltip, and would mean the plugin still reads the old field.
  check('each workspace reports its environment main directory',
    listed.json?.workspaces?.find((workspace) => workspace.id === 'ws-old')?.path === 'C:/old',
    listed.json?.workspaces)
  check('the main directory follows the default environment',
    listed.json?.workspaces?.find((workspace) => workspace.id === 'ws-1')?.path === 'C:/workspace',
    listed.json?.workspaces)

  // A match created without a workspace uses the default one.
  await callRoute(routes, ROUTES.create, makeRequest({
    method: 'POST',
    body: {
      gameId: 'xiangqi',
      red: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-chat' } },
      black: { kind: 'human' },
    },
  }))
  check('a player session joined the default workspace',
    requests.some((request) => request.workspaceId === 'ws-old'), requests)

  // An explicit choice is honoured.
  requests.length = 0
  await callRoute(routes, ROUTES.create, makeRequest({
    method: 'POST',
    body: {
      gameId: 'xiangqi',
      workspaceId: 'ws-old',
      red: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-chat' } },
      black: { kind: 'human' },
    },
  }))
  check('an explicit workspace is honoured',
    requests.some((request) => request.workspaceId === 'ws-old'), requests)

  // An unknown id falls back instead of creating an unattached session.
  requests.length = 0
  await callRoute(routes, ROUTES.create, makeRequest({
    method: 'POST',
    body: {
      gameId: 'xiangqi',
      workspaceId: 'ws-does-not-exist',
      red: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-chat' } },
      black: { kind: 'human' },
    },
  }))
  check('an unknown workspace falls back to the default',
    requests.length > 0 && requests.every((request) => typeof request.workspaceId === 'string'
      && ['ws-1', 'ws-old'].includes(request.workspaceId)), requests)

  // Abort stores a code, never a sentence.
  const aborted = await callRoute(routes, ROUTES.abort, makeRequest({
    method: 'POST',
    body: { matchId: (await callRoute(routes, ROUTES.state, makeRequest())).json.matches[0].id },
  }))
  check('abort stores a short reason code',
    aborted.status === 200 && /^[a-z-]+$/.test(aborted.json?.match?.lastError ?? ''),
    aborted.json?.match?.lastError)
}

// --- DSH 0.3 workspaces ------------------------------------------------------
// Pre-0.4 registries carry the directory on the workspace itself and have no
// `environments`; the picker must still show each workspace's path tooltip.
{
  const { ctx, routes } = stubContext({ legacyWorkspaces: true })
  apply(ctx)

  const listed = await callRoute(routes, ROUTES.workspaces, makeRequest())
  check('pre-0.4 workspaces route answers 200', listed.status === 200, listed.raw)
  check('pre-0.4 workspaces still report their directory',
    listed.json?.workspaces?.find((workspace) => workspace.id === 'ws-old')?.path === 'C:/old'
      && listed.json?.workspaces?.find((workspace) => workspace.id === 'ws-1')?.path === 'C:/workspace',
    listed.json?.workspaces)
}

// --- seat retirement --------------------------------------------------------
// A seat is an ordinary workspace conversation. Every terminal path offers it back to
// the Host, which decides what to do from the stored choice; nothing is retired while
// that choice is the default "keep". The titles carry the match id either way, so
// repeated matches stay distinguishable in the sidebar.
{
  const { ctx, routes, archived, renamed } = stubContext()
  apply(ctx)
  // This block exercises the retirement path itself, so switch it on first.
  await callRoute(routes, ROUTES.retirement, makeRequest({
    method: 'POST',
    body: { retirement: 'archive' },
  }))

  const createWithSeat = async (workspaceId = 'ws-1') => {
    const created = await callRoute(routes, ROUTES.create, makeRequest({
      method: 'POST',
      body: {
        gameId: 'xiangqi',
        workspaceId,
        red: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-chat' } },
        black: { kind: 'human' },
      },
    }))
    return created.json?.match?.id
  }

  // The seat conversation is titled so two matches cannot collide.
  const firstId = await createWithSeat()
  const seatTitles = renamed.map((entry) => entry.title)
  check('the seat title carries the match id',
    seatTitles.some((title) => typeof title === 'string' && title.includes(' \u00b7 ') && title.endsWith(firstId)),
    seatTitles)
  check('the seat title still names the side',
    seatTitles.some((title) => typeof title === 'string' && title.startsWith('Red AI')), seatTitles)

  // A human seat has no conversation, so nothing is archived for it.
  check('no seat was archived before the match ended', archived.length === 0, archived)

  // Aborting retires the seat.
  archived.length = 0
  await callRoute(routes, ROUTES.abort, makeRequest({ method: 'POST', body: { matchId: firstId } }))
  check('abort archives the seat', archived.length === 1, archived)
  check('archiving stops a possibly running seat',
    archived[0]?.options?.stopActivity === true, archived[0])
  check('only the AI seat is archived',
    archived.every((entry) => typeof entry.sessionId === 'string' && entry.sessionId !== ''), archived)

  // Resigning retires it too.
  archived.length = 0
  const resignId = await createWithSeat()
  await callRoute(routes, ROUTES.resign, makeRequest({
    method: 'POST',
    body: { matchId: resignId, side: 'black' },
  }))
  check('resigning archives the seat', archived.length === 1, archived)

  // Forgetting a match retires whatever is left, and is idempotent on the Host.
  archived.length = 0
  await callRoute(routes, ROUTES.forget, makeRequest({ method: 'POST', body: { matchId: resignId } }))
  check('forgetting archives the seat again', archived.length === 1, archived)

  // Two matches never share a seat conversation title.
  archived.length = 0
  renamed.length = 0
  const a = await createWithSeat()
  const b = await createWithSeat()
  const pair = renamed.map((entry) => entry.title)
  check('two matches title their seats differently', pair[0] !== pair[1], pair)
  check('each title ends with its own match id',
    pair[0]?.endsWith(a) === true && pair[1]?.endsWith(b) === true, pair)
}

// --- the retirement choice ---------------------------------------------------
// Leaving the seats alone is the default, so ending a match changes nothing. Only a
// stored choice of "archive" retires them.
{
  const settings = await import(new URL('../lib/settings.js', import.meta.url).href)
  check('the choice has two options',
    Array.isArray(settings.RETIREMENT_CHOICES) && settings.RETIREMENT_CHOICES.length === 2,
    settings.RETIREMENT_CHOICES)
  check('the default is to keep', settings.normalizeRetirement(undefined) === 'keep')
  check('an unknown value falls back to keep', settings.normalizeRetirement('nonsense') === 'keep')
  check('archive is recognised', settings.normalizeRetirement('archive') === 'archive')
  check('there is no delete option', !settings.RETIREMENT_CHOICES.includes('delete'))

  const { ctx, routes, archived } = stubContext()
  apply(ctx)

  // The scratch profile is shared by every block in this file, so a previous block
  // may have stored a choice. Set the one this block needs rather than assuming.
  await callRoute(routes, ROUTES.retirement, makeRequest({
    method: 'POST',
    body: { retirement: 'keep' },
  }))
  const initial = await callRoute(routes, ROUTES.retirement, makeRequest())
  check('the route round-trips the choice',
    initial.status === 200 && initial.json?.selected === 'keep', initial.json)

  const rejected = await callRoute(routes, ROUTES.retirement, makeRequest({
    method: 'POST',
    body: { retirement: 'delete' },
  }))
  check('delete is refused', rejected.status === 400, rejected.status)

  const create = async () => {
    const made = await callRoute(routes, ROUTES.create, makeRequest({
      method: 'POST',
      body: {
        gameId: 'xiangqi',
        workspaceId: 'ws-1',
        red: { kind: 'ai', model: { provider: 'deepseek', model: 'deepseek-chat' } },
        black: { kind: 'human' },
      },
    }))
    return made.json?.match?.id
  }

  // Default: aborting leaves the seat exactly where it was.
  archived.length = 0
  await callRoute(routes, ROUTES.abort, makeRequest({ method: 'POST', body: { matchId: await create() } }))
  check('keeping leaves the seat alone', archived.length === 0, archived)

  // Switching to archive makes the next terminal path retire it.
  await callRoute(routes, ROUTES.retirement, makeRequest({
    method: 'POST',
    body: { retirement: 'archive' },
  }))
  archived.length = 0
  await callRoute(routes, ROUTES.abort, makeRequest({ method: 'POST', body: { matchId: await create() } }))
  check('choosing archive retires the seat', archived.length === 1, archived)
  check('archiving stops a possibly running seat',
    archived[0]?.options?.stopActivity === true, archived[0])
}

// --- the turn timeout is configurable ---------------------------------------
// A seat that stalls must not decide a match by itself, but the limit and the response
// belong to the user: 0 disables the clock entirely, and a timeout can wait, forfeit,
// or retry a set number of times.
{
  const settings = await import(new URL('../lib/settings.js', import.meta.url).href)
  check('the default limit is ten minutes', settings.DEFAULT_TIMEOUT_MS === 600000)
  check('zero means no limit', settings.normalizeTimeoutMs(0) === 0)
  check('a negative limit means no limit', settings.normalizeTimeoutMs(-5) === 0)
  check('an absurd limit is clamped', settings.normalizeTimeoutMs(9e15) === settings.MAX_TIMEOUT_MS)
  check('an unknown action falls back to waiting', settings.normalizeTimeoutAction('x') === 'wait')
  check('the retry count is bounded', settings.normalizeRetryCount(99) === settings.MAX_RETRY_COUNT)
  check('the three actions are the documented three',
    JSON.stringify(settings.TIMEOUT_ACTIONS) === JSON.stringify(['wait', 'forfeit', 'retry']),
    settings.TIMEOUT_ACTIONS)

  const { ctx, routes } = stubContext()
  apply(ctx)

  const initial = await callRoute(routes, ROUTES.timeout, makeRequest())
  check('the timeout route reports the default',
    initial.status === 200 && initial.json?.timeoutMs === 600000, initial.json)
  check('the payload carries the bounds the panel needs',
    initial.json?.maxTimeoutMs === settings.MAX_TIMEOUT_MS
    && initial.json?.maxRetryCount === settings.MAX_RETRY_COUNT, initial.json)

  const rejected = await callRoute(routes, ROUTES.timeout, makeRequest({
    method: 'POST',
    body: { action: 'explode' },
  }))
  check('an unknown action is refused', rejected.status === 400, rejected.status)

  const unlimited = await callRoute(routes, ROUTES.timeout, makeRequest({
    method: 'POST',
    body: { timeoutMs: 0 },
  }))
  check('no limit can be stored', unlimited.status === 200 && unlimited.json?.timeoutMs === 0,
    unlimited.json)

  const restored = await callRoute(routes, ROUTES.timeout, makeRequest({
    method: 'POST',
    body: { timeoutMs: 90000, action: 'forfeit', retryCount: 3 },
  }))
  check('the policy round-trips',
    restored.json?.timeoutMs === 90000 && restored.json?.action === 'forfeit'
    && restored.json?.retryCount === 3, restored.json)

  // A partial save keeps what it did not mention: silently clearing the limit would be
  // the worst possible reading of an omitted field.
  const partial = await callRoute(routes, ROUTES.timeout, makeRequest({
    method: 'POST',
    body: { action: 'wait' },
  }))
  check('a partial save keeps the limit',
    partial.json?.timeoutMs === 90000 && partial.json?.action === 'wait', partial.json)
}

// --- what a seat is told when the match ends mid-turn -------------------------
{
  const zh = seatEndNotice({ winner: 'red', reason: 'resign', by: 'black', side: 'red' }, 'zh')
  check('a Chinese seat is told who resigned and who won',
    zh.includes('黑方认输') && zh.includes('红方获胜'), zh)
  check('it says the seat itself need not move again',
    zh.includes('你（红方）') && zh.includes('无需再落子'), zh)
  const en = seatEndNotice({ winner: 'red', reason: 'resign', by: 'black', side: 'red' }, 'en')
  check('the English notice says the same',
    en.includes('Black resigned') && en.includes('Red wins') && en.includes('You (Red)'), en)
  const aborted = seatEndNotice({ winner: null, reason: 'aborted', side: 'black' }, 'zh')
  check('an aborted match has no winner to name', aborted.includes('对局已中止'), aborted)
  const drawn = seatEndNotice({ winner: 'draw', reason: 'repetition', side: 'red' }, 'zh')
  check('a draw is reported as a draw', drawn.includes('和棋'), drawn)
}

console.log(`${checks - failures}/${checks} host plugin checks passed`)
if (failures > 0) process.exitCode = 1
