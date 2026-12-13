/**
 * Arena-wide agent preset selection.
 *
 * A player Session's composition is fixed the moment its first turn starts, so
 * the preset must travel with the create request. These pin the three things the
 * feature depends on: the choice is persisted separately from the prompt
 * settings, an unknown or broken preset is refused at save time rather than
 * killing a match at creation, and the default stays "follow the deployment".
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PromptSettingsStore, normalizeAgentPreset } from './settings.js'

let checks = 0
let failures = 0

function check(label, ok, detail) {
  checks += 1
  if (ok) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail).slice(0, 200)}`}`)
}

/* -------------------------------------------------------------------------- */
/* 1. Normalization                                                           */
/* -------------------------------------------------------------------------- */

check('an absent choice normalizes to null', normalizeAgentPreset(undefined) === null)
check('an empty string normalizes to null', normalizeAgentPreset('   ') === null)
check('a non-string normalizes to null', normalizeAgentPreset(42) === null)
check('a real preset id survives', normalizeAgentPreset('minimal') === 'minimal')
check('surrounding whitespace is trimmed', normalizeAgentPreset(' minimal ') === 'minimal')

/* -------------------------------------------------------------------------- */
/* 2. Persistence, independent of the prompt settings                         */
/* -------------------------------------------------------------------------- */

const dir = await mkdtemp(join(tmpdir(), 'arena-preset-'))
const path = join(dir, 'settings.json')

try {
  {
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    check('a fresh store follows the deployment default', store.getAgentPreset() === null)
    check('it still has the default prompts', store.get().preset === 'zh')
  }

  {
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    await store.saveAgentPreset('minimal')
    check('the choice is stored in memory', store.getAgentPreset() === 'minimal')
  }

  {
    // Reopening must restore it, and keep the prompt configuration intact: the
    // two settings share a document but neither may clobber the other.
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    check('the choice survives a reload', store.getAgentPreset() === 'minimal')
    check('the prompts survive too', store.get().preset === 'zh' && store.get().turn.length > 0)

    // Saving a prompt must not drop the preset.
    const prompts = store.get()
    await store.save({ ...prompts, preset: 'custom', persona: 'p', turn: 't' })
  }

  {
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    check('saving prompts kept the preset', store.getAgentPreset() === 'minimal')
    check('the new prompts are there', store.get().persona === 'p')

    await store.saveAgentPreset(null)
  }

  {
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    check('clearing the choice returns to the deployment default', store.getAgentPreset() === null)
    check('clearing kept the prompts', store.get().persona === 'p')
  }

  /* ------------------------------------------------------------------------ */
  /* 3. A damaged document cannot pin an unloadable preset                    */
  /* ------------------------------------------------------------------------ */

  await writeFile(path, JSON.stringify({ version: 1, prompts: {}, agentPreset: 42 }), 'utf8')
  {
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    check('a malformed preset falls back to the deployment default', store.getAgentPreset() === null)
  }

  await writeFile(path, JSON.stringify({ version: 1, agentPreset: 'standard' }), 'utf8')
  {
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    check('a missing prompts block still yields usable prompts', store.get().preset === 'zh')
    check('its preset is read normally', store.getAgentPreset() === 'standard')
  }

  await writeFile(path, 'not json at all', 'utf8')
  {
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    check('unparseable JSON falls back entirely', store.getAgentPreset() === null && store.get().preset === 'zh')
  }

  /* ------------------------------------------------------------------------ */
  /* 4. The document on disk carries both fields                              */
  /* ------------------------------------------------------------------------ */

  {
    const store = new PromptSettingsStore({ path, warn: () => {} })
    await store.load()
    await store.saveAgentPreset('minimal')
    const written = JSON.parse(await readFile(path, 'utf8'))
    check('the document has a version', written.version === 1, written.version)
    check('the document records the preset', written.agentPreset === 'minimal', written.agentPreset)
    check('the document records the prompts', typeof written.prompts === 'object' && written.prompts !== null)
  }
} finally {
  await rm(dir, { recursive: true, force: true })
}

/* -------------------------------------------------------------------------- */
/* 5. Wiring: the create request carries the preset                           */
/* -------------------------------------------------------------------------- */

{
  const host = await readFile(new URL('../index.js', import.meta.url), 'utf8')
  // The preset is only honoured at creation time, so it must be on the request.
  check('createPlayerSession forwards agentPreset',
    /workspaceId === undefined \? \{ cwd: resolveDshHome\(process\.env\) \} : \{ workspaceId \}[\s\S]{0,200}agentPreset/.test(host))
  check('the route exists', /agentPreset: `\$\{API_PREFIX\}\/agent-preset`/.test(host))
  // A preset that failed to activate is refused instead of failing the match.
  check('an unknown preset is refused',
    /unknown agent preset/.test(host))
  check('a broken preset is refused',
    /cannot compose a session/.test(host))
  check('the roster comes from the deployment',
    /ctx\.agentPresets\.list\(\)/.test(host))
}

/* -------------------------------------------------------------------------- */
/* 5b. Every Host service the code touches must be declared in `inject`      */
/* -------------------------------------------------------------------------- */

// Cordis only publishes a service the plugin declared. Reading an undeclared one
// throws, and the roster handler's catch turned that into "no presets exist" —
// the feature looked empty rather than broken.
{
  const host = await readFile(new URL('../index.js', import.meta.url), 'utf8')
  const injectBlock = /export const inject = \[([\s\S]*?)\n\]/.exec(host)
  check('the plugin declares its services', injectBlock !== null)
  // Drop comment lines first: a comment may contain a quoted word that is not a
  // service name.
  const declared = injectBlock === null
    ? []
    : injectBlock[1]
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .flatMap((line) => [...line.matchAll(/'([^']+)'/g)].map((match) => match[1]))
  // Services the plugin actually reads off `ctx`.
  for (const service of ['agentPresets', 'sessionController', 'agents', 'tools', 'systemPrompt', 'workspaceRegistry']) {
    check(`${service} is declared in inject`, declared.includes(service), declared)
  }
  check('agentPresets is read only after being declared', !/ctx\.agentPresets/.test(host) || declared.includes('agentPresets'))
}

/* -------------------------------------------------------------------------- */
/* 6. The client sends and displays it                                       */
/* -------------------------------------------------------------------------- */

{
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  check('the client routes through ROUTES', /api\(ROUTES\.agentPreset,/.test(client))
  check('the picker renders', /function ArenaPresetPicker/.test(client))
  check('the picker is mounted on the plugin page', /h\(ArenaPresetPicker, \{ t \}\)/.test(client))
  // Choosing "follow default" must be possible from the UI, not only by hand.
  check('the follow-default choice is offered', /t\('presetFollow'\)/.test(client))
  check('a broken preset is shown disabled', /choice\.disabled/.test(client))
}

/* -------------------------------------------------------------------------- */
/* 7. Shipped presets get a localized label                                   */
/* -------------------------------------------------------------------------- */

// The preset declarations carry ids only, so the roster's own name is the raw id
// ("standard"). Every shipped preset must have a translated label, and an unknown
// id must still fall back to what the host published.
{
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const mapBlock = /const PRESET_LABELS = \{([\s\S]*?)\n    \}/.exec(client)
  check('a label map exists', mapBlock !== null)
  const mapped = mapBlock === null
    ? []
    : [...mapBlock[1].matchAll(/(\w+):\s*'([^']+)'/g)].map((match) => [match[1], match[2]])
  const ids = mapped.map(([id]) => id)
  for (const id of ['standard', 'chat', 'minimal', 'ptc', 'cordis']) {
    check(`${id} has a label key`, ids.includes(id), ids)
  }
  // Every key it points at must exist in both dictionaries, or the label renders
  // as a raw token.
  const dictStart = client.indexOf('const DICT = {')
  const dictEnd = client.indexOf('\n    }\n', dictStart)
  const dict = (0, eval)(`(${client.slice(dictStart + 'const DICT = '.length, dictEnd + 6)})`)
  for (const [, key] of mapped) {
    check(`${key} exists in zh`, typeof dict.zh[key] === 'string', key)
    check(`${key} exists in en`, typeof dict.en[key] === 'string', key)
  }
  // The label rule, in order: the roster's own name when it says more than the id,
  // then this plugin's Chinese for a built-in, then a readable form of the id. A
  // preset added later therefore needs no change here.
  check('the chooser resolves labels through one helper', /function presetLabel\(preset, t\)/.test(client))
  check('the roster name is preferred',
    /if \(name !== '' && name !== preset\?\.id\) return name/.test(client))
  check('a built-in still gets its Chinese label',
    /const key = PRESET_LABELS\[preset\?\.id\]/.test(client))
  // Chinese labels must actually be Chinese.
  check('the Chinese labels are Chinese', dict.zh.presetNameStandard === '标准模式'
    && dict.zh.presetNameMinimal === '极简模式' && dict.zh.presetNamePtc === 'PTC 模式'
    && dict.zh.presetNameCordis === '创造模式' && dict.zh.presetNameChat === '聊天模式')
}

if (failures > 0) {
  console.log(`${checks - failures}/${checks} preset checks passed`)
  console.log('agent preset check FAILED')
  process.exitCode = 1
} else {
  console.log(`${checks}/${checks} preset checks passed`)
}
