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
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error)?.code
      if (code !== 'ENOENT') {
        // Unreadable or malformed: keep the default and say so once.
        this.warn(`arena: could not read prompt settings at ${this.path}`, error)
      }
      this.prompts = normalizePromptSettings(undefined)
      this.agentPreset = null
      this.retirement = 'keep'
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
