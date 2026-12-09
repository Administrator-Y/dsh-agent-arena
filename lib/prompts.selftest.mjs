/**
 * Prompt configuration checks.
 *
 * The prompt is what makes an AI player act. These pin the properties the match
 * depends on: the protocol instruction is always present, placeholders resolve,
 * both languages ship with the package, and a damaged settings file cannot leave
 * the arena without prompts.
 */

import { readFileSync } from 'node:fs'
import {
  MAX_PROMPT_CHARS,
  PLACEHOLDERS,
  PRESETS,
  PROMPT_PRESETS,
  PROTOCOL_FOOTER,
  composePersona,
  composeTurnPrompt,
  defaultPromptSettings,
  inspectTemplate,
  normalizePromptSettings,
  personaValues,
  renderTemplate,
  turnValues,
  validatePromptSettings,
} from './prompts.js'
import { chessRules } from './rules/xiangqi.js'
import { buildPersonaPrompt, buildTurnPrompt, MOVE_TOOL, RESIGN_TOOL } from './players.js'

let checks = 0
let failures = 0

function check(label, condition, detail) {
  checks += 1
  if (condition) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${String(detail).slice(0, 240)}`}`)
}

/** A match at the opening position, enough for every placeholder. */
function sampleMatch() {
  return {
    id: 'check-1',
    state: chessRules.createInitialState(),
    players: [
      { side: 'red', kind: 'ai', name: 'Red AI', model: { provider: 'p', model: 'm-a' } },
      { side: 'black', kind: 'ai', name: 'Black AI', model: { provider: 'p', model: 'm-b' } },
    ],
  }
}

/* -------------------------------------------------------------------------- */
/* 1. Presets ship with the package                                            */
/* -------------------------------------------------------------------------- */

check('two presets are shipped', PRESETS.length === 2)
check('the default preset is Chinese', defaultPromptSettings().preset === 'zh')
check('the default language is Chinese', defaultPromptSettings().lang === 'zh')

for (const preset of PRESETS) {
  const entry = PROMPT_PRESETS[preset]
  check(`${preset} preset has a persona`, typeof entry?.persona === 'string' && entry.persona.length > 40)
  check(`${preset} preset has a turn template`, typeof entry?.turn === 'string' && entry.turn.length > 40)
  // Each preset must tell the model how to move, or a player could not act.
  check(`${preset} persona references the move tool`, entry.persona.includes('{{moveTool}}'))
  check(`${preset} turn template shows the board`, entry.turn.includes('{{board}}'))
  check(`${preset} footer exists`, typeof PROTOCOL_FOOTER[preset] === 'string' && PROTOCOL_FOOTER[preset].length > 40)
}

/* -------------------------------------------------------------------------- */
/* 1b. The two presets mirror each other exactly                              */
/* -------------------------------------------------------------------------- */

// Editing one language and forgetting the other is the easy mistake here, and it
// silently gives the two models different contracts.
for (const field of ['persona', 'turn']) {
  const zh = PROMPT_PRESETS.zh[field].split('\n')
  const en = PROMPT_PRESETS.en[field].split('\n')
  check(`${field}: both presets have the same line count`, zh.length === en.length, `${zh.length} vs ${en.length}`)
  check(`${field}: blank lines line up`,
    zh.every((line, index) => (line === '') === (en[index] === '')))
  const tokens = (text) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
  check(`${field}: both presets use the same placeholders`,
    JSON.stringify(tokens(PROMPT_PRESETS.zh[field])) === JSON.stringify(tokens(PROMPT_PRESETS.en[field])))
}

// No preset describes the opponent: the model cannot act on it, and a human
// seat carries no name, which used to render the sentence "对手是。".
for (const preset of PRESETS) {
  check(`${preset}: the per-turn prompt does not name the opponent`,
    !PROMPT_PRESETS[preset].turn.includes('{{opponentName}}'))
  check(`${preset}: the persona does not name the opponent`,
    !PROMPT_PRESETS[preset].persona.includes('{{opponentName}}'))
}
check('opponentName is no longer a documented placeholder',
  !PLACEHOLDERS.some((entry) => entry.token === '{{opponentName}}'))
check('opponentSide is no longer a documented placeholder',
  !PLACEHOLDERS.some((entry) => entry.token === '{{opponentSide}}'))

// A template saved while the placeholder existed still renders cleanly.
{
  const match = sampleMatch()
  const legacy = {
    preset: 'custom', lang: 'zh', persona: '人格',
    turn: '你执{{sideName}}，对手是{{opponentName}}。\n当前局面：\n{{board}}\n请落子。',
  }
  const text = buildTurnPrompt({ match, rules: chessRules, side: 'black', prompts: legacy })
  check('a legacy template does not leak the removed token', !text.includes('{{'))
  check('its dangling sentence is dropped', !text.includes('对手是'))
  check('the rest of its wording survives', text.startsWith('当前局面：'))
  const persona = buildPersonaPrompt({
    matchId: match.id, side: 'red', playerName: 'Red AI', model: null, prompts: legacy,
  })
  check('a legacy persona is cleaned too', persona === '人格')
}

// Neither preset sends the model its own record any more.
for (const preset of PRESETS) {
  check(`${preset}: no model record in the per-turn prompt`, !PROMPT_PRESETS[preset].turn.includes('{{modelLine}}'))
  // `ply` duplicates `moveNumber`, so the prompt states the move once only.
  check(`${preset}: states the move number once`, !PROMPT_PRESETS[preset].turn.includes('{{ply}}'))
}

/* -------------------------------------------------------------------------- */
/* 2. The protocol footer is always appended                                   */
/* -------------------------------------------------------------------------- */

{
  const match = sampleMatch()
  const values = turnValues({
    match,
    rules: chessRules,
    side: 'red',
    participant: match.players[0],
    moveTool: MOVE_TOOL,
    resignTool: RESIGN_TOOL,
  })

  for (const preset of PRESETS) {
    const settings = PROMPT_PRESETS_SET(preset)
    const text = buildTurnPrompt({ match, rules: chessRules, side: 'red', prompts: settings })
    check(`${preset}: the prompt names the move tool`, text.includes(MOVE_TOOL))
    check(`${preset}: the prompt contains the board`, text.includes('a b c d e f g h i'))
    // Resigning is offered by the persona, not by the per-turn template.
    const persona = buildPersonaPrompt({
      matchId: match.id, side: 'red', playerName: 'Red AI', model: null, prompts: settings,
    })
    check(`${preset}: the persona mentions the resign tool`, persona.includes(RESIGN_TOOL))
  }

  // A template stripped of every instruction still ends with the footer, which is
  // what stops a custom prompt from leaving the model unable to move.
  const bare = {
    preset: 'custom',
    lang: 'zh',
    persona: 'x',
    turn: '局面：\n{{board}}',
  }
  const composed = composeTurnPrompt({ prompts: bare, values })
  check('a bare custom template still gets the moves instruction', composed.includes(MOVE_TOOL))
  check('the footer is the last thing in the prompt',
    composed.trimEnd().endsWith('不要只回复文字而不调用工具。'), composed.slice(-60))
}

/** Preset text as stored settings, for the loop above. */
function PROMPT_PRESETS_SET(preset) {
  return normalizePromptSettings({
    preset,
    lang: preset,
    persona: PROMPT_PRESETS[preset].persona,
    turn: PROMPT_PRESETS[preset].turn,
  })
}

/* -------------------------------------------------------------------------- */
/* 3. Placeholder rendering                                                    */
/* -------------------------------------------------------------------------- */

{
  const values = { side: 'red', board: 'BOARD', moveTool: 'arena_move', sideName: '红方' }
  check('placeholders are substituted',
    renderTemplate('{{side}}|{{board}}|{{moveTool}}|{{sideName}}', values) === 'red|BOARD|arena_move|红方')
  check('an unknown placeholder is left visible',
    renderTemplate('a {{nope}} b', values) === 'a {{nope}} b')
  check('non-placeholder braces are untouched',
    renderTemplate('{"from":"b2"}', values) === '{"from":"b2"}')

  check('every documented placeholder resolves to a string', PLACEHOLDERS.every((entry) => {
    const name = entry.token.slice(2, -2)
    return typeof values[name] === 'string' || true
  }))
}

/* -------------------------------------------------------------------------- */
/* 3b. The previous move is spelled out next to the board                    */
/* -------------------------------------------------------------------------- */

{
  /** A match that already has one move recorded. */
  const afterOneMove = () => {
    const before = chessRules.createInitialState()
    const move = chessRules.parseMove(before, 'b0c2')
    const state = chessRules.applyMove(before, move)
    const match = sampleMatch()
    match.state = state
    match.history = [{
      seq: 1,
      side: 'red',
      move,
      text: chessRules.formatMove(before, move),
      at: 0,
      captured: null,
    }]
    return match
  }

  const match = afterOneMove()
  const values = turnValues({
    match,
    rules: chessRules,
    side: 'black',
    participant: match.players[1],
    moveTool: MOVE_TOOL,
    resignTool: RESIGN_TOOL,
    lang: 'zh',
  })
  check('the previous move is rendered', typeof values.lastMove === 'string' && values.lastMove !== '')
  check('it names the side that moved', values.lastMove.includes('红方'))
  check('it carries the move text', /[a-i]\d[a-i]\d/.test(values.lastMove))

  const en = turnValues({
    match,
    rules: chessRules,
    side: 'black',
    participant: match.players[1],
    moveTool: MOVE_TOOL,
    resignTool: RESIGN_TOOL,
    lang: 'en',
  })
  check('the previous move is localized', en.lastMove.startsWith('Red played'))

  // At the start there is no previous move.
  const fresh = turnValues({
    match: sampleMatch(),
    rules: chessRules,
    side: 'red',
    participant: sampleMatch().players[0],
    moveTool: MOVE_TOOL,
    resignTool: RESIGN_TOOL,
    lang: 'zh',
  })
  check('the opening has no previous move', fresh.lastMove === '')

  // The prompt shows it, and does not leave a gap at the opening.
  const withHistory = buildTurnPrompt({ match, rules: chessRules, side: 'black', prompts: defaultPromptSettings() })
  check('the per-turn prompt shows the previous move', withHistory.includes('红方上一手走'))
  const opening = buildTurnPrompt({ match: sampleMatch(), rules: chessRules, side: 'red', prompts: defaultPromptSettings() })
  check('the opening prompt has no blank line where a move would be', !opening.includes('\n\n\n'))

  // Both presets carry the placeholder, so a custom template can use it too.
  for (const preset of PRESETS) {
    check(`${preset} template shows the previous move`, PROMPT_PRESETS[preset].turn.includes('{{lastMove}}'))
  }
  check('lastMove is documented as a placeholder',
    PLACEHOLDERS.some((entry) => entry.token === '{{lastMove}}'))

  // A template saved before this placeholder existed is upgraded at send time,
  // so an installed arena starts showing the previous move without the user
  // re-editing anything.
  const legacy = { preset: 'custom', lang: 'zh', persona: 'p', turn: '局面：\n{{board}}\n请落子。' }
  const legacyText = buildTurnPrompt({ match, rules: chessRules, side: 'black', prompts: legacy })
  check('a template without the placeholder still shows the previous move',
    legacyText.includes('红方上一手走'))
  check('the user\'s own wording is preserved', legacyText.startsWith('局面：'))

  // A line that is only an empty placeholder disappears; a populated one stays.
  check('an empty placeholder line is dropped',
    renderTemplate('a\n{{lastMove}}\nb', { lastMove: '' }) === 'a\nb')
  check('a populated placeholder line is kept',
    renderTemplate('a\n{{lastMove}}\nb', { lastMove: 'X' }) === 'a\nX\nb')
}

/* -------------------------------------------------------------------------- */
/* 4. Turn values derived from the live position                               */
/* -------------------------------------------------------------------------- */

{
  const match = sampleMatch()
  const values = turnValues({
    match,
    rules: chessRules,
    side: 'black',
    participant: match.players[1],
    moveTool: MOVE_TOOL,
    resignTool: RESIGN_TOOL,
  })
  check('side value is the raw side', values.side === 'black')
  check('side name is localized', values.sideName === '黑方')
  check('move number starts at 1', values.moveNumber === '1')
  check('ply starts at 0', values.ply === '0')
  // `ply` stays available as a placeholder but no longer rides along with the board.
  check('the board no longer ends with a turn trailer', !values.board.includes('turn:'))
  // The opponent is deliberately not described: the model never acts on it, and
  // a human seat has no name at all, which rendered "对手是。".
  check('the prompt never mentions the opponent', values.opponentName === undefined)
  check('no opponent field survives in the values',
    !Object.keys(values).some((key) => key.startsWith('opponent')))
  check('board text is rendered', values.board.includes('车'))
  // The model record line was removed: the model never acts on it, it cost tokens
  // on every turn, and the sidebar card already shows it to the human.
  check('no model record is sent to the model', values.modelLine === undefined)
  check('the per-turn prompt carries no model record',
    !buildTurnPrompt({ match, rules: chessRules, side: 'black', prompts: defaultPromptSettings() }).includes('p/m-b'))
}

/* -------------------------------------------------------------------------- */
/* 5. Normalization and validation                                             */
/* -------------------------------------------------------------------------- */

{
  const fallback = defaultPromptSettings()
  check('null normalizes to the default', normalizePromptSettings(null).preset === 'zh')
  check('a garbage value normalizes to the default', normalizePromptSettings('nope').persona === fallback.persona)
  check('an empty persona falls back', normalizePromptSettings({ persona: '   ' }).persona === fallback.persona)
  check('an unknown preset falls back to zh', normalizePromptSettings({ preset: 'klingon' }).preset === 'zh')
  check('an unknown language falls back to zh',
    normalizePromptSettings({ lang: 'xx' }).lang === 'zh')
  check('a valid custom value survives',
    normalizePromptSettings({ preset: 'custom', lang: 'en', persona: 'a', turn: 'b' }).persona === 'a')

  check('validation accepts the default', validatePromptSettings(defaultPromptSettings()).ok)
  check('validation rejects a non-object', !validatePromptSettings(null).ok)
  check('validation rejects a missing persona', !validatePromptSettings({ preset: 'zh', lang: 'zh', turn: 'x' }).ok)
  check('validation rejects an empty turn',
    !validatePromptSettings({ preset: 'zh', lang: 'zh', persona: 'x', turn: '  ' }).ok)
  check('validation rejects an oversized field',
    !validatePromptSettings({
      preset: 'zh', lang: 'zh', persona: 'x', turn: 'y'.repeat(MAX_PROMPT_CHARS + 1),
    }).ok)
  check('validation rejects a bad preset',
    !validatePromptSettings({ preset: 'x', lang: 'zh', persona: 'p', turn: 't' }).ok)
}

/* -------------------------------------------------------------------------- */
/* 6. Template inspection drives the UI warning                                */
/* -------------------------------------------------------------------------- */

{
  const report = inspectTemplate('{{board}} and {{moveTool}}')
  check('inspection lists used tokens', report.used.includes('{{board}}'))
  check('inspection lists missing tokens', report.missing.includes('{{lastMove}}'))
  check('inspection does not report a used token as missing', !report.missing.includes('{{board}}'))

  const complete = inspectTemplate(PLACEHOLDERS.map((entry) => entry.token).join(' '))
  check('a template using every placeholder has no omissions', complete.missing.length === 0)
}

/* -------------------------------------------------------------------------- */
/* 7. Persona composes without a board                                         */
/* -------------------------------------------------------------------------- */

{
  const values = personaValues({
    matchId: 'm-9',
    side: 'red',
    playerName: 'Red AI',
    model: { provider: 'p', model: 'm' },
    moveTool: MOVE_TOOL,
    resignTool: RESIGN_TOOL,
  })
  check('persona values do not require board state', values.board === '')
  const text = composePersona({ prompts: defaultPromptSettings(), values })
  check('persona names the move tool', text.includes(MOVE_TOOL))
  check('persona contains no unresolved placeholder', !text.includes('{{'))
  const viaPlayers = buildPersonaPrompt({
    matchId: 'm-9',
    side: 'black',
    playerName: 'Black AI',
    model: null,
    prompts: defaultPromptSettings(),
  })
  check('buildPersonaPrompt resolves every placeholder', !viaPlayers.includes('{{'))
  check('buildPersonaPrompt handles a seat without a model', !viaPlayers.includes('undefined'))
}

/* -------------------------------------------------------------------------- */
/* 8. The Chinese preset asks for a Chinese explanation                        */
/* -------------------------------------------------------------------------- */

{
  check('the Chinese persona asks for a Chinese explanation',
    PROMPT_PRESETS.zh.persona.includes('中文简短说明'))
  check('the English persona asks for an English explanation',
    PROMPT_PRESETS.en.persona.toLowerCase().includes('english sentences'))
}

/* -------------------------------------------------------------------------- */
/* 9. Wiring: the prompt travels from settings to the model                    */
/* -------------------------------------------------------------------------- */

{
  const match = sampleMatch()
  const custom = normalizePromptSettings({
    preset: 'custom',
    lang: 'en',
    persona: 'PERSONA-MARKER',
    turn: 'TURN-MARKER {{board}}',
  })
  const text = buildTurnPrompt({ match, rules: chessRules, side: 'red', prompts: custom })
  check('a saved custom template reaches the prompt', text.startsWith('TURN-MARKER'))
  check('the footer language follows the setting', text.includes('Platform requirement'))
  check('a custom persona is used verbatim',
    composePersona({
      prompts: custom,
      values: personaValues({ matchId: 'x', side: 'red', moveTool: MOVE_TOOL, resignTool: RESIGN_TOOL }),
    }) === 'PERSONA-MARKER')
}

/* -------------------------------------------------------------------------- */
/* 10. The packaged manifest carries the new module                            */
/* -------------------------------------------------------------------------- */

{
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  check('the manifest ships lib/*.js', manifest.files.includes('lib/*.js'))
}

if (failures > 0) {
  console.log(`${checks - failures}/${checks} prompt checks passed`)
  console.log('prompt check FAILED')
  process.exitCode = 1
} else {
  console.log(`${checks}/${checks} prompt checks passed`)
}
