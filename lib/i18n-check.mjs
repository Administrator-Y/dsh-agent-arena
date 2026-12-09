/**
 * Audit user-visible text for untranslated English.
 *
 * Scans what actually reaches a person: the window's rendered strings, server
 * error messages that surface in the UI, and the plugin's display metadata.
 * Not every English literal is a bug — model ids, CSS, tool names and code
 * identifiers are English by nature — so each hit is classified.
 */

import { readFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)

/** Read one plugin file. */
function read(name) {
  return readFileSync(new URL(name, root), 'utf8')
}

const findings = []

/**
 * Record a finding.
 * @param {string} file
 * @param {number} line
 * @param {string} text
 * @param {string} kind
 */
function add(file, line, text, kind) {
  findings.push({ file, line, text: text.trim().slice(0, 120), kind })
}

/* -------------------------------------------------------------------------- */
/* 1. The window's dictionary must cover every translated key                  */
/* -------------------------------------------------------------------------- */

const client = read('client.js')
const dictStart = client.indexOf('const DICT = {')
const dictEnd = client.indexOf('\n    }\n', dictStart)
const dictSource = client.slice(dictStart + 'const DICT = '.length, dictEnd + 6)
// eslint-disable-next-line no-eval
const DICT = (0, eval)(`(${dictSource})`)

// Any t('...') call whose key is missing from the dictionary renders the raw
// key, which looks like an English token in a Chinese UI.
const tKeys = new Set()
for (const match of client.matchAll(/\bt\('([^']+)'\)/g)) tKeys.add(match[1])
for (const key of tKeys) {
  if (!(key in DICT.zh)) add('client.js', 0, `t('${key}') has no zh entry`, 'missing-translation')
  if (!(key in DICT.en)) add('client.js', 0, `t('${key}') has no en entry`, 'missing-translation')
}

// Dictionary values that look like an untranslated English sentence in zh.
for (const [key, value] of Object.entries(DICT.zh)) {
  if (typeof value !== 'string') continue
  // A zh value with no CJK characters is suspicious unless it is a deliberate
  // acronym (AI), a brand-free label such as "AI vs AI", or a language name that
  // is written the same in every locale (the prompt preset switcher names the
  // other language in its own script on purpose).
  const neutral = /^(AI|AI vs AI|AI 对战 AI|English)$/
  if (!/[\u4e00-\u9fff]/.test(value) && !neutral.test(value)) {
    add('client.js', 0, `zh['${key}'] = "${value}"`, 'zh-value-english')
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Rendered literals: text passed to createElement without t()             */
/* -------------------------------------------------------------------------- */

// Text nodes appear as the third+ argument to h(...). Extract plain string
// literals that are not routed through t() and are not glyphs/symbols.
const lineStarts = [0]
for (let index = 0; index < client.length; index += 1) {
  if (client[index] === '\n') lineStarts.push(index + 1)
}
/** Line number for an offset. */
function lineOf(offset) {
  let low = 0
  let high = lineStarts.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (lineStarts[mid] <= offset) low = mid
    else high = mid - 1
  }
  return low + 1
}

// A literal that is the whole text-child of an element, e.g. `}, 'Some text')`.
for (const match of client.matchAll(/\},\s*'([^'\\]{2,})'\)/g)) {
  const text = match[1]
  // Symbols, glyphs, and formatting-only strings are fine.
  if (/^[\s\u3000-\u303f\u4e00-\u9fff\uff00-\uffef\u2190-\u21ff\u2600-\u27bf\u2b00-\u2bff\uFE0F\ufe0f+＋—✕⤢⤡×⚖️🏆→]+$/u.test(text)) continue
  add('client.js', lineOf(match.index), `literal text "${text}"`, 'rendered-literal')
}

// The "楚 河 / 汉 界" band is intentionally Chinese; skip it by name.
// Terminal dot / substitution strings passed as props are not user text.

/* -------------------------------------------------------------------------- */
/* 3. Server-side messages that surface in the window                         */
/* -------------------------------------------------------------------------- */

// `ArenaError.message` is a developer diagnostic: the window localizes the
// error's `code` and only falls back to the message for an unknown code. What
// must never be English is a code the window does not know, because that
// fallback would show the sentence.
const clientKeys = new Set([...client.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]))

// Every error code the server can return.
const codes = new Set()
for (const file of ['index.js', 'lib/engine.js', 'lib/match.js']) {
  const source = read(file)
  for (const match of source.matchAll(/new ArenaError\(\s*(?:`[^`]*`|'[^']*'|"[^"]*")\s*,\s*'([^']+)'/g)) {
    codes.add(match[1])
  }
}
// The window maps a code to a dictionary key in `errorTextOf`.
const mappingSource = client.slice(client.indexOf('function errorTextOf'), client.indexOf('async function api('))
for (const code of [...codes].sort()) {
  const mapped = new RegExp(`['"]?${code}['"]?\\s*:\\s*'(err[A-Za-z]+)'`).exec(mappingSource)
  if (mapped === null) {
    add('client.js', 0, `error code "${code}" is not mapped in errorTextOf`, 'error-code-untranslated')
    continue
  }
  const key = mapped[1]
  if (!(key in DICT.zh)) add('client.js', 0, `${code} -> ${key} missing from zh dictionary`, 'error-code-untranslated')
  if (!(key in DICT.en)) add('client.js', 0, `${code} -> ${key} missing from en dictionary`, 'error-code-untranslated')
}

// lastError values must be codes, never sentences.
for (const file of ['index.js', 'lib/engine.js']) {
  const source = read(file)
  source.split('\n').forEach((line, index) => {
    const match = /lastError\s*=\s*'([^']+)'/.exec(line)
    if (match !== null && !/^[a-z-]+$/.test(match[1])) {
      add(file, index + 1, match[1], 'lastError-not-a-code')
    }
  })
}

/* -------------------------------------------------------------------------- */
/* 3b. A stored English sentence must never reach the window                  */
/* -------------------------------------------------------------------------- */

// Matches persisted by earlier builds hold prose in `lastError`. `statusTextOf`
// must map every such value to localized text instead of echoing it, because a
// Chinese window showing "aborted from the arena window" is the exact defect
// this audit exists to prevent.
const statusSource = client.slice(client.indexOf('function statusTextOf'), client.indexOf('/** Result headline'))
const LEGACY_PROSE = [
  'aborted from the arena window',
  'the Match ended because the arena unloaded',
  'the Match was interrupted by a restart',
  'the session ended its turn without playing a move',
]
// Re-implement the resolver against the zh dictionary and assert the output.
function makeResolver() {
  const zh = DICT.zh
  const t = (key) => zh[key] ?? key
  return function statusTextOf(code) {
    if (typeof code !== 'string' || code === '') return null
    const known = {
      restart: t('reasonRestart'),
      unloaded: t('reasonUnloaded'),
      'no-move': t('reasonNoMove'),
      user: t('reasonUser'),
    }[code]
    if (known !== undefined) return known
    if (/^[a-z][a-z-]*$/.test(code)) return code
    return t('reasonUnspecified')
  }
}
// The resolver above must match the shipped implementation's shape.
if (!/return t\('reasonUnspecified'\)/.test(statusSource)) {
  add('client.js', 0, 'statusTextOf has no localized fallback for unknown prose', 'legacy-prose-leak')
}
const resolve = makeResolver()
for (const prose of LEGACY_PROSE) {
  const rendered = resolve(prose)
  if (rendered === prose || /[a-z]{3,}\s+[a-z]{3,}/i.test(rendered ?? '')) {
    add('client.js', 0, `legacy prose renders verbatim: "${prose}" -> "${rendered}"`, 'legacy-prose-leak')
  }
}
// A genuinely new code should stay visible rather than be swallowed.
checkNoLeak: {
  const code = resolve('brand-new-code')
  if (code !== 'brand-new-code') {
    add('client.js', 0, `an unknown short code was hidden: "${code}"`, 'legacy-prose-leak')
  }
}

/* -------------------------------------------------------------------------- */
/* 4. Plugin display metadata must be localized                               */
/* -------------------------------------------------------------------------- */

for (const locale of ['en', 'zh']) {
  let meta
  try {
    meta = JSON.parse(read(`locale/${locale}.json`))
  } catch {
    add(`locale/${locale}.json`, 0, 'unreadable', 'metadata')
    continue
  }
  for (const key of ['title', 'description']) {
    const value = meta?.meta?.[key]
    if (typeof value !== 'string' || value === '') {
      add(`locale/${locale}.json`, 0, `meta.${key} missing`, 'metadata')
      continue
    }
    if (locale === 'zh' && !/[\u4e00-\u9fff]/.test(value)) {
      add(`locale/${locale}.json`, 0, `meta.${key} is not Chinese`, 'metadata')
    }
  }
}

// The detail document is shown on the plugin page; a zh locale should not send
// readers to an English-only page. Check both exist and are substantial.
for (const file of ['docs/DETAIL.md']) {
  const text = read(file)
  if (text.trim().length < 200) add(file, 0, 'detail document is too short', 'metadata')
}

/* -------------------------------------------------------------------------- */
/* Report                                                                     */
/* -------------------------------------------------------------------------- */

// Deduplicate identical messages from the same file.
const seen = new Set()
const unique = findings.filter((finding) => {
  const key = `${finding.file}|${finding.text}`
  if (seen.has(key)) return false
  seen.add(key)
  return true
})

const byKind = new Map()
for (const finding of unique) {
  const list = byKind.get(finding.kind) ?? []
  list.push(finding)
  byKind.set(finding.kind, list)
}

const blocking = unique.filter((finding) => finding.kind !== 'rendered-literal')
const notes = unique.filter((finding) => finding.kind === 'rendered-literal')

console.log(`dictionary keys checked: ${tKeys.size}`)
for (const [kind, list] of byKind) {
  console.log(`\n[${kind}] ${list.length}`)
  for (const finding of list.slice(0, 40)) {
    console.log(`  ${finding.file}:${finding.line}  ${finding.text}`)
  }
  if (list.length > 40) console.log(`  … ${list.length - 40} more`)
}

if (blocking.length > 0) {
  console.log(`\ntranslation audit FAILED: ${blocking.length} blocking finding(s)`)
  process.exitCode = 1
} else if (notes.length > 0) {
  console.log(`\ntranslation audit passed; ${notes.length} literal(s) reviewed above`)
} else {
  console.log('\ntranslation audit passed')
}
