/**
 * Run every arena suite in one process.
 *
 *   node lib/run-tests.mjs
 *
 * On Windows Desktop, Node from PATH cannot read the ASAR archive the Harness
 * ships in, but this file touches only the plugin's own sources, so a plain
 * Node 20+ works. The suites themselves need no Harness.
 */

const suites = [
  ['rules', './rules/selftest.mjs'],
  ['coordinator', './match.selftest.mjs'],
  ['engine', './engine.selftest.mjs'],
  ['host plugin', './host.selftest.mjs'],
  ['rules contract', './contract.selftest.mjs'],
  ['movement', './move.selftest.mjs'],
  ['rules cross-check', './rules-crosscheck.selftest.mjs'],
  ['prompts', './prompts.selftest.mjs'],
  ['agent preset', './preset.selftest.mjs'],
]

let failed = false
for (const [label, file] of suites) {
  console.log(`\n── ${label} ─────────────────────────────────────────`)
  try {
    await import(new URL(file, import.meta.url))
  } catch (error) {
    failed = true
    console.error(`${label} FAILED: ${error?.stack ?? error}`)
  }
}

// The tool schemas must satisfy the installed validator: `tools.register()`
// rejects an unsupported schema at registration time, which is silent from the
// match's point of view. Skipped when the DSH installation is not readable.
console.log('\n── tool schemas ────────────────────────────────────')
try {
  await import(new URL('./validate-schemas.mjs', import.meta.url))
} catch (error) {
  failed = true
  console.error(`tool schemas FAILED: ${error?.stack ?? error}`)
}

// The client bundle must render a stub board without throwing. A field added to
// the snapshot is read by this bundle, and older persisted matches may not carry
// it — a throw there blanks the whole floating window.
console.log('\n── client render ───────────────────────────────────')
try {
  await import(new URL('./render-check.mjs', import.meta.url))
} catch (error) {
  failed = true
  console.error(`client render FAILED: ${error?.stack ?? error}`)
}

// The board must keep an explicit width: a percentage inside a shrink-to-fit
// flex parent collapses it to its minimum.
console.log('\n── board layout ────────────────────────────────────')
try {
  await import(new URL('./layout-check.mjs', import.meta.url))
} catch (error) {
  failed = true
  console.error(`board layout FAILED: ${error?.stack ?? error}`)
}

// Every user-visible string must be translatable: a raw English sentence in a
// Chinese window was the most repeated defect in this plugin.
console.log('\n── translations ───────────────────────────────────')
try {
  await import(new URL('./i18n-check.mjs', import.meta.url))
} catch (error) {
  failed = true
  console.error(`translations FAILED: ${error?.stack ?? error}`)
}

// The new-match form reads asynchronously loaded lists. Capturing one of them in
// a useState initializer freezes the empty first render and sends a stale
// choice — the workspace selector shipped with exactly that bug.
console.log('\n── form selection ─────────────────────────────────')
try {
  await import(new URL('./form-check.mjs', import.meta.url))
} catch (error) {
  failed = true
  console.error(`form selection FAILED: ${error?.stack ?? error}`)
}

console.log('')
if (failed) {
  console.error('some suites failed')
  process.exitCode = 1
} else {
  console.log('all suites passed')
}
