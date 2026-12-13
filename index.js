/**
 * The DSH side of the arena: a Host plugin that owns matches whose players are
 * DSH sessions.
 *
 * Wiring:
 *   - `sessionController.create({ workspaceId })` makes the player session a
 *     first-class, persisted, workspace-attached conversation.
 *   - `agent.model.select()` pins each side's provider/model idempotently.
 *   - `agent.ctx.tools.register()` gives a player session its `arena_move` tool.
 *   - `agent.followup()` wakes a player session to take its turn; the durable
 *     `session/event` feed settles the turn.
 *   - `webServer.register()` serves the floating window's JSON API.
 *
 * Match state lives in the arena's own document (see store.js), never in a
 * player's session log.
 */

import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MatchStore, resolveDshHome } from './lib/store.js'
import { ArenaEngine } from './lib/engine.js'
import { GAMES, hasGame, listGames } from './lib/games.js'
import { chessRules } from './lib/rules/xiangqi.js'
import {
  buildPersonaPrompt,
  buildTurnPrompt,
  createMoveTool,
  createResignTool,
  MOVE_TOOL,
  RESIGN_TOOL,
} from './lib/players.js'
import { PromptSettingsStore } from './lib/settings.js'
import {
  MAX_PROMPT_CHARS,
  PLACEHOLDERS,
  PRESETS,
  PROMPT_PRESETS,
  PROTOCOL_FOOTER,
  defaultPromptSettings,
  inspectTemplate,
  normalizePromptSettings,
  validatePromptSettings,
} from './lib/prompts.js'

/** Route prefix for the arena API. */
const API_PREFIX = '/dsh-arena/api'

/** Player system prompt, prepended to the session's own assembly. */
/** Which route paths the arena serves. */
const ROUTES = {
  state: `${API_PREFIX}/state`,
  models: `${API_PREFIX}/models`,
  workspaces: `${API_PREFIX}/workspaces`,
  create: `${API_PREFIX}/matches`,
  move: `${API_PREFIX}/move`,
  resign: `${API_PREFIX}/resign`,
  abort: `${API_PREFIX}/abort`,
  forget: `${API_PREFIX}/forget`,
  begin: `${API_PREFIX}/begin`,
  prompts: `${API_PREFIX}/prompts`,
  promptsReset: `${API_PREFIX}/prompts/reset`,
  promptsPreview: `${API_PREFIX}/prompts/preview`,
  agentPreset: `${API_PREFIX}/agent-preset`,
  /* A retired seat is archived, so opening it has to bring it back first. */
  reopen: `${API_PREFIX}/reopen`,
  /* Seat conversations left behind by matches this build no longer remembers. */
  cleanup: `${API_PREFIX}/cleanup`,
}

/** Largest accepted request body. */
const MAX_BODY_BYTES = 32 * 1024

/** Host plugin export. */
export const name = 'dsh-arena'

/** Services this plugin needs before it can start. */
export const inject = [
  'webServer',
  'sessionController',
  // The model catalogue moved out of `sessionController` in DSH 0.3.
  'modelController',
  'agents',
  'sessions',
  'tools',
  'systemPrompt',
  'workspaceRegistry',
  // The arena-wide agent preset chooser reads this deployment's roster.
  'agentPresets',
]

/**
 * Activate the arena.
 * @param {object} ctx Cordis context
 */
export function apply(ctx) {
  /** Append one diagnostic line to the arena trace file. */
  const trace = (message, extra) => {
    try {
      const directory = join(resolveDshHome(process.env), 'arena')
      mkdirSync(directory, { recursive: true })
      const file = join(directory, 'trace.log')
      // Keep the trace bounded: a long match is chatty, and this file is only
      // a debugging aid.
      try {
        if (statSync(file).size > 512 * 1024) writeFileSync(file, '')
      } catch {
        // No file yet.
      }
      const line = `${new Date().toISOString()} ${message}${
        extra === undefined ? '' : ` :: ${safeJson(extra)}`
      }\n`
      appendFileSync(file, line)
    } catch {
      // Tracing must never break a match.
    }
  }

  const warn = (message, error) => {
    const suffix = error === undefined
      ? ''
      : ` :: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
    trace(message, error === undefined ? undefined : suffix)
    try {
      ctx.logger?.warn?.(`${message}${suffix}`)
    } catch {
      // Logging must never break a turn.
    }
  }

  const store = new MatchStore({
    env: process.env,
    warn: (message, error) => warn(message, error),
  })

  /** Last model catalog, cached because building it resolves every provider's models. */
  let catalogCache = { at: 0, value: null }
  const CATALOG_TTL_MS = 60_000

  /** Sessions whose tools the arena has armed, keyed by session id. */
  const armed = new Map()

  /** Pending turn waits, so unload can settle them instead of leaking. */
  const waiting = new Set()

  /** Live prompt-admission signals, aborted when the arena unloads. */
  const abortControllers = new Set()

  /**
   * The title a seat's conversation carries in the workspace list.
   *
   * The seat name alone repeats across matches -- every game has a "Black AI" -- and
   * the user has no way to tell which conversation belongs to which game. The match
   * id is short and stable, so it disambiguates without making the row unreadable.
   */
  function seatSessionTitle(playerName, matchId) {
    const name = typeof playerName === 'string' && playerName !== '' ? playerName : 'AI'
    return typeof matchId === 'string' && matchId !== '' ? `${name} · ${matchId}` : name
  }

  const host = {
    async listModels() {
      const now = Date.now()
      if (catalogCache.value !== null && now - catalogCache.at < CATALOG_TTL_MS) return catalogCache.value
      const catalog = await ctx.modelController.catalog()
      catalogCache = { at: now, value: catalog }
      return catalog
    },

    async createPlayer({ side, name: playerName, model, rules, matchId, workspaceId: requested }) {
      const workspaceId = resolveWorkspaceId(ctx, requested)
      if (workspaceId === undefined) {
        throw new Error(
          'this profile has no workspace to attach the player session to; create a workspace and try again',
        )
      }
      const created = await createPlayerSession(ctx, {
        workspaceId,
        side,
        matchId,
        agentPreset: promptSettings.getAgentPreset(),
      })
      const sessionId = created.sessionId
      trace(`${side} session created`, {
        sessionId,
        workspaceId,
        agentPreset: promptSettings.getAgentPreset() ?? 'deployment-default',
      })
      const agent = ctx.agents.get(sessionId)
      if (agent === undefined) {
        throw new Error(`the Host created session "${sessionId}" but published no live Agent for it`)
      }
      // Pin the model before the first turn so the very first request uses it.
      // `select` is idempotent and records a durable model/selection event.
      if (model !== undefined && model !== null) {
        agent.model.select({
          provider: model.provider,
          model: model.model,
          ...(model.reasoningEffort === undefined ? {} : { reasoningEffort: model.reasoningEffort }),
        })
        trace(`${side} model pinned`, `${model.provider}/${model.model}`)
      }
      try {
        await ctx.sessionController.rename({ sessionId, title: seatSessionTitle(playerName, matchId) })
      } catch (error) {
        warn('arena: could not rename the player session', error)
      }
      // Give the player its own persona without touching other sessions. A
      // missing prompt section degrades the model's framing but must never
      // stop the match from starting.
      try {
        const persona = buildPersonaPrompt({
          matchId,
          side,
          playerName,
          model,
          prompts: engine.prompts,
        })
        ctx.effect(
          () => agent.ctx.systemPrompt.section({
            name: 'arena:player',
            order: 5,
            text: persona,
          }),
          `dsh-arena: player prompt ${sessionId}`,
        )
      } catch (error) {
        warn('arena: could not add the player prompt section', error)
      }
      return { sessionId }
    },

    armTools({ sessionId, matchId, side, rules, hooks }) {
      const agent = ctx.agents.get(sessionId)
      if (agent === undefined) {
        warn(`arena: cannot arm tools because session "${sessionId}" has no live Agent`)
        return () => {}
      }
      const moveTool = createMoveTool({
        side,
        rules,
        currentMatch: hooks.currentMatch,
        submitMove: hooks.submitMove,
        onRejected: () => hooks.onRejected?.(),
      })
      const resignTool = createResignTool({
        side,
        rules,
        currentMatch: hooks.currentMatch,
        submitResign: hooks.submitResign,
      })
      const disposers = []
      disposers.push(ctx.effect(
        () => agent.ctx.tools.register(moveTool),
        `dsh-arena: ${MOVE_TOOL} for ${side} of ${matchId}`,
      ))
      disposers.push(ctx.effect(
        () => agent.ctx.tools.register(resignTool),
        `dsh-arena: ${RESIGN_TOOL} for ${side} of ${matchId}`,
      ))
      armed.set(`${matchId}:${side}`, sessionId)
      return () => {
        for (const dispose of disposers) {
          try {
            if (typeof dispose === 'function') dispose()
          } catch (error) {
            warn('arena: disposing a player tool failed', error)
          }
        }
        armed.delete(`${matchId}:${side}`)
      }
    },

    /**
     * Wake one player session and wait for it to finish its turn.
     *
     * The prompt is admitted through `sessionController.prompt`, the same
     * path the GUI uses: it resumes a cold Session, validates the content, and
     * reports a structured failure instead of silently queueing.
     *
     * @returns {Promise<{moved: boolean}>}
     */
    async wake({ sessionId, text, matchId, side, isCurrent }) {
      trace(`${side} waking ${sessionId} for match ${matchId}`)
      const outcome = await wakeAndWait(ctx, sessionId, {
        text,
        matchId,
        side,
        waiters: waiting,
        abortControllers,
        isCurrent,
        warn,
        trace,
      })
      trace(`${side} wake settled`, outcome)
      return outcome
    },

    announce(match, message) {
      warn(`arena: ${message}`)
    },

    changed() {
      // The client polls; nothing to push from here yet.
    },

    /**
     * Hand a finished match's seat conversations back to the workspace.
     *
     * A seat is an ordinary conversation in the user's workspace, so leaving it in
     * place buries their own sessions under identically named entries that never go
     * away. Archiving is the only non-destructive option: the Host has no delete for
     * sessions, and an archived conversation keeps its transcript and can be brought
     * back from the archive (the window does that when a match card is opened).
     */
    async retirePlayers(match, reason) {
      for (const player of match.players ?? []) {
        if (player.kind !== 'ai') continue
        const sessionId = player.sessionId
        if (typeof sessionId !== 'string' || sessionId === '') continue
        try {
          // A seat can still be mid-turn when a match is aborted, and archiving a
          // live session is refused unless the archive is allowed to stop it.
          await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
          trace(`${player.side} seat archived`, { sessionId, matchId: match.id, reason })
        } catch (error) {
          // Cleanup is a courtesy: a Host that refuses it must not fail the match.
          warn(`arena: could not archive the ${player.side} seat session`, error)
        }
      }
    },
  }

  const promptSettings = new PromptSettingsStore({ warn })

  const engine = new ArenaEngine({
    // Every game this arena can host; see lib/games.js.
    rulesById: GAMES,
    store,
    host,
    warn: (message, error) => warn(message, error),
    prompts: defaultPromptSettings(),
  })

  const ready = (async () => {
    // Prompt settings load first: the very first match must already use them.
    try {
      engine.setPrompts(await promptSettings.load())
    } catch (error) {
      warn('arena: could not load prompt settings, using the built-in preset', error)
    }
    try {
      await engine.init()
    } catch (error) {
      warn('arena: initializing the store failed', error)
    }
    return engine
  })()

  const disposeRoutes = registerRoutes(ctx, {
    engine,
    ready,
    warn,
    trace,
    promptSettings,
  })

  ctx.effect(() => async () => {
    try {
      disposeRoutes?.()
    } catch (error) {
      warn('arena: disposing routes failed', error)
    }
    // Settle any turn waiter instead of leaving a dangling promise.
    for (const waiter of [...waiting]) {
      try {
        waiter.settle(undefined)
      } catch {
        // Already settled.
      }
    }
    waiting.clear()
    // Abort prompt admissions still in flight so none resolves after unload.
    for (const controller of [...abortControllers]) {
      try {
        controller.abort()
      } catch {
        // Already aborted.
      }
    }
    abortControllers.clear()
    await engine.close().catch((error) => warn('arena: closing the engine failed', error))
  }, 'dsh-arena: shutdown')
}

/**
 * Workspaces a player session can join, with the one used when the caller names
 * none.
 *
 * Order matters and is preserved: `workspaceRegistry.list()` returns the
 * registry's own order, which is what the sidebar shows and what the user can
 * drag. An earlier version re-sorted by `updatedAt`, which was doubly wrong —
 * it ignored the user's arrangement, and because creating a player session
 * itself bumps that workspace's timestamp, the "most recent" default reinforced
 * itself so a deliberate choice was never honoured on the next match.
 *
 * @returns `{{ items: {id,title,path}[], defaultId?: string }}` in registry order
 */
function workspaceChoices(ctx) {
  let workspaces = []
  try {
    workspaces = ctx.workspaceRegistry.list()
  } catch {
    return { items: [], defaultId: undefined }
  }
  const items = workspaces.map((workspace) => ({
    id: workspace.id,
    title: workspace.title,
    path: workspace.path,
  }))
  return { items, defaultId: items[0]?.id }
}

/** Resolve a requested workspace id, falling back to the default. */
function resolveWorkspaceId(ctx, requested) {
  const { items, defaultId } = workspaceChoices(ctx)
  if (typeof requested === 'string' && items.some((item) => item.id === requested)) return requested
  return defaultId
}

/** Create one persistent, top-level player session. */
async function createPlayerSession(ctx, { workspaceId, side, matchId, agentPreset }) {
  const request = {
    ...(workspaceId === undefined ? { cwd: resolveDshHome(process.env) } : { workspaceId }),
    // Sent at creation because a Session's composition is fixed once its first
    // turn starts. An absent value composes the deployment's own default.
    ...(agentPreset === null || agentPreset === undefined ? {} : { agentPreset }),
  }
  return ctx.sessionController.create(request)
}

/**
 * Wake a session and resolve when its turn settles.
 *
 * The prompt goes through `sessionController.prompt` (the GUI's own admission
 * path) so a failure is reported rather than silently queued. The durable
 * `turn/end` event is the completion signal; the match position is the
 * authoritative "did it move" signal.
 */
function wakeAndWait(ctx, sessionId, { text, matchId, side, waiters, abortControllers, isCurrent, warn, trace = () => {} }) {
  return new Promise((resolve, reject) => {
    let settled = false
    let timer
    // One signal owns this turn's prompt admission, so finishing the turn can
    // release anything still pending behind it.
    const admission = new AbortController()
    abortControllers.add(admission)
    /** Abandon this turn's admission: unregister it and cancel anything pending. */
    const abandonAdmission = () => {
      abortControllers.delete(admission)
      try {
        admission.abort()
      } catch {
        // Already aborted.
      }
    }

    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      stopTurnListener()
      stopDisposeListener()
      waiters.delete(waiter)
      // Drop the registry entry but do NOT abort: the admission call may still
      // be in flight, and aborting it here would reject a prompt that the
      // session has already accepted. The entry is only cancelled when the
      // turn is abandoned (timeout/unload).
      abortControllers.delete(admission)
      resolve(value)
    }

    const waiter = { settle: (value) => finish(value ?? { moved: false }) }
    waiters.add(waiter)

    const stopTurnListener = ctx.on('session/event', (session, event) => {
      if (session?.id !== sessionId) return
      trace(`${side} event ${event?.type}`, event?.type === 'turn/end' ? event.data?.reason : undefined)
      // `turn/end` means the session finished its turn, NOT that it moved.
      // Whether a move happened is decided by the caller from the match
      // position; reporting a move here made a session that ended its turn
      // without calling the tool look successful and left the seat stuck.
      if (event?.type === 'turn/end') finish({ moved: false })
    })

    // A session disposed mid-turn must not hang the match.
    const stopDisposeListener = ctx.on('agent/disposed', (payload) => {
      if (payload?.agent?.id !== sessionId) return
      finish({ moved: false })
    })

    const timeoutMs = 10 * 60 * 1000
    timer = setTimeout(() => {
      warn(`arena: the ${side} player did not finish its turn within ${Math.round(timeoutMs / 60000)} minutes`)
      abandonAdmission()
      try {
        ctx.sessionController.cancel({ sessionId })
      } catch (error) {
        warn('arena: cancelling a stalled player turn failed', error)
      }
      finish({ moved: false })
    }, timeoutMs)
    timer?.unref?.()

    // Admit the prompt. `prompt(request, signal)` reads the signal before it
    // does anything else, so a real AbortSignal is mandatory; it also resumes a
    // cold Session and throws a structured error, so a refusal surfaces instead
    // of parking forever.
    Promise.resolve()
      .then(() => ctx.sessionController.prompt({
        sessionId,
        requestId: globalThis.crypto?.randomUUID?.() ?? `req-${Date.now()}`,
        mode: 'queue',
        content: [{ type: 'text', text }],
      }, admission.signal))
      .then(() => {
        trace(`${side} prompt admitted for ${sessionId}`)
      }, (error) => {
        trace(`${side} prompt FAILED`, error instanceof Error ? `${error.name}: ${error.message}` : String(error))
        if (settled) return
        settled = true
        clearTimeout(timer)
        stopTurnListener()
        stopDisposeListener()
        waiters.delete(waiter)
        abortControllers.delete(admission)
        reject(error)
      })
  })
}

/**
 * The title of one session, or null when it has none yet.
 *
 * The list summary usually carries it, and the exact projection is the fallback -- a
 * session that has never been titled is not one of ours, so a null answer simply
 * leaves it alone.
 *
 * @param {object} ctx @param {object} summary
 * @returns {Promise<string|null>}
 */
async function readSessionTitle(ctx, summary) {
  const hint = summary?.projections?.values?.title
  if (typeof hint === 'string' && hint !== '') return hint
  try {
    const exact = await ctx.sessionController.projections({ sessionId: summary.sessionId })
    const value = exact?.values?.title
    return typeof value === 'string' && value !== '' ? value : null
  } catch {
    return null
  }
}

/** Register the JSON API used by the floating window. */
function registerRoutes(ctx, { engine, ready, warn, trace = () => {}, promptSettings }) {
  const disposers = []
  const register = (path, handler) => {
    try {
      disposers.push(ctx.webServer.register({ kind: 'exact', path, handler }))
    } catch (error) {
      warn(`arena: could not register the route ${path}`, error)
    }
  }

  /* Authentication is not this plugin's business any more.
   *
   * Up to DSH 0.2 a route checked its caller itself through
   * `connection.requestRejection`. DSH 0.3 removed that method and moved admission
   * into `webServer.register`, where every route defaults to `auth: 'required'`.
   * Keeping the old check did not merely go stale -- it refused every caller with a
   * 403, because the method it probed for no longer exists on the service. */
  const guarded = (handler) => async (req, res) => {
    try {
      await ready
      await handler(req, res)
    } catch (error) {
      // `code` is the contract the window translates; `message` is a developer
      // diagnostic and is intentionally English.
      const code = typeof error?.code === 'string' && error.code !== '' ? error.code : 'arena-error'
      sendJson(res, 400, {
        ok: false,
        error: {
          code,
          message: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }

  register(ROUTES.state, guarded(async (req, res) => {
    if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET')
    sendJson(res, 200, {
      ok: true,
      matches: engine.listSnapshots(),
      games: listGames(),
    })
  }))

  register(ROUTES.models, guarded(async (req, res) => {
    if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET')
    const catalog = await engine.listModels()
    sendJson(res, 200, { ok: true, catalog })
  }))

  register(ROUTES.workspaces, guarded(async (req, res) => {
    if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET')
    const { items, defaultId } = workspaceChoices(ctx)
    sendJson(res, 200, { ok: true, workspaces: items, defaultId })
  }))

  // ---- prompt configuration ------------------------------------------------
  // The prompt is built Host-side, so the window reads and writes it here rather
  // than keeping a copy in localStorage.
  const promptPayload = () => ({
    prompts: promptSettings.get(),
    presets: PRESETS,
    // Built-in defaults travel with the package, so a fresh install already has
    // both languages and needs no download.
    builtins: PROMPT_PRESETS,
    footer: PROTOCOL_FOOTER,
    placeholders: PLACEHOLDERS,
    maxChars: MAX_PROMPT_CHARS,
    inspection: {
      persona: inspectTemplate(promptSettings.get().persona),
      turn: inspectTemplate(promptSettings.get().turn),
    },
  })

  register(ROUTES.prompts, guarded(async (req, res) => {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, ...promptPayload() })
      return
    }
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'GET, POST')
    const body = await readJsonBody(req)
    const verdict = validatePromptSettings(body)
    if (!verdict.ok) {
      sendJson(res, 400, { ok: false, error: { code: verdict.code, message: verdict.message } })
      return
    }
    try {
      await promptSettings.save(verdict.value)
    } catch (error) {
      warn('arena: persisting prompt settings failed', error)
      sendJson(res, 500, {
        ok: false,
        error: { code: 'persist-failed', message: error instanceof Error ? error.message : String(error) },
      })
      return
    }
    // Live for the next turn; already-sent messages are unaffected.
    engine.setPrompts(verdict.value)
    sendJson(res, 200, { ok: true, ...promptPayload() })
  }))

  // ---- arena-wide agent preset ---------------------------------------------
  // The preset decides which tools and prompt sections a player session composes,
  // so it changes both the cost and the reliability of a match. It is a single
  // arena-wide choice: both seats must run the same composition to be fair.
  const presetPayload = async () => {
    let presets = []
    let failures = []
    try {
      const roster = await ctx.agentPresets.list()
      presets = (roster ?? []).map((preset) => ({
        id: preset.id,
        name: preset.name ?? preset.id,
        description: preset.description ?? null,
        // A preset that failed to activate cannot compose a session; the UI must
        // offer it disabled rather than let a match die at creation.
        broken: preset.broken ?? null,
        isDefault: preset.isDefault === true,
      }))
    } catch (error) {
      warn('arena: could not read the agent preset roster', error)
      failures = [{
        id: 'roster',
        message: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      }]
      trace('agent preset roster FAILED', failures[0].message)
      presets = []
    }
    return { selected: promptSettings.getAgentPreset(), presets, failures }
  }

  register(ROUTES.agentPreset, guarded(async (req, res) => {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, ...(await presetPayload()) })
      return
    }
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'GET, POST')
    const body = await readJsonBody(req)
    // `null` clears the choice and returns to the deployment default.
    const requested = body?.agentPreset === undefined || body?.agentPreset === null
      ? null
      : String(body.agentPreset)
    if (requested !== null) {
      // Reject an unknown or broken preset here rather than at match creation.
      let roster = []
      try {
        roster = await ctx.agentPresets.list()
      } catch (error) {
        warn('arena: could not verify the requested preset', error)
        trace('agent preset verify FAILED', error instanceof Error ? error.message : String(error))
      }
      const found = (roster ?? []).find((preset) => preset.id === requested)
      if (found === undefined) {
        sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: `unknown agent preset "${requested}"` },
        })
        return
      }
      if (found.broken !== undefined && found.broken !== null) {
        sendJson(res, 400, {
          ok: false,
          error: { code: 'bad-request', message: `agent preset "${requested}" cannot compose a session` },
        })
        return
      }
    }
    try {
      await promptSettings.saveAgentPreset(requested)
    } catch (error) {
      warn('arena: persisting the agent preset failed', error)
      sendJson(res, 500, {
        ok: false,
        error: { code: 'persist-failed', message: error instanceof Error ? error.message : String(error) },
      })
      return
    }
    sendJson(res, 200, { ok: true, ...(await presetPayload()) })
  }))

  register(ROUTES.promptsPreview, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req)
    const verdict = validatePromptSettings(body)
    if (!verdict.ok) {
      sendJson(res, 400, { ok: false, error: { code: verdict.code, message: verdict.message } })
      return
    }
    const prompts = verdict.value
    const rules = chessRules
    // A synthetic match at the opening position: enough for every placeholder to
    // resolve without touching live arena state.
    const sampleMatch = {
      id: 'preview',
      state: rules.createInitialState(),
      players: [
        { side: 'red', kind: 'ai', name: 'Red AI', model: { provider: 'provider', model: 'model-a' } },
        { side: 'black', kind: 'ai', name: 'Black AI', model: { provider: 'provider', model: 'model-b' } },
      ],
    }
    const persona = buildPersonaPrompt({
      matchId: sampleMatch.id,
      side: 'red',
      playerName: 'Red AI',
      model: sampleMatch.players[0].model,
      prompts,
    })
    const turn = buildTurnPrompt({ match: sampleMatch, rules, side: 'red', prompts })
    sendJson(res, 200, {
      ok: true,
      persona,
      turn,
      inspection: { persona: inspectTemplate(prompts.persona), turn: inspectTemplate(prompts.turn) },
    })
  }))

  register(ROUTES.promptsReset, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req)
    const preset = body?.preset === 'en' ? 'en' : 'zh'
    const defaults = normalizePromptSettings({
      preset,
      lang: preset,
      persona: PROMPT_PRESETS[preset].persona,
      turn: PROMPT_PRESETS[preset].turn,
    })
    try {
      await promptSettings.save(defaults)
    } catch (error) {
      warn('arena: resetting prompt settings failed', error)
      sendJson(res, 500, {
        ok: false,
        error: { code: 'persist-failed', message: error instanceof Error ? error.message : String(error) },
      })
      return
    }
    engine.setPrompts(defaults)
    sendJson(res, 200, { ok: true, ...promptPayload() })
  }))

  register(ROUTES.create, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req, res)
    if (body === undefined) return
    // An unknown id is a client bug, not a reason to quietly start a different
    // game: the window would then render a board that does not match the rules.
    if (typeof body.gameId === 'string' && body.gameId !== '' && !hasGame(body.gameId)) {
      sendJson(res, 400, {
        ok: false,
        error: { code: 'bad-request', message: `unknown game "${body.gameId}"` },
      })
      return
    }
    const view = await engine.createMatch({
      gameId: typeof body.gameId === 'string' && body.gameId !== '' ? body.gameId : chessRules.id,
      red: body.red,
      black: body.black,
      workspaceId: typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      autoStart: body.autoStart !== false,
    })
    sendJson(res, 200, { ok: true, match: view })
  }))

  register(ROUTES.move, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req, res)
    if (body === undefined) return
    if (typeof body.matchId !== 'string' || typeof body.side !== 'string') {
      sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'matchId and side are required' } })
      return
    }
    const view = await engine.humanMove(body.matchId, body.side, {
      from: String(body.from ?? ''),
      to: String(body.to ?? ''),
    })
    sendJson(res, 200, { ok: true, match: view })
  }))

  register(ROUTES.resign, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req, res)
    if (body === undefined) return
    if (typeof body.matchId !== 'string' || typeof body.side !== 'string') {
      sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'matchId and side are required' } })
      return
    }
    const view = await engine.resign(body.matchId, body.side)
    sendJson(res, 200, { ok: true, match: view })
  }))

  register(ROUTES.begin, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req, res)
    if (body === undefined) return
    const view = await engine.begin(String(body.matchId ?? ''))
    sendJson(res, 200, { ok: true, match: view })
  }))

  register(ROUTES.abort, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req, res)
    if (body === undefined) return
    // The reason is a stable code, never a sentence: the window localizes it.
    const view = await engine.abort(String(body.matchId ?? ''), 'user')
    sendJson(res, 200, { ok: true, match: view })
  }))

  /**
   * Seat conversations that no live match is using.
   *
   * A seat is titled by this plugin and by nothing else, so a conversation whose
   * title is one of the two seat names -- optionally with the match id this build
   * appends -- is one of ours. A match that is still running keeps its seats out of
   * the list, because those conversations are in use.
   */
  async function scanSeatSessions() {
    const inUse = new Set()
    for (const view of engine.listSnapshots()) {
      if (view.status !== 'active') continue
      for (const player of view.players ?? []) {
        if (typeof player.sessionId === 'string') inUse.add(player.sessionId)
      }
    }

    let summaries = []
    try {
      const listed = await ctx.sessionController.list({})
      summaries = Array.isArray(listed?.items) ? listed.items : []
    } catch (error) {
      warn('arena: could not list sessions for cleanup', error)
      return []
    }

    const found = []
    for (const summary of summaries) {
      const sessionId = summary?.sessionId
      if (typeof sessionId !== 'string' || sessionId === '') continue
      const title = await readSessionTitle(ctx, summary)
      if (title === null) continue
      // Exactly what `defaultAiName` writes, with or without this build's match id.
      if (!/^(Red|Black) AI( · \S+)?$/.test(title)) continue
      found.push({
        sessionId,
        title,
        updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : null,
        inUse: inUse.has(sessionId),
      })
    }
    return found
  }

  register(ROUTES.cleanup, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req, res)
    if (body === undefined) return

    const candidates = await scanSeatSessions()
    const wanted = Array.isArray(body.sessionIds)
      ? new Set(body.sessionIds.filter((id) => typeof id === 'string'))
      : null
    const chosen = candidates.filter(
      (entry) => !entry.inUse && (wanted === null || wanted.has(entry.sessionId)),
    )

    // `apply` is opt-in: a bare call is the inventory the window shows first.
    let archived = 0
    if (body.apply === true) {
      for (const entry of chosen) {
        try {
          await ctx.workspaceRegistry.archiveSession(entry.sessionId, { stopActivity: true })
          archived += 1
        } catch (error) {
          warn(`arena: could not archive the seat session ${entry.sessionId}`, error)
        }
      }
      if (archived > 0) trace('seat cleanup', { archived })
    }

    sendJson(res, 200, {
      ok: true,
      candidates,
      archivable: chosen.map((entry) => entry.sessionId),
      archived,
    })
  }))

  register(ROUTES.reopen, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req, res)
    if (body === undefined) return
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (sessionId === '') {
      sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'sessionId is required' } })
      return
    }
    // Unarchiving an id that is not archived is a no-op, so opening a live seat is
    // exactly as cheap as opening a retired one.
    try {
      await ctx.workspaceRegistry.unarchiveSession(sessionId)
    } catch (error) {
      warn('arena: could not restore the seat session', error)
    }
    sendJson(res, 200, { ok: true })
  }))

  register(ROUTES.forget, guarded(async (req, res) => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
    const body = await readJsonBody(req, res)
    if (body === undefined) return
    const removed = await engine.forget(String(body.matchId ?? ''))
    sendJson(res, 200, { ok: true, removed })
  }))

  return () => {
    for (const dispose of disposers) {
      try {
        if (typeof dispose === 'function') dispose()
      } catch (error) {
        warn('arena: disposing a route failed', error)
      }
    }
  }
}


/** Write one JSON response. */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** Answer a method mismatch. */
function sendMethodNotAllowed(res, allowed) {
  res.statusCode = 405
  res.setHeader('allow', allowed)
  res.end()
}

/** Read a bounded JSON body, answering the request itself on failure. */
async function readJsonBody(req, res) {
  const essence = String(req.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase()
  if (essence !== 'application/json') {
    sendJson(res, 415, { ok: false, error: { code: 'unsupported-media-type', message: 'content-type must be application/json' } })
    return undefined
  }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      size += chunk.byteLength
      if (size > MAX_BODY_BYTES) {
        req.resume()
        sendJson(res, 413, { ok: false, error: { code: 'too-large', message: 'request body is too large' } })
        return undefined
      }
      chunks.push(chunk)
    }
  } catch {
    sendJson(res, 400, { ok: false, error: { code: 'bad-body', message: 'could not read the request body' } })
    return undefined
  }
  const text = Buffer.concat(chunks, size).toString('utf8')
  if (text.trim() === '') return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      sendJson(res, 400, { ok: false, error: { code: 'bad-json', message: 'body must be a JSON object' } })
      return undefined
    }
    return parsed
  } catch {
    sendJson(res, 400, { ok: false, error: { code: 'bad-json', message: 'body is not valid JSON' } })
    return undefined
  }
}

// Re-exported for tests and for the client's route table.
export { ROUTES, API_PREFIX }

/** Render any value as a compact JSON string for tracing. */
function safeJson(value) {
  try {
    return typeof value === 'string' ? value : JSON.stringify(value)
  } catch {
    return String(value)
  }
}
