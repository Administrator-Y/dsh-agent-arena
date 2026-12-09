/**
 * Durable match storage: one JSON document under the Harness home, replaced
 * atomically (temp file + rename) so a crash mid-write cannot truncate it.
 *
 * The platform owns its own state here rather than appending events to a DSH
 * session log: matches are cross-session, outlive any one conversation, and
 * must not appear in a player's transcript.
 */

import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, basename } from 'node:path'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'

/** Current on-disk document version. */
const STORE_VERSION = 1

/** Resolve the Harness home the same way the rest of DSH does. */
export function resolveDshHome(env = process.env) {
  const configured = env.DSH_HOME
  if (typeof configured === 'string' && configured.trim() !== '') {
    if (configured === '~') return homedir()
    if (configured.startsWith('~/') || configured.startsWith('~\\')) {
      return join(homedir(), configured.slice(2))
    }
    return configured
  }
  return join(homedir(), '.dsh')
}

/** Default document path for arena state. */
export function defaultStorePath(env = process.env) {
  return join(resolveDshHome(env), 'arena', 'matches.json')
}

/**
 * A tiny append-mostly JSON store with an explicit in-memory cache.
 *
 * Writes are serialized on one chain so two concurrent callers cannot
 * interleave a read-modify-write.
 */
export class MatchStore {
  /**
   * @param {object} options
   * @param {string} [options.path] document path; defaults to the Harness home
   * @param {object} [options.env] environment used to resolve `DSH_HOME`
   * @param {(message: string, error?: unknown) => void} [options.warn]
   */
  constructor({ path, env, warn } = {}) {
    this.path = path ?? defaultStorePath(env)
    this.warn = warn ?? (() => {})
    /** @type {{version:number, matches: Record<string, object>}|null} */
    this.document = null
    this.chain = Promise.resolve()
    this.loaded = false
  }

  /** Read the document once; a missing or corrupt file yields an empty document. */
  async load() {
    if (this.loaded) return this.document
    this.loaded = true
    try {
      const text = await readFile(this.path, 'utf8')
      const parsed = JSON.parse(text)
      if (parsed !== null && typeof parsed === 'object' && typeof parsed.matches === 'object' && parsed.matches !== null) {
        this.document = { version: parsed.version ?? STORE_VERSION, matches: parsed.matches }
      } else {
        this.document = { version: STORE_VERSION, matches: {} }
        this.warn('arena: stored match document had an unexpected shape; starting empty')
      }
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error)?.code !== 'ENOENT') {
        this.warn(`arena: could not read ${this.path}; starting empty`, error)
      }
      this.document = { version: STORE_VERSION, matches: {} }
    }
    return this.document
  }

  /** Every stored match, most recently updated first. */
  async list() {
    const document = await this.load()
    return Object.values(document.matches).sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
  }

  /** One stored match by id. */
  async get(id) {
    const document = await this.load()
    return document.matches[id]
  }

  /**
   * Insert or replace one match and flush the document.
   * @param {object} match match value written under its own id
   */
  async put(match) {
    return this.mutate((document) => {
      document.matches[match.id] = match
    })
  }

  /** Delete one match by id. */
  async remove(id) {
    return this.mutate((document) => {
      delete document.matches[id]
    })
  }

  /** Run one mutation against the document and flush it. */
  async mutate(work) {
    const run = this.chain.then(async () => {
      const document = await this.load()
      const result = await work(document)
      await this.flush(document)
      return result
    })
    // Keep the chain alive after a failure so one rejected write cannot
    // poison every later one.
    this.chain = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Write the whole document through a temp file and a rename.
   *
   * Windows refuses to replace a file another handle holds open, and antivirus
   * or a concurrent reader can hold it for a few milliseconds, so the rename is
   * retried briefly before the write is reported as failed.
   */
  async flush(document) {
    await mkdir(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(temporary, `${JSON.stringify(document, undefined, 2)}\n`, 'utf8')
      await this.replaceWithRetry(temporary)
    } catch (error) {
      // A failed rename must not leave temp files accumulating beside it.
      await unlink(temporary).catch(() => {})
      throw error
    }
  }

  /** Rename onto the document, retrying the transient Windows sharing error. */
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
        // 5ms, 10ms, 20ms, 40ms, 80ms — long enough for a reader to release.
        await new Promise((resolve) => setTimeout(resolve, 5 * 2 ** attempt))
      }
    }
  }

  /**
   * Remove temp files a previously interrupted write left behind.
   * Only files matching this document's own `<name>.<hex>.tmp` pattern are
   * touched, so an unrelated file is never deleted.
   */
  async sweepTempFiles() {
    const directory = dirname(this.path)
    const prefix = `${basename(this.path)}.`
    let entries
    try {
      entries = await readdir(directory)
    } catch {
      return 0
    }
    let removed = 0
    for (const entry of entries) {
      if (!entry.startsWith(prefix) || !entry.endsWith('.tmp')) continue
      const middle = entry.slice(prefix.length, -'.tmp'.length)
      if (!/^[0-9a-f]{12}$/.test(middle)) continue
      try {
        await unlink(join(directory, entry))
        removed += 1
      } catch {
        // Another writer may be mid-rename; leave it alone.
      }
    }
    return removed
  }
}
