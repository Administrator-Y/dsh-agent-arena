/**
 * Durable storage for the arena's prompt configuration.
 *
 * A separate document from the match store: prompt settings are read on the
 * first turn of every match and written rarely, while the match document is
 * written on every move. Keeping them apart means a settings save can never
 * race a move write, and a corrupted settings file cannot take the matches down
 * with it (it falls back to the built-in preset instead).
 */

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { normalizePromptSettings } from './prompts.js'
import { resolveDshHome } from './store.js'

/**
 * Normalize the stored arena-wide agent preset choice.
 *
 * `null` means "follow the deployment's own default", which is what a match got
 * before the choice existed. Anything unrecognised also falls back to that, so a
 * hand-edited settings file can never pin an unloadable preset.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeAgentPreset(raw) {
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null
}

/**
 * What happens to an AI seat's conversation when its match ends.
 *
 * `keep` is the default because a seat really is one of the user's own
 * conversations: nothing should disappear from their sidebar unless they asked for
 * it. `archive` hides the finished match's seats instead; the transcript survives
 * and the match card brings it back.
 *
 * There is no `delete`: the Host exposes no way to remove a session, and losing a
 * conversation is not a reasonable default for a board game.
 */
export const RETIREMENT_CHOICES = ['keep', 'archive']

/**
 * Normalize the stored retirement choice, falling back to leaving seats alone.
 * @param {unknown} raw
 * @returns {'keep' | 'archive'}
 */
export function normalizeRetirement(raw) {
  return raw === 'archive' ? 'archive' : 'keep'
}

/**
 * What to do when a seat's turn runs out of time.
 *
 * `wait`   -- mark the seat as failed and leave the match where it is. The player can
 *             open that session, ask it to move again, or abort the match.
 * `forfeit`-- end the match and award it to the other side.
 * `retry`  -- wake the seat again, up to the retry count, then forfeit so the match
 *             never sits unresolved.
 */
export const TIMEOUT_ACTIONS = ['wait', 'forfeit', 'retry']

/** Default time a seat may take on one turn: ten minutes. */
export const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000

/** Upper bound for a finite timeout, so a typo cannot disable the guard by accident. */
export const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000

/** How many times `retry` wakes the seat again before giving the match away. */
export const DEFAULT_RETRY_COUNT = 2

/** Largest accepted retry count; more than this is a configuration mistake. */
export const MAX_RETRY_COUNT = 10

/**
 * Normalize the turn timeout. `0` means no limit, which is deliberate and supported;
 * anything else is clamped into a range a turn can plausibly take.
 * @param {unknown} raw
 */
export function normalizeTimeoutMs(raw) {
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(MAX_TIMEOUT_MS, Math.round(value))
}

/**
 * Normalize the timeout action, defaulting to leaving the match alone.
 * @param {unknown} raw
 * @returns {'wait' | 'forfeit' | 'retry'}
 */
export function normalizeTimeoutAction(raw) {
  return raw === 'forfeit' || raw === 'retry' ? raw : 'wait'
}

/**
 * Normalize the retry count used by the `retry` action.
 * @param {unknown} raw
 */
export function normalizeRetryCount(raw) {
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(value) || value < 0) return DEFAULT_RETRY_COUNT
  return Math.min(MAX_RETRY_COUNT, Math.round(value))
}

/** Current on-disk document version. */
const SETTINGS_VERSION = 1

/** Default settings document path beside the match document. */
export function defaultSettingsPath(env = process.env) {
  return join(resolveDshHome(env), 'arena', 'settings.json')
}

export class PromptSettingsStore {
  /**
   * @param {object} [options]
   * @param {string} [options.path]
   * @param {object} [options.env]
   * @param {(message: string, error?: unknown) => void} [options.warn]
   */
  constructor({ path, env, warn } = {}) {
    this.path = path ?? defaultSettingsPath(env)
    this.warn = warn ?? (() => {})
    /** @type {ReturnType<typeof normalizePromptSettings>} */
    this.prompts = normalizePromptSettings(undefined)
    /** Arena-wide agent preset, or null to follow the deployment default. */
    this.agentPreset = null
    /** What to do with a seat's conversation when its match ends. */
    this.retirement = 'keep'
    /** Turn timeout in milliseconds; 0 means no limit. */
    this.timeoutMs = DEFAULT_TIMEOUT_MS
    /** What happens when a seat runs out of time. */
    this.timeoutAction = 'wait'
    /** How many extra attempts the `retry` action makes. */
    this.retryCount = DEFAULT_RETRY_COUNT
    this.loaded = false
  }

  /**
   * Read the document once.
   * A missing or corrupt file is not an error: the built-in Chinese preset is
   * the documented default, so the arena keeps working.
   */
  async load() {
    if (this.loaded) return this.prompts
    this.loaded = true
    try {
      const text = await readFile(this.path, 'utf8')
      const parsed = JSON.parse(text)
      const stored = parsed !== null && typeof parsed === 'object' ? parsed.prompts : undefined
      this.prompts = normalizePromptSettings(stored)
      this.agentPreset = normalizeAgentPreset(parsed?.agentPreset)
      this.retirement = normalizeRetirement(parsed?.retirement)
      // An absent value keeps the documented default; an explicit 0 is "no limit".
      this.timeoutMs = parsed?.timeoutMs === undefined
        ? DEFAULT_TIMEOUT_MS
        : normalizeTimeoutMs(parsed.timeoutMs)
      this.timeoutAction = normalizeTimeoutAction(parsed?.timeoutAction)
      this.retryCount = normalizeRetryCount(parsed?.retryCount)
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error)?.code
      if (code !== 'ENOENT') {
        // Unreadable or malformed: keep the default and say so once.
        this.warn(`arena: could not read prompt settings at ${this.path}`, error)
      }
      this.prompts = normalizePromptSettings(undefined)
      this.agentPreset = null
      this.retirement = 'keep'
      this.timeoutMs = DEFAULT_TIMEOUT_MS
      this.timeoutAction = 'wait'
      this.retryCount = DEFAULT_RETRY_COUNT
    }
    return this.prompts
  }

  /** Current in-memory settings. */
  get() {
    return this.prompts
  }

  /** The chosen agent preset, or null for the deployment default. */
  getAgentPreset() {
    return this.agentPreset
  }

  /** What to do with a seat's conversation when its match ends. */
  getRetirement() {
    return this.retirement
  }

  /** The turn timeout and what to do when it runs out. */
  getTimeout() {
    return {
      timeoutMs: this.timeoutMs,
      action: this.timeoutAction,
      retryCount: this.retryCount,
    }
  }

  /**
   * Replace the timeout policy. Throws only when the write fails; the caller has
   * already normalized the values.
   * @param {{timeoutMs: number, action: string, retryCount: number}} next
   */
  async saveTimeout(next) {
    // An omitted field keeps its current value: a partial save must not silently turn
    // the timeout off, because "no limit" is a valid but very different setting.
    if (next?.timeoutMs !== undefined) this.timeoutMs = normalizeTimeoutMs(next.timeoutMs)
    if (next?.action !== undefined) this.timeoutAction = normalizeTimeoutAction(next.action)
    if (next?.retryCount !== undefined) this.retryCount = normalizeRetryCount(next.retryCount)
    await this.flush(this.document())
    return this.getTimeout()
  }

  /**
   * Choose what happens to seat conversations at the end of a match.
   * @param {'keep' | 'archive'} retirement
   */
  async saveRetirement(retirement) {
    this.retirement = normalizeRetirement(retirement)
    await this.flush(this.document())
    return this.retirement
  }

  /** The whole document, so one writer cannot drop another field. */
  document() {
    return {
      version: SETTINGS_VERSION,
      prompts: this.prompts,
      agentPreset: this.agentPreset,
      retirement: this.retirement,
      timeoutMs: this.timeoutMs,
      timeoutAction: this.timeoutAction,
      retryCount: this.retryCount,
    }
  }

  /**
   * Replace and persist. Throws only when the write itself fails; the caller
   * has already validated the value.
   * @param {object} prompts normalized settings
   */
  async save(prompts) {
    this.prompts = prompts
    await this.flush(this.document())
    return this.prompts
  }

  /**
   * Choose the agent preset used by subsequently created player sessions.
   * @param {string | null} agentPreset
   */
  async saveAgentPreset(agentPreset) {
    this.agentPreset = normalizeAgentPreset(agentPreset)
    await this.flush(this.document())
    return this.agentPreset
  }

  /** Write the document atomically (temp file + rename). */
  async flush(document) {
    await mkdir(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(temporary, `${JSON.stringify(document, undefined, 2)}\n`, 'utf8')
      await this.replaceWithRetry(temporary)
    } catch (error) {
      await unlink(temporary).catch(() => {})
      throw error
    }
  }

  /**
   * Rename onto the document, retrying the transient Windows sharing error that
   * a reader or an indexer can cause.
   */
  async replaceWithRetry(temporary) {
    const attempts = 6
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        await rename(temporary, this.path)
        return
      } catch (error) {
        const code = /** @type {NodeJS.ErrnoException} */ (error)?.code
        const transient = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
        if (!transient || attempt === attempts - 1) throw error
        await new Promise((resolve) => setTimeout(resolve, 5 * 2 ** attempt))
      }
    }
  }
}
