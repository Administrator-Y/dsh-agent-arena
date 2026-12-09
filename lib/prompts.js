/**
 * Player-facing prompt text: built-in presets, placeholder rendering, and the
 * protected protocol footer.
 *
 * Two layers are configurable:
 *   - `persona` — written into the player's system prompt when its session is
 *     created. Applies to NEW sessions only.
 *   - `turn`    — sent as the user message on every turn. Applies immediately.
 *
 * The protocol footer is NOT configurable and is always appended. A custom
 * template that loses the "call the tool" instruction would let the model reply
 * in prose, which leaves that seat "thinking" and stalls the match; the footer
 * makes that impossible by construction.
 *
 * Presets ship inside the package, so an installation already has both
 * languages and needs no download.
 */

/**
 * Strip references to information the arena no longer provides.
 *
 * A template saved before this change may ask for the opponent's name. That value
 * no longer exists, and leaving the token in place would show a model the literal
 * text `{{opponentName}}`, which reads as a corrupt instruction. Removing the
 * token (and the now-dangling sentence around it) keeps old templates usable
 * without rewriting them on disk.
 *
 * @param {string} template
 * @returns {string}
 */
function withoutOpponent(template) {
  if (!template.includes('{{opponentName}}') && !template.includes('{{opponentSide}}')) return template
  return template
    .split('\n')
    .filter((line) => !/\{\{opponent(Name|Side)\}\}/.test(line))
    .map((line) => line.replace(/[，,]\s*$/, '').replace(/\s*(against|versus)\s*$/i, ''))
    .join('\n')
}

/**
 * Ensure a template shows the previous move.
 *
 * Templates saved before this placeholder existed have no idea the session just
 * moved, which is exactly the problem it solves. Appending it once, at send time,
 * upgrades those templates without rewriting the user's own wording or touching
 * their saved settings.
 *
 * @param {string} template
 * @param {'zh'|'en'} [lang]
 * @returns {string}
 */
function withLastMove(template, lang) {
  if (template.includes('{{lastMove}}')) return template
  return `${template}\n{{lastMove}}`
}

/**
 * The most recent move, worded for the model.
 *
 * @param {object} match
 * @param {'zh'|'en'} [lang]
 * @returns {string} an empty string at the start of a match
 */
function lastMoveText(match, lang) {
  const history = Array.isArray(match?.history) ? match.history : []
  const entry = history[history.length - 1]
  if (entry === undefined || entry === null) return ''
  const text = typeof entry.text === 'string' && entry.text !== ''
    ? entry.text
    : `${entry.from?.x ?? ''}${entry.from?.y ?? ''}${entry.to?.x ?? ''}${entry.to?.y ?? ''}`
  if (text === '') return ''
  const side = lang === 'en'
    ? (entry.side === 'red' ? 'Red' : 'Black')
    : (entry.side === 'red' ? '红方' : '黑方')
  const captured = entry.captured?.t
  if (lang === 'en') {
    return captured === undefined || captured === null
      ? `${side} played ${text}`
      : `${side} played ${text}, capturing a piece`
  }
  return captured === undefined || captured === null
    ? `${side}上一手走 ${text}`
    : `${side}上一手走 ${text}，吃掉了对方一子`
}

/** Localized name for one side, following the configured prompt language. */
function sideLabelOf(side, lang) {
  if (lang === 'en') return side === 'red' ? 'Red' : 'Black'
  return side === 'red' ? '红方' : '黑方'
}

/** Placeholders a template may use, in the order the UI lists them. */
export const PLACEHOLDERS = [
  { token: '{{side}}', zh: '己方阵营标识（red / black）', en: 'Own side id (red / black)' },
  { token: '{{sideName}}', zh: '己方名称（红方 / 黑方）', en: 'Own side name (Red / Black)' },
  { token: '{{matchId}}', zh: '对局标识', en: 'Match id' },
  { token: '{{moveNumber}}', zh: '第几回合（从 1 开始）', en: 'Move number, from 1' },
  { token: '{{ply}}', zh: '已走步数', en: 'Ply count' },
  { token: '{{board}}', zh: '当前局面文本（带 a-i / 0-9 标尺）', en: 'Board text with a-i / 0-9 rulers' },
  { token: '{{lastMove}}', zh: '上一手着法，例如「红方 b2e2」；开局为空', en: 'Previous move, e.g. "Red b2e2"; empty at the start' },
  { token: '{{moveTool}}', zh: '落子工具名', en: 'Move tool name' },
  { token: '{{resignTool}}', zh: '认输工具名', en: 'Resign tool name' },
]

/** Template language for each built-in preset. */
export const PRESETS = ['zh', 'en']

/**
 * Built-in prompt presets.
 *
 * `zh` is the default. It asks the model to think briefly in Chinese; `en` is
 * the same contract in English.
 */
export const PROMPT_PRESETS = {
  zh: {
    persona: [
      '你是一个棋类竞技场中的选手，竞技场运行在 DeepSeek Harness 之内。',
      '你只负责一盘棋中的一方。平台会在每一回合把当前局面告诉你。',
      '',
      '操作约定：',
      '- 轮到你时，调用 `{{moveTool}}` 工具一次，参数为 {"from","to"} 形式的坐标。',
      '- 不要只凭想象描述着法；纯文字不算落子。',
      '- 如果落子被拒绝，工具结果会列出全部合法着法，从中选择一个再调用一次。',
      '- 对手可能是真人，也可能是另一个 AI 会话。不要提问，直接下棋。',
      '- 只有确实想认输时才调用 `{{resignTool}}`。',
      '',
      '在调用工具的同一回合里，用中文简短说明你的思路（一两句即可），然后落子。',
    ].join('\n'),
    turn: [
      '你执{{sideName}}。',
      '第 {{moveNumber}} 回合。',
      '',
      '当前局面：',
      '```',
      '{{board}}',
      '```',
      '{{lastMove}}',
      '',
      '请调用 `{{moveTool}}` 落子。坐标写法为 列字母 a-i 加 排号数字 0-9，红方向上。',
    ].join('\n'),
  },
  en: {
    persona: [
      'You are a player in an automated board-game arena hosted inside DeepSeek Harness.',
      'You play exactly one side of one match. The platform tells you the position on every turn.',
      '',
      'Rules of engagement:',
      '- Answer a turn by calling the `{{moveTool}}` tool exactly once with {"from","to"} in coordinate notation.',
      '- Never invent a move without calling the tool; prose is not a move.',
      '- If a move is rejected, the tool result lists every legal move. Choose one of them and retry.',
      '- The opponent may be a human or another AI session. Do not ask questions; just play.',
      '- Call `{{resignTool}}` only when you intend to concede.',
      '',
      'In the same turn as the tool call, explain your reasoning in one or two short English sentences, then move.',
    ].join('\n'),
    turn: [
      'You are playing {{sideName}}.',
      'Move {{moveNumber}}.',
      '',
      'Current position:',
      '```',
      '{{board}}',
      '```',
      '{{lastMove}}',
      '',
      'Call the `{{moveTool}}` tool with your chosen move. Coordinates are a column letter a-i followed by a rank digit 0-9; the first side advances toward rank 9.',
    ].join('\n'),
  },
}

/**
 * The non-negotiable protocol block appended after any custom template.
 *
 * Kept minimal on purpose: it states only what the platform requires to make a
 * move, so a user's own wording still carries the tone.
 */
export const PROTOCOL_FOOTER = {
  zh: [
    '',
    '—— 平台要求（不可修改）——',
    '必须调用 `{{moveTool}}` 工具一次来落子，坐标为 a-i 字母加 0-9 数字。',
    '落子被拒绝时，工具结果会列出全部合法着法，从中选择一个重新调用即可。',
    '不要只回复文字而不调用工具。',
  ].join('\n'),
  en: [
    '',
    '— Platform requirement (not editable) —',
    'You must call the `{{moveTool}}` tool once to move, using a file letter a-i and a rank digit 0-9.',
    'If the move is rejected, the result lists every legal move; pick one and call the tool again.',
    'Do not reply with prose alone.',
  ].join('\n'),
}

/** Default stored shape. */
export function defaultPromptSettings() {
  return {
    preset: 'zh',
    lang: 'zh',
    persona: PROMPT_PRESETS.zh.persona,
    turn: PROMPT_PRESETS.zh.turn,
  }
}

/**
 * Normalize an untrusted stored value into a usable prompt configuration.
 *
 * Anything unrecognised falls back to the Chinese preset, so a corrupted or
 * hand-edited settings file can never leave the arena without prompts.
 *
 * @param {unknown} raw
 * @returns {{preset: 'zh'|'en'|'custom', footerLang: 'zh'|'en', persona: string, turn: string}}
 */
export function normalizePromptSettings(raw) {
  const fallback = defaultPromptSettings()
  if (raw === null || typeof raw !== 'object') return fallback
  const source = /** @type {Record<string, unknown>} */ (raw)

  const preset = source.preset === 'en' || source.preset === 'custom' || source.preset === 'zh'
    ? source.preset
    : fallback.preset
  const lang = source.lang === 'en' ? 'en' : 'zh'
  const persona = typeof source.persona === 'string' && source.persona.trim() !== ''
    ? source.persona
    : fallback.persona
  const turn = typeof source.turn === 'string' && source.turn.trim() !== ''
    ? source.turn
    : fallback.turn

  return { preset, lang, persona, turn }
}

/** Largest accepted prompt field, matching the API body cap. */
export const MAX_PROMPT_CHARS = 8000

/**
 * Validate a submitted configuration.
 * @returns {{ok: true, value: object} | {ok: false, code: string, message: string}}
 */
export function validatePromptSettings(input) {
  if (input === null || typeof input !== 'object') {
    return { ok: false, code: 'bad-request', message: 'prompt settings must be an object' }
  }
  const source = /** @type {Record<string, unknown>} */ (input)
  for (const field of ['persona', 'turn']) {
    const value = source[field]
    if (typeof value !== 'string') {
      return { ok: false, code: 'bad-request', message: `${field} must be a string` }
    }
    if (value.trim() === '') {
      return { ok: false, code: 'bad-request', message: `${field} must not be empty` }
    }
    if (value.length > MAX_PROMPT_CHARS) {
      return { ok: false, code: 'bad-request', message: `${field} exceeds ${MAX_PROMPT_CHARS} characters` }
    }
  }
  if (source.preset !== 'zh' && source.preset !== 'en' && source.preset !== 'custom') {
    return { ok: false, code: 'bad-request', message: 'preset must be zh, en or custom' }
  }
  if (source.lang !== 'zh' && source.lang !== 'en') {
    return { ok: false, code: 'bad-request', message: 'lang must be zh or en' }
  }
  return { ok: true, value: normalizePromptSettings(source) }
}

/**
 * Substitute placeholders in one template.
 * Unknown tokens are left untouched so a typo stays visible to its author.
 *
 * @param {string} template
 * @param {Record<string, string>} values
 */
export function renderTemplate(template, values) {
  return template
    .split('\n')
    .map((line) => {
      // A line that is nothing but a placeholder resolves to empty at the start of
      // a match (no previous move yet). Drop the whole line rather than leave a
      // gap that reads as missing information.
      const single = /^\s*\{\{([a-zA-Z]+)\}\}\s*$/.exec(line)
      if (single !== null) {
        const replacement = values[single[1]]
        if (replacement === '') return null
      }
      return line.replace(/\{\{([a-zA-Z]+)\}\}/g, (whole, name) => {
        const replacement = values[name]
        return typeof replacement === 'string' ? replacement : whole
      })
    })
    .filter((line) => line !== null)
    .join('\n')
}

/**
 * Which placeholders a template uses, and which of them it left out.
 * The UI surfaces the omissions as a warning; the footer already guarantees
 * a legal move is possible.
 *
 * @param {string} template
 * @returns {{used: string[], missing: string[]}}
 */
export function inspectTemplate(template) {
  const used = new Set()
  for (const match of template.matchAll(/\{\{([a-zA-Z]+)\}\}/g)) used.add(`{{${match[1]}}}`)
  const missing = PLACEHOLDERS.map((entry) => entry.token).filter((token) => !used.has(token))
  return { used: [...used], missing }
}

/**
 * Build the values a template renders with for one specific turn.
 *
 * @param {object} input
 * @param {object} input.match
 * @param {object} input.rules
 * @param {'red'|'black'} input.side
 * @param {object} input.participant
 * @param {object} input.opponent
 * @param {string} input.moveTool
 * @param {string} input.resignTool
 */
export function turnValues({ match, rules, side, participant, moveTool, resignTool, lang }) {
  const sideLabel = side === 'red' ? 'red' : 'black'
  const sideName = sideLabelOf(side, lang)
  const moveNumber = Math.floor(match.state.ply / 2) + 1
  return {
    side: sideLabel,
    // Both languages read the same board, so an English template still gets a
    // usable side name; the preset's own wording supplies the language.
    sideName,
    matchId: String(match.id),
    moveNumber: String(moveNumber),
    ply: String(match.state.ply),
    board: rules.renderText(match.state),
    // The previous turn, spelled out. The session already carries the whole
    // conversation, but recency matters: an opening choice repeated because the
    // position on screen gave no hint of what just happened. Placed next to the
    // board so the model never has to look back through its own transcript.
    lastMove: lastMoveText(match, lang),
    moveTool,
    resignTool,
  }
}

/**
 * Render the complete per-turn prompt: the user's template plus the protected
 * footer.
 *
 * @param {object} input
 * @param {object} input.prompts normalized prompt settings
 * @param {Record<string, string>} input.values placeholder values
 * @returns {string}
 */
export function composeTurnPrompt({ prompts, values }) {
  const body = renderTemplate(withoutOpponent(withLastMove(prompts.turn, prompts.lang)), values).trimEnd()
  const footer = renderTemplate(PROTOCOL_FOOTER[prompts.lang] ?? PROTOCOL_FOOTER.zh, values)
  return `${body}${footer}`
}

/**
 * Values for the persona template.
 *
 * The persona is written before any move exists, so it deliberately does not
 * carry board state: a template that referenced `{{board}}` here renders the
 * token as-is rather than throwing.
 *
 * @param {object} input
 * @param {string} input.matchId
 * @param {'red'|'black'} input.side
 * @param {string} [input.playerName]
 * @param {object} [input.model]
 * @param {string} input.moveTool
 * @param {string} input.resignTool
 */
export function personaValues({ matchId, side, moveTool, resignTool, lang }) {
  const sideName = sideLabelOf(side, lang)
  return {
    side: side === 'red' ? 'red' : 'black',
    sideName,
    matchId: String(matchId),
    moveNumber: '1',
    ply: '0',
    board: '',
    moveTool,
    resignTool,
  }
}

/**
 * Render the persona written into a player's system prompt.
 *
 * @param {object} input
 * @param {object} input.prompts
 * @param {Record<string, string>} input.values
 * @returns {string}
 */
export function composePersona({ prompts, values }) {
  return renderTemplate(withoutOpponent(prompts.persona), values).trimEnd()
}
