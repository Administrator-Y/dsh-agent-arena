/**
 * Validate the arena's tool schemas against the installed DSH validator.
 *
 * This is the check that matters: `tools.register()` calls
 * `assertSupportedJsonSchema` on both the parameter schema and the output
 * schema, and a violation throws at registration time — which is exactly how
 * the first release failed to arm a player's tools.
 *
 * Runs only where the DSH installation is readable (inside the app); it is not
 * part of the offline suite.
 *
 *   ELECTRON_RUN_AS_NODE=1 <dsh-node> lib/validate-schemas.mjs
 */

import { join } from 'node:path'
import { createMoveTool, createResignTool } from './players.js'

const base = join(process.env.DSH_INSTALL_DIR ?? '', '..')

/**
 * Load the installed validator.
 *
 * `dsh-tools` bundles its modules, so the schema helpers are reached through
 * the package root rather than a `lib/json-schema.js` path that does not exist
 * in the shipped build.
 */
async function loadValidator() {
  const candidates = [
    join(base, 'dsh-tools', 'lib', 'index.js'),
    join(base, 'dsh-tools', 'lib', 'shared-DGx6D7zk.js'),
  ]
  for (const candidate of candidates) {
    try {
      const module = await import(`file:///${candidate.replace(/\\/g, '/')}`)
      if (typeof module.assertSupportedJsonSchema === 'function') {
        return module.assertSupportedJsonSchema
      }
    } catch {
      // Try the next candidate.
    }
  }
  return undefined
}

const assertSupportedJsonSchema = await loadValidator()
if (assertSupportedJsonSchema === undefined) {
  console.log('SKIP: the installed dsh-tools build does not expose assertSupportedJsonSchema')
  process.exit(0)
}

const rules = { id: 'xiangqi', title: { en: 'Chinese chess', zh: '中国象棋' } }
const tools = [
  ['arena_move', createMoveTool({
    side: 'red',
    rules,
    currentMatch: () => undefined,
    submitMove: async () => ({}),
  })],
  ['arena_resign', createResignTool({
    side: 'red',
    rules,
    currentMatch: () => undefined,
    submitResign: async () => {},
  })],
]

let failed = false
for (const [name, definition] of tools) {
  for (const [label, schema] of [['parameters', definition.parameters], ['output.schema', definition.output.schema]]) {
    try {
      assertSupportedJsonSchema(schema)
      console.log(`${name} ${label}: VALID`)
    } catch (error) {
      failed = true
      console.log(`${name} ${label}: INVALID — ${error.message}`)
    }
  }
  // A tool whose output.render is missing is rejected by tools.register too.
  if (typeof definition.output?.render !== 'function') {
    failed = true
    console.log(`${name}: missing output.render`)
  }
  if (typeof definition.execute !== 'function') {
    failed = true
    console.log(`${name}: missing execute`)
  }
}

if (failed) {
  console.log('tool schemas FAILED validation')
  process.exitCode = 1
} else {
  console.log('all tool schemas valid')
}
