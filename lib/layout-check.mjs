/**
 * Guard against the board collapsing.
 *
 * The board once rendered at ~200px because its width was `min(432px, 100%)`
 * inside a `flex: 0 0 auto` parent: a percentage width resolved against a
 * shrink-to-fit parent is circular, so the board fell back to its intrinsic
 * minimum. This checks the pattern instead of trusting a visual review.
 */

import { readFileSync, statSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
// The plugin id is the package name; read it so a rename cannot fake a failure.
const pkgName = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name
const cssStart = source.indexOf('const CSS = `')
// Everything from the opening delimiter to the Styles() factory. Deliberately
// not slicing at the *first* backtick after the opener: a stray backtick inside
// the CSS is exactly the defect being checked for, and stopping there would hide
// it. The terminator is identified by the function that follows it.
const stylesAt = source.indexOf('function Styles()', cssStart)
// The constant ends with a backtick on its own indented line.
const cssEnd = stylesAt < 0 ? -1 : source.lastIndexOf('`\n', stylesAt)
const css = cssStart < 0 || cssEnd < 0
  ? ''
  : source.slice(cssStart + 'const CSS = `'.length, cssEnd)

if (css === '') {
  console.log('FAIL could not locate the CSS template in client.js')
  process.exit(1)
}

let failures = 0
let checks = 0

/** @param {string} label @param {boolean} ok @param {unknown} [detail] */
function check(label, ok, detail) {
  checks += 1
  if (ok) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

/** Extract one CSS rule body by selector, tolerating a newline before the brace. */
function ruleBody(selector) {
  // Anchor on the selector followed by its opening brace, so a mention in a
  // comment cannot be mistaken for the rule itself.
  const pattern = new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{`)
  const match = pattern.exec(css)
  if (match === null) return undefined
  const start = match.index + match[0].length
  const end = css.indexOf('}', start)
  return css.slice(start, end)
}

// The board column owns an explicit width, so descendants can size against it.
const col = ruleBody('.arena-board-col')
check('.arena-board-col declares a width', col !== undefined && /width:\s*var\(--arena-board-size\)/.test(col), col?.slice(0, 120))

// The board fills that column rather than resolving a percentage against an
// auto-sized parent.
const board = ruleBody('.arena-board')
check('.arena-board uses width: 100%', board !== undefined && /width:\s*100%/.test(board), board?.slice(0, 120))
check('.arena-board no longer mixes min() with a percentage', board !== undefined && !/min\(\s*\d+px\s*,\s*100%\s*\)/.test(board))

// The size variable is declared where the layout lives.
check('--arena-board-size is declared', /--arena-board-size:\s*\d+px/.test(css))
check('--arena-board-size steps down with the viewport', (css.match(/--arena-board-size:/g) ?? []).length >= 3)

// Glyphs scale from the board size, not from the viewport width (a shell can be
// much wider than the panel).
check('piece glyphs derive from the board size', /--arena-board-size[^;]*\)\s*\/\s*9/.test(css))
check('piece glyphs no longer use vw', !/font-size:\s*clamp\([^)]*vw/.test(css))

// The board keeps its 9-column by 10-row shape.
check('board keeps a 9/10 aspect ratio', /aspect-ratio:\s*9\s*\/\s*10/.test(css))

// The CSS lives inside a template literal. A backtick in a comment ends the
// string early and breaks the whole bundle, so no backtick may appear at all.
check('CSS contains no backtick', !css.includes('`'))
check('CSS contains no template interpolation', !css.includes('${'))

// Every declared custom property must be readable from the element that uses it:
// the glyphs are descendants of .arena-main, so the variable must sit on (or
// above) .arena-main.
check('size variable is declared on the layout container', /\.arena-main\s*\{[^}]*--arena-board-size:/.test(css))

// Fullscreen must enlarge the board, otherwise spectator mode shows the same
// small board in a much larger frame.
// The main row is a GRID: two grid columns cannot overlap, which a shrinking
// flex column allowed (the board painted over the side panel).
check('the immersive row is a grid', /\.arena-panel-fs \.arena-main \{[^}]*display:\s*grid/.test(css))
check('the grid columns are sized from the computed board width',
  /grid-template-columns:\s*var\(--fs-board-w\)\s+minmax\(300px, 1fr\)/.test(css))
check('the board column cannot overflow into its neighbour',
  /\.arena-panel-fs \.arena-board-col \{[^}]*overflow:\s*hidden/.test(css))

// --- immersive fullscreen ---------------------------------------------------
// The board is 9:10, so on a wide window HEIGHT is its binding constraint: any
// strip of vertical chrome costs board size. These pin the arrangement that
// buys that height back.
const fullscreenAt = css.indexOf('.arena-panel-fs')
const fullscreenCss = fullscreenAt < 0 ? '' : css.slice(fullscreenAt)

check('fullscreen spans the viewport width', /\.arena-panel-fs \{[^}]*left: 0; right: 0; bottom: 0/.test(css))
// The board must NOT be sized from the viewport: the match list above it can be
// up to 120px tall, and a viewport-derived height then overflowed both edges.
check('the board is not sized from the raw viewport',
  !/--arena-board-size:\s*calc\(100vh/.test(fullscreenCss))
check('pieces scale from the computed board height',
  /--sq:\s*calc\(var\(--fs-board-h\) \/ 10\)/.test(css))
check('the board width is 0.9 of its height',
  /--fs-board-w:\s*calc\(var\(--fs-board-h\) \* 0\.9\)/.test(css))
// The board grows with the frame, so fixed 10-12px labels beside it read as a
// phone UI. The immersive side column and match list must scale with it.
check('the immersive side column scales its text',
  /\.arena-panel-fs \.arena-side \{[^}]*font-size:\s*clamp\(/.test(css), 'side column keeps a fixed size')
check('immersive labels scale from that root, not from fixed px',
  /\.arena-panel-fs \.arena-player-name \{[^}]*font-size:\s*1\.15em/.test(css)
  && /\.arena-panel-fs \.arena-move \{[^}]*font-size:\s*0\.85em/.test(css))
check('the immersive match list scales too', /\.arena-panel-fs \.arena-rows \{[^}]*font-size:\s*1em/.test(css))

check('the match list is capped so it cannot crowd the board',
  /\.arena-panel-fs \.arena-rows \{[^}]*max-height/.test(fullscreenCss))
check('fullscreen hides the legend', /\.arena-panel-fs \.arena-legend \{ display: none/.test(fullscreenCss))
check('fullscreen moves the turn strip into the side column',
  /\.arena-panel-fs \.arena-status-wide \{ display: none/.test(fullscreenCss)
  && /\.arena-panel-fs \.arena-status-inline \{ display: flex/.test(fullscreenCss))
check('the inline strip is hidden outside fullscreen',
  /(^|\n)\s*\.arena-status-inline \{ display: none/.test(css))
check('the board shell takes the computed size',
  /\.arena-panel-fs \.arena-board-shell \{[^}]*width:\s*var\(--fs-board-w\)/.test(css)
  && /\.arena-panel-fs \.arena-board-shell \{[^}]*height:\s*var\(--fs-board-h\)/.test(css))
// The board height must depend on the window alone. Every earlier attempt
// subtracted a guessed strip for the match list and the result banner, so the
// board came up short whenever one of them was absent.
{
  const block = /\.arena-panel-fs \.arena-body \{([\s\S]*?)\n    \}/.exec(css)
  check('the immersive body block exists', block !== null)
  const body = block === null ? '' : block[1]
  check('the board height is derived from the viewport, not from content',
    /--fs-board-h:\s*min\(/.test(body) && /100vh/.test(body))
  check('no content-derived strip is subtracted from the board height',
    !/88px/.test(body) && !/60px/.test(body) && !/match list \(capped\)/.test(body), body.slice(0, 200))
  check('the width cap keeps board plus side column inside the viewport',
    /100vw - 40px - 24px - 300px/.test(body), body.slice(0, 200))
}
// Both former strips float over the board instead of occupying a row.
check('the match list and the result notice are overlays',
  /\.arena-overlay \{/.test(css))
check('an overlay is positioned, never in flow',
  /\.arena-overlay \{[^}]*position:\s*absolute/.test(css))
check('the board carries a stage for the overlays',
  /\.arena-board-stage \{[^}]*position:\s*relative/.test(css))
{
  // Both overlays must be children of the board stage; rendering them elsewhere
  // would put them back in the flow and the board would shift again.
  const stage = /className: 'arena-board-stage'([\s\S]*?)className: 'arena-meta arena-legend'/.exec(source)
  check('the board stage wraps the board', stage !== null)
  const inside = stage === null ? '' : stage[1]
  check('the result notice renders inside the board stage', /resultOverlay/.test(inside))
  check('the match panel renders inside the board stage', /boardOverlay/.test(inside))
  check('the match panel is supplied by the window', /boardOverlay: matchesOverlay/.test(source))
  check('the openers are wired', /onOpenMatches: \(\) => setBoardPanel\('matches'\)/.test(source))
}
check('closing the result notice is per match',
  /resultClosed === view\.id|setResultClosed\(null\)/.test(source))
// The panel's own cap must follow its top offset. The stylesheet's cap measures the
// viewport, so a panel opened low on the screen was allowed to run past the bottom
// edge and clip the board.
check('the windowed panel is capped to the space below its own top',
  /maxHeight: `calc\(100vh - \$\{position\.y\}px - 16px\)`/.test(source))

check('Escape exits fullscreen', /(\.key\s*!==?\s*'Escape')/.test(source) && /setFullscreen\(false\)/.test(source))

// A spectator must always see a way out. An earlier version collapsed the whole
// title bar to a hover-only strip, which hid every control behind a 14px target.
check('fullscreen controls are never collapsed to a hover strip',
  !/\.arena-panel-fs \.arena-drag:hover[\s\S]{0,120}height:\s*44px/.test(fullscreenCss))
const fsDrag = ruleBody('.arena-panel-fs .arena-drag')
check('fullscreen control bar stays visible', fsDrag !== undefined && !/display:\s*none/.test(fsDrag), fsDrag?.slice(0, 120))
check('fullscreen control bar is not height-collapsed', fsDrag !== undefined && !/height:\s*14px/.test(fsDrag))
check('fullscreen control bar keeps its buttons',
  !/\.arena-panel-fs \.arena-drag \.arena-icon-btn \{ display: none/.test(fullscreenCss))
// --- click-through must be re-enabled for interactive children ---------------
// `.arena-root` is pointer-events: none so the conversation underneath stays
// usable. Every interactive child has to opt back in. A cleanup pass once deleted
// the panel's opt-in and the whole window silently stopped responding.
{
  const rootRule = ruleBody('.arena-root')
  check('the overlay layer is click-through', rootRule !== undefined && /pointer-events:\s*none/.test(rootRule))
  const panelRule = ruleBody('.arena-panel')
  check('the panel re-enables pointer events',
    panelRule !== undefined && /pointer-events:\s*auto/.test(panelRule), panelRule?.slice(0, 200))
  // Each interactive surface the window renders must not sit inside a
  // pointer-events: none rule of its own.
  for (const selector of ['.arena-btn', '.arena-cell', '.arena-icon-btn', '.arena-select', '.arena-link', '.arena-move', '.arena-dock-button']) {
    const rule = ruleBody(selector)
    check(`${selector} accepts pointer events`, rule === undefined || !/pointer-events:\s*none/.test(rule), selector)
  }
}

// --- one fixed entry point ---------------------------------------------
// A floating pill was easy to lose, and shipped broken twice. The arena now
// opens from a single sidebar-foot action, which cannot be dragged away.
check('the sidebar entry is a footer action', /sidebar\.footer\.action/.test(source))
check('the footer action id is ours',
  new RegExp(`name: 'sidebar\\.footer\\.action',\\s*\\n\\s*id: '${pkgName}'`).test(source))
check('the entry toggles the shared store',
  /ARENA_STORE\.toggle\(\)/.test(source) && /ARENA_STORE\.subscribe/.test(source))
check('the entry reflects the open state', /arena-dock-active/.test(source))
check('the standard style labels the row',
  /wide \? h\('span', \{ className: 'arena-dock-label' \}/.test(source))
check('the compact style is detected from the store',
  /ARENA_STORE\.getEntryStyle\(\) === ENTRY_STYLE\.compact/.test(source))
check('the entry is icon-only in the rail', /arena-dock-wide/.test(css))

// The title bar separates its two halves structurally. A flex spacer and auto
// margins both silently did nothing here, leaving the controls crowded against
// the title with 700px of empty space at the far edge.
check('the title bar separates title from controls',
  /\.arena-drag \{[^}]*justify-content:\s*space-between/.test(css))
check('the controls are one group element',
  /\.arena-bar-group \{/.test(css) && /className: 'arena-bar-group'/.test(source))
check('the title carries its own start inset',
  /\.arena-title \{[^}]*padding-inline-start/.test(css))
check('the group keeps a trailing inset',
  /\.arena-bar-group \{[^}]*margin-inline-end/.test(css))
// The shared flex-fill helper must survive: the result banner uses it.
check('the shared grow helper still exists', /\.arena-grow \{ flex: 1 1 auto/.test(css))

// Open and closed must be the SAME control in the SAME place: only the glyph
// colour changes. A width or padding rule tied to the active state made the
// button jump between the two, which reads as two different controls.
{
  const dockAt = css.indexOf('.arena-dock-entry')
  const dock = dockAt < 0 ? '' : css.slice(dockAt, css.indexOf('/* ---- the board ---- */', dockAt))
  check('the active state does not change width',
    !/arena-dock-active[^{]*\{[^}]*\bwidth\s*:/.test(dock), 'active rule sets width')
  check('the active state does not change max-width',
    !/arena-dock-active[^{]*\{[^}]*max-width\s*:/.test(dock), 'active rule sets max-width')
  check('the active state does not change padding',
    !/arena-dock-active[^{]*\{[^}]*\bpadding\s*:/.test(dock), 'active rule sets padding')
  check('the active state only recolours the glyph',
    /arena-dock-active \.arena-dock-glyph \{[^}]*color:/.test(dock))
  check('the control suppresses the default outline',
    /outline:\s*0/.test(dock) && /:focus:not\(:focus-visible\)/.test(dock))
  check('the narrow control clears the paint-inset border',
    /\.arena-dock-button \{[^}]*border-inline:\s*0/.test(dock))

  // Both styles must occupy the same box with the same glyph, or the icon shifts
  // and changes size when the user switches between them.
  const glyphWide = /\.arena-dock-entry\.arena-dock-wide \.arena-dock-glyph\s*\{/.test(dock)
  check('the labelled style does not resize the glyph', !glyphWide)
  // The container must match ds-harness-remote exactly, or the two entries sit
  // on different baselines in the host's inline footer lane and one rides high.
  check('the container matches the reference display and margin',
    /\.arena-dock-entry \{[^}]*display:\s*block;[^}]*margin:\s*4px 2px/.test(dock))
  check('the rail button is 36px tall',
    /\.arena-dock-button \{[^}]*height:\s*36px/.test(dock))
  check('the labelled row is 42px tall',
    /\.arena-dock-wide \.arena-dock-button \{[^}]*height:\s*42px/.test(dock))
  check('the labelled container is 42px tall',
    /\.arena-dock-entry\.arena-dock-wide \{[^}]*height:\s*42px/.test(dock))
  check('the glyph is sized once, not per style',
    /\.arena-dock-glyph \{[^}]*width:\s*16px/.test(dock))
  // The svg carries explicit pixel sizes rather than a percentage of a flex item:
  // sizing it to 100% produced a stretched, oversized icon. The render size comes
  // from a prop so each placement can match the glyph it sits beside.
  check('the glyph takes an explicit render size',
    /function ArenaGlyph\(\{ size = 16 \}\)/.test(source) && /width: size, height: size/.test(source))
  check('the footer glyph matches the host footer scale',
    /h\(ArenaGlyph, \{ size: 16 \}\)/.test(source))
  check('the account-row glyph matches the rail scale',
    /h\(ArenaGlyph, \{ size: 18 \}\)/.test(source))
  check('the svg is not stretched to its container',
    !/\.arena-dock-glyph svg \{[^}]*width:\s*100%/.test(dock))
}

// Every render root must ship the stylesheet itself. The overlay and the sidebar
// row are separate slot trees that mount independently; the dock button once
// rendered without any styles at all, so it showed browser defaults (and a black
// focus border) and looked different in each state.
{
  for (const [name, anchor] of [['overlay', 'function ArenaWindow('], ['sidebar row', 'function ArenaDockButton(']]) {
    const start = source.indexOf(anchor)
    const end = source.indexOf('\n    }', start)
    const body = start < 0 ? '' : source.slice(start, end < 0 ? start + 12000 : end)
    check(`${name} renders the stylesheet`, /h\(Styles\)/.test(body))
  }
}
// The compact style is portalled into the sidebar's account row, so its icon
// sits with the other small controls on the right rather than alone in the
// footer lane — which is what the user asked for and what the reference does.
check('the compact entry is portalled', /ReactDOM\.createPortal/.test(source))
check('the portal targets the account row',
  /\[class\*="settingsArea"\] \[class\*="triggerRow"\]/.test(source))
check('the portal waits for the row instead of jumping',
  /if \(accountRow === null\) return h\(React\.Fragment, null, h\(Styles\)\)/.test(source))
check('the account entry has its own compact styling',
  /\.arena-account-button \{/.test(css) && /width:\s*26px/.test(css))
check('react-dom is required for the portal', /require\('react-dom'\)/.test(source))

check('no floating launcher remains', !/if \(!visible\) \{/.test(source))

// The plugin page offers a Standard/Compact choice, mirroring the reference
// plugin: a plain radiogroup, and the choice is remembered across reloads.
check('the plugin page registers its own configuration block',
  new RegExp(`name: 'plugins\\.bundle\\.config',\\s*\\n\\s*key: '${pkgName}'`).test(source))
check('the choice is a radiogroup', /role: 'radiogroup'/.test(source) && /role: 'radio'/.test(source))
check('the selected choice is marked', /arena-setting-choice isSelected/.test(source))
check('the entry style is persisted', /dsh-arena\.sidebar-entry\.v1/.test(source))
check('a failed storage read falls back to standard',
  /catch \{\s*\n\s*return ENTRY_STYLE\.standard/.test(source))
check('the settings section is styled', /\.arena-setting-choices \{/.test(css))
check('no pill remains', !/arena-bubble/.test(source))

// Visibility lives in a store shared by the sidebar row and the overlay: they
// are separate slot trees with no common React context, and it starts closed.
check('visibility is owned by a shared store', /const ARENA_STORE = \(\(\) => \{/.test(source))
check('the overlay subscribes to the store',
  /ARENA_STORE\.subscribe\(\(\) => setVisible\(ARENA_STORE\.get\(\)\)\)/.test(source))
check('the arena starts closed', /let open = false/.test(source))

// Closed must render NOTHING. Deleting the old launcher branch left `visible`
// wired only to an effect, so the panel stayed on screen and the close button
// did nothing. The guard must sit after every hook, or hook order changes.
{
  // Scope to ArenaWindow itself: slicing up to ArenaDockButton would also
  // capture the helper functions declared between them, whose hooks are not part
  // of this component's render.
  const start = source.indexOf('function ArenaWindow(')
  const tail = start < 0 ? '' : source.slice(start)
  const body = tail.slice(0, tail.indexOf('\n    /**') < 0 ? tail.length : tail.indexOf('\n    /**'))
  check('a closed arena renders nothing', /if \(!visible\) return null/.test(body))
  const guardAt = body.indexOf('if (!visible) return null')
  const after = guardAt < 0 ? '' : body.slice(guardAt)
  // A hook is a top-level render statement beginning with `const [`, `const x =`
  // or a bare call at the component's own indentation. Hooks inside nested
  // helpers, callbacks and JSX are not called during render, so they are fine.
  const hookInTop = after
    .split('\n')
    .filter((line) => /^ {6}(const |use[A-Z])/.test(line))
    .some((line) => /\b(useState|useEffect|useLayoutEffect|useMemo|useCallback|useRef)\s*\(/.test(line))
  check('no hook runs after the closed-guard', !hookInTop, after.split('\n').slice(0, 3).join(' | '))
  // The close control must actually flip the store.
  check('the close control flips the store', /ARENA_STORE\.set\(false\)/.test(source))
}
check('window geometry is not persisted', !/readWindowState|writeWindowState/.test(source))

// On Windows, DSH paints a frame-wide strip with `-webkit-app-region: drag`.
// That is an OS-level drag area: it consumes pointer events before CSS sees
// them, so anything under it can be neither clicked nor dragged regardless of
// z-index or pointer-events. The window must stay clear of it.
check('fullscreen panel starts below the caption row',
  /\.arena-panel-fs \{[^}]*top:\s*var\(--dsh-frame-top-clearance/.test(css),
  ruleBody('.arena-panel-fs')?.slice(0, 200))
// Height now comes from the flow instead of a subtraction, so the panel itself
// must be a fixed box that starts below the caption row.
check('the panel starts below the caption row',
  /\.arena-panel-fs \{[^}]*top:\s*var\(--dsh-frame-top-clearance/.test(css))
// The panel is pinned on all four edges, which bounds it to the viewport without
// hard-coding a height that would ignore the caption row.
check('the panel is bounded to the viewport',
  /\.arena-panel-fs \{[^}]*bottom:\s*0/.test(css)
  && /\.arena-panel-fs \{[^}]*left:\s*0; right:\s*0/.test(css))
check('windowed clamping knows about the caption row',
  /function captionInset/.test(source) && /--dsh-windows-titlebar-height/.test(source))
check('clamping never places the panel inside the caption row',
  /const topBound = margin \+ captionInset\(\)/.test(source)
  && /Math\.max\(topBound, y\)/.test(source))
check('a taller-than-viewport panel pins to the caption row bound',
  /viewportH - height - margin < topBound/.test(source))

// --- the sheet must parse ----------------------------------------------------
// A stray `}` left behind by an edit silently invalidated everything after it:
// the toolbar's `display: flex` never applied and the header rendered as two
// stacked lines. Counting braces catches that class of damage immediately.
{
  let depth = 0
  let negative = 0
  for (const ch of css) {
    if (ch === '{') depth += 1
    else if (ch === '}') { depth -= 1; if (depth < 0) { negative += 1; depth = 0 } }
  }
  check('the stylesheet braces are balanced', depth === 0 && negative === 0,
    `depth=${depth} negative=${negative}`)
}

// --- no duplicate top-level rules -------------------------------------------
// A second block for the same selector, later in the sheet, silently overrides
// the first at equal specificity. That shipped twice: a stale fullscreen block
// overrode the immersive layout (board overflowed, controls off-screen) and a
// late `.arena-status` rule re-showed a strip meant to be hidden, so the same
// information appeared twice.
{
  const seen = new Map()
  // Track brace depth so rules inside `@media` blocks are compared separately:
  // a responsive breakpoint legitimately redeclares the same selector.
  let depth = 0
  const lines = css.split('\n')
  let offset = 0
  for (const line of lines) {
    const trimmed = line.trim()
    if (depth === 0) {
      const match = /^(\.[A-Za-z0-9_.\- >:()[\]]+)\s*\{/.exec(trimmed)
      if (match !== null) {
        const selector = match[1].trim()
        const lineNo = css.slice(0, offset).split('\n').length
        const list = seen.get(selector) ?? []
        list.push(lineNo)
        seen.set(selector, list)
      }
    }
    for (const char of line) {
      if (char === '{') depth += 1
      else if (char === '}') depth = Math.max(0, depth - 1)
    }
    offset += line.length + 1
  }
  const duplicates = [...seen.entries()].filter(([, found]) => found.length > 1)
  check('no top-level selector is declared twice', duplicates.length === 0,
    duplicates.map(([selector, found]) => `${selector} @${found.join(',')}`))
}

// --- overlay geometry must match the cell grid ------------------------------
// The last-move markers are absolutely positioned percentages. The board is 9
// files by 10 ranks, so the two axes have different cell sizes; using one for
// both put the marker about a third of a row away from the piece it marks.
const markStyle = source.slice(source.indexOf('function markStyle'), source.indexOf('function useMoveEffects'))
check('markStyle uses FILES for the x axis', /left:\s*`\$\{x \* \(100 \/ FILES\)\}%`/.test(markStyle), markStyle.slice(0, 200))
check('markStyle uses RANKS for the y axis', /top:\s*`\$\{\(RANKS - 1 - y\) \* \(100 \/ RANKS\)\}%`/.test(markStyle))
check('markStyle width is one file', /width:\s*`\$\{100 \/ FILES\}%`/.test(markStyle))
check('markStyle height is one rank', /height:\s*`\$\{100 \/ RANKS\}%`/.test(markStyle))
check('no caller passes a single cell size any more', !/markStyle\([^)]*cellSize/.test(source))
check('FILES and RANKS are declared', /const FILES = 9/.test(source) && /const RANKS = 10/.test(source))

// The CSS grid must agree with those constants.
check('cells grid is 9 by 10', /grid-template-columns:\s*repeat\(9, 1fr\)/.test(css) && /grid-template-rows:\s*repeat\(10, 1fr\)/.test(css))

// The river must sit between ranks 4 and 5, one cell tall, using cell units.
const river = ruleBody('.arena-river')
check('river uses cell units', river !== undefined && /var\(--cell-h\)/.test(river), river?.slice(0, 160))
check('river is placed by cell count', river !== undefined && /--cell-h\)\s*\*\s*4/.test(river))

// A palace spans two cells (three intersection lines) and starts at file d.
const palace = ruleBody('.arena-palace ')
check('palace spans two cells', palace !== undefined && /--cell-w\)\s*\*\s*2/.test(palace) && /--cell-h\)\s*\*\s*2/.test(palace), palace?.slice(0, 160))
check('palace starts at file d', palace !== undefined && /--cell-w\)\s*\*\s*3/.test(palace))

// Grid lines must run through piece centres, i.e. inset by half a cell.
const gridInner = ruleBody('.arena-grid-inner')
check('grid is inset by half a cell', gridInner !== undefined && /\/ 2\)/.test(gridInner), gridInner?.slice(0, 160))
check('grid has 8 interior columns by 9 interior rows', gridInner !== undefined && /100% \/ 8/.test(gridInner) && /100% \/ 9/.test(gridInner))

const dictStart = source.indexOf('const DICT = {')
const dictEnd = source.indexOf('\n    }\n', dictStart)
const dict = vm.runInNewContext(`(${source.slice(dictStart + 'const DICT = '.length, dictEnd + 6)})`)
const enKeys = Object.keys(dict.en)
const zhKeys = Object.keys(dict.zh)
check('en and zh have the same key count', enKeys.length === zhKeys.length, { en: enKeys.length, zh: zhKeys.length })
check('zh covers every en key', enKeys.every((key) => zhKeys.includes(key)),
  enKeys.filter((key) => !zhKeys.includes(key)))
check('en covers every zh key', zhKeys.every((key) => enKeys.includes(key)),
  zhKeys.filter((key) => !enKeys.includes(key)))
check('no dictionary value is empty', enKeys.every((key) => dict.en[key] !== '') && zhKeys.every((key) => dict.zh[key] !== ''))

// Abort reasons are stored as codes and localized in the window; a literal
// English sentence would leak into the Chinese UI.
const engineSource = readFileSync(new URL('../lib/engine.js', import.meta.url), 'utf8')
const abortCodes = [...engineSource.matchAll(/lastError = '([^']+)'/g)].map((match) => match[1])
check('abort reasons are short codes', abortCodes.every((code) => /^[a-z-]+$/.test(code)), abortCodes)
check('every abort code has a localized label',
  abortCodes.every((code) => source.includes(`${code}:`) || source.includes(`'${code}':`)), abortCodes)

// --- immersive layout must not be re-scaled by the windowed tokens ---------
// The arena-board rule declares --sq from the WINDOWED board size (440px / 10).
// That is a single-class selector, so inside immersive mode it outranked the
// inherited value and pinned the pieces at 36px inside ~89px cells: 40% of a cell
// instead of the intended 82%, which read as small squashed counters.
{
  const fsBoard = /\n    \.arena-panel-fs \.arena-board \{([\s\S]*?)\n    \}/.exec(css)
  check('immersive mode restates the piece scale on the board itself',
    fsBoard !== null && /--sq:\s*calc\(var\(--fs-board-h\) \/ 10\)/.test(fsBoard[1]),
    fsBoard === null ? null : fsBoard[1].slice(0, 160))

  // The floating toolbar sits over the top-right corner, which is where the side
  // column begins; the column must reserve that strip or its first row is covered.
  const fsSide = /\n    \.arena-panel-fs \.arena-side \{([\s\S]*?)\n    \}/.exec(css)
  check('the immersive side column reserves the toolbar strip',
    fsSide !== null && /padding-top:\s*46px/.test(fsSide[1]))
  check('that inset stays inside the board height',
    fsSide !== null && /box-sizing:\s*border-box/.test(fsSide[1]))
}

// --- the river band ---------------------------------------------------------
// It exists to mask the vertical grid lines across the river: without a fill the
// area reads as ordinary cells. What was wrong were the two hairline rules along
// its top and bottom, which sat a pixel inside the rank lines the grid already
// draws and doubled them. The band is inset a pixel instead, so the grid's own
// lines become its edges.
{
  const river = /\.arena-river \{([\s\S]*?)\n    \}/.exec(css)
  check('the river block exists', river !== null)
  const block = river === null ? '' : river[1]
  check('the river masks the grid with a fill', /background-image:\s*linear-gradient/.test(block), block.slice(0, 200))
  check('the fill is sampled from the board, so it is seamless',
    /background-size:\s*100% 1000%/.test(block))
  check('the river draws no rules of its own', /box-shadow:\s*none/.test(block))
  check('the band sits inside the rank lines',
    /top:\s*calc\(var\(--cell-h\) \* 4\.5 \+ 1px\)/.test(block)
    && /height:\s*calc\(var\(--cell-h\) - 2px\)/.test(block), block.slice(0, 220))
  check('the lettering is sized against the cell',
    /font-size:\s*calc\(var\(--sq\) \* 0\.5[0-9]\)/.test(block))
  check('no decorative dashes beside the words', !/\.arena-river span::before/.test(css))
}

// --- the remove control in a match row -------------------------------------
{
  const icon = /\.arena-icon-btn \{([\s\S]*?)\n    \}/.exec(css)
  check('the icon button block exists', icon !== null)
  const block = icon === null ? '' : icon[1]
  check('its hit area is at least 30px', /width:\s*30px/.test(block) && /height:\s*30px/.test(block))
  // A bare glyph on the paper read as decoration; a disc reads as a button.
  check('it is drawn as a disc', /border-radius:\s*999px/.test(block) && /background:\s*rgba/.test(block))
  // The old glyph was a multiplication sign, which stays tiny at any font size.
  check('the glyph is a full cross, not a multiplication sign',
    /'\u2715'/.test(source) && !/'\u00d7'\)\)/.test(source))
  check('the row keeps trailing room for it',
    /\.arena-matches-card \.arena-row \{[^}]*padding:\s*8px 12px/.test(css))
}

// --- the counters are drawn, not styled --------------------------------------
// Four attempts failed the same way. A radius, a clip path, then both together,
// each failed because they all draw relative to the element's own aspect ratio,
// which this window does not control: measured in the running app the box was not
// square, so a 50% radius rounded the corners while a 50% clip path drew a circle
// larger than the box and left its corners behind.
//
// The counter is an SVG now. Its geometry lives in a viewBox, so the disc is round
// whatever box it is placed in -- verified against 120x120, 80x120, 130x90 and the
// extreme 70x160, all of which render as circles.
{
  check('the counter is drawn as svg', /className: 'arena-piece-svg'/.test(source))
  check('its geometry is a fixed viewBox',
    /viewBox: '0 0 100 100'/.test(source))
  check('the svg keeps its aspect ratio', /preserveAspectRatio: 'xMidYMid meet'/.test(source))

  // Disc, rim and hairline are separate circles in that coordinate space, so they
  // cannot disagree with the silhouette the way a radius and a clip path did.
  for (const part of ['arena-piece-disc', 'arena-piece-rim', 'arena-piece-hair']) {
    check(`${part} is a circle element`,
      new RegExp(`className: '${part}', cx: 50, cy: 50`).test(source))
  }

  const piece = /\n    \.arena-piece \{([\s\S]*?)\n    \}/.exec(css)
  check('the piece block exists', piece !== null)
  const decls = piece === null ? '' : piece[1].replace(/\/\*[\s\S]*?\*\//g, '')
  // Neither of the two failed mechanisms may come back.
  check('the shape does not depend on a border-radius', !/border-radius/.test(decls), decls.slice(0, 200))
  check('the shape does not depend on a clip path', !/clip-path/.test(decls), decls.slice(0, 200))
  check('the glyph is svg text, sized in viewBox units',
    /\.arena-piece-glyph \{[^}]*font-size:\s*\d+px/.test(css))
}

// --- the last-move marks are circles too -----------------------------------
// A board cell is 9:10. A border-radius on that box gives a capsule or a rounded
// square, never a ring -- the same trap the counters fell into. A
// `circle closest-side` gradient is a true circle sized to the shorter side
// whatever the cell's aspect ratio is.
{
  const from = /\.arena-mark-from::after \{([\s\S]*?)\n    \}/.exec(css)
  const to = /\.arena-mark-to::after \{([\s\S]*?)\n    \}/.exec(css)
  check('the origin mark exists', from !== null)
  check('the destination mark exists', to !== null)
  for (const [name, block] of [['origin', from], ['destination', to]]) {
    const decls = block === null ? '' : block[1].replace(/\/\*[\s\S]*?\*\//g, '')
    check(`${name} mark is a true circle`,
      /radial-gradient\(\s*circle closest-side/.test(decls), decls.slice(0, 200))
    check(`${name} mark draws no radius`, !/border-radius/.test(decls))
    check(`${name} mark draws no box-shadow ring`, !/box-shadow/.test(decls))
  }
  // Both must land near the counter's own 0.82-of-a-cell footprint, or they read
  // as a small dot inside the piece instead of a mark around it.
  const scaleOf = (block) => {
    const nums = [...(block === null ? '' : block[1]).matchAll(/(\d+)%/g)].map((m) => Number(m[1]))
    return Math.max(...nums, 0)
  }
  check('the marks are scaled to the counter',
    scaleOf(from) >= 74 && scaleOf(to) >= 78,
    [scaleOf(from), scaleOf(to)])
}

// --- nothing drawn inside a board cell may rely on a radius ----------------
// A cell is 9:10. Every circle that lived in one failed for the same reason: a
// percentage radius, a length radius and a clip path all draw relative to the
// box's own aspect ratio, so each produced a capsule or a rounded square. The
// counters, the last-move marks, the landing flash, the capture burst and the
// legal-move hints are all painted with circle-closest-side gradients now, and
// this guard keeps a radius from creeping back into any of them.
{
  const circular = [
    '.arena-mark-from::after',
    '.arena-mark-to::after',
    '.arena-fx-land',
    '.arena-fx-capture',
    '.arena-cell-target::before',
    '.arena-cell-target-take::before',
  ]
  for (const selector of circular) {
    const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const block = new RegExp(esc + ' \\{([\\s\\S]*?)\\n    \\}').exec(css)
    check(`${selector} exists`, block !== null)
    const decls = block === null ? '' : block[1].replace(/\/\*[\s\S]*?\*\//g, '')
    check(`${selector} paints its circle`,
      /radial-gradient\(\s*circle closest-side/.test(decls), decls.slice(0, 160))
    check(`${selector} uses no radius`, !/border-radius/.test(decls), decls.slice(0, 160))
  }
  // A spread box-shadow is the other way to draw a ring, and it spreads square.
  for (const selector of ['.arena-fx-land', '.arena-fx-capture', '.arena-cell-target-take::before']) {
    const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const block = new RegExp(esc + ' \\{([\\s\\S]*?)\\n    \\}').exec(css)
    const decls = block === null ? '' : block[1].replace(/\/\*[\s\S]*?\*\//g, '')
    check(`${selector} uses no shadow ring`, !/box-shadow/.test(decls), decls.slice(0, 160))
  }
}

// --- the interaction additions --------------------------------------------
{
  // A slide animation was tried and removed: the effects layer lives beside the
  // board rather than inside it, so it does not inherit the board's cell token and
  // the travelling counter rendered at the wrong size. Nothing of it may return.
  check('no slide layer is rendered', !/arena-fx-slide/.test(source))
  check('no slide keyframes remain', !/@keyframes arena-slide/.test(css))
  check('landing still reports one square only',
    /setFx\(\(current\) => \(\{ to: landed, captures, key/.test(source))

  // A thinking seat shows elapsed seconds, and only a model gets the clock.
  check('the elapsed-seconds hook exists', /function useElapsedSeconds\(/.test(source))
  check('the clock is driven by a one-second interval',
    /setInterval\([\s\S]{0,200}?1000\)/.test(source))
  check('only a model gets the clock',
    /const thinking = isTurn && player\.kind !== 'human'/.test(source))
  check('the clock resets per turn', /useElapsedSeconds\(thinking, view\.id \+ ':' \+ view\.ply\)/.test(source))
  check('the clock is shown as a badge', /arena-badge-clock/.test(css) && /arena-badge-clock/.test(source))

  // Resigning takes two presses.
  check('resigning is confirmed first', /confirming === 'resign'/.test(source))
  check('the confirm is armed rather than fired',
    /onClick: \(\) => setConfirming\('resign'\)/.test(source))
  check('the confirm state is cleared when the match changes',
    /setConfirming\(null\)\s*\n\s*\}, \[view\.id\]\)/.test(source))
  check('the confirmed action is styled as danger', /\.arena-btn-danger \{/.test(css))
  // The single-click path must be gone.
  check('no unconfirmed resign handler is left',
    !/onClick: \(\) => onResign\(view\.id, sides\[0\]\)/.test(source))

  // Every new string must exist in both dictionaries.
  for (const key of ['resignConfirm', 'resignConfirmYes', 'resignConfirmNo', 'secondsShort']) {
    check(`${key} is translated`, new RegExp(`t\\('${key}'\\)`).test(source))
  }
}

// --- the game registry ------------------------------------------------------
// Adding a game must be a rules module plus a registry line, not an edit in five
// places. These pin the seams that make that true.
{
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const engine = readFileSync(new URL('../lib/engine.js', import.meta.url), 'utf8')
  const match = readFileSync(new URL('../lib/match.js', import.meta.url), 'utf8')
  const games = readFileSync(new URL('../lib/games.js', import.meta.url), 'utf8')
  const rules = readFileSync(new URL('../lib/rules/xiangqi.js', import.meta.url), 'utf8')
  const contract = readFileSync(new URL('../lib/rules/board.js', import.meta.url), 'utf8')

  // The registry is the single source of truth.
  check('the registry module exists', /export const GAMES\s*=/.test(games))
  check('it can resolve a rules module', /export function rulesFor\(/.test(games))
  check('it can answer whether a game exists', /export function hasGame\(/.test(games))
  check('it publishes a roster', /export function listGames\(/.test(games))

  // The Host reads the registry rather than one hard-coded module.
  check('the coordinator is built from the registry', /rulesById:\s*GAMES/.test(host))
  check('the state route publishes the roster', /games:\s*listGames\(\)/.test(host))
  check('an unknown game is refused', /!hasGame\(body\.gameId\)/.test(host))
  check('no literal rules map is left in the Host', !/rulesById:\s*\{\s*xiangqi:/.test(host))

  // The engine may not fall back to a named game: a persisted match could name one
  // this build no longer ships, and a named fallback would render the wrong board.
  check('the engine has no xiangqi fallback', !/rulesById\.xiangqi/.test(engine))
  check('the engine falls back through the registry instead',
    /fallbackRules\(\)/.test(engine) && /this\.defaultGameId/.test(engine))

  // Board shape travels with the snapshot, so the window never has to guess.
  check('the snapshot carries the geometry', /geometry:\s*rules\.geometry/.test(match))

  // The rules module declares its shape and satisfies the documented contract.
  check('the game declares its geometry', /export const geometry\s*=/.test(rules))
  for (const member of ['renderCompact', 'isInCheck']) {
    check(`the contract documents ${member}`,
      new RegExp(`\\\*.*${member}\\(`).test(contract), 'judge by the doc block')
  }

  // The form offers a game only when there is a choice, so a single-game install
  // keeps the exact form it had before the registry existed.
  check('the form takes a game roster', /function NewMatchForm\(\{[^}]*games/.test(source))
  check('the selector is conditional', /gameChoices\.length > 1/.test(source))
  check('the form no longer hard-codes the game', !/gameId: 'xiangqi'/.test(source))
  check('the request carries the chosen game', /\.\.\.\(gameId === undefined \? \{\} : \{ gameId \}\)/.test(source))
}

// --- the match list names each seat --------------------------------------
// The row used to print `players.map(p => p.name).join(' vs ')`. A human seat has
// no name -- the form never collects one -- so human-vs-human read as a bare "vs",
// and AI-vs-AI read as "Red AI vs Black AI", which restates the sides and tells
// you nothing about which models played.
{
  check('a seat label helper exists', /function seatLabel\(player, t\)/.test(source))
  check('the row no longer joins raw names',
    !/match\.players\.map\(\(player\) => player\.name\)\.join/.test(source))
  check('the row uses the label helper', /matchupTitle\(match, t\)/.test(source))

  const helpers = /function seatLabel\([\s\S]*?\n    \}/.exec(source)
  const body = helpers === null ? '' : helpers[0]
  // A person is named by role, because there is no name to show.
  check('a human seat says so', /player\?\.kind === 'human'\).*t\('human'\)/.test(body.replace(/\n\s*/g, ' ')), body.slice(0, 200))
  // The model tail is what identifies one AI match from another.
  check('an AI seat shows its model', /lastIndexOf\('\/'\)/.test(body))
  check('an AI seat with no model falls back to a role', /return t\('ai'\)/.test(body))
  // Generated names repeat the side, so they must not win over the model.
  check('the generated seat names are recognised', /DEFAULT_SEAT_NAMES = new Set\(\['Red AI', 'Black AI'\]\)/.test(source))
  check('a supplied name still wins', /name !== '' && !DEFAULT_SEAT_NAMES\.has\(name\)/.test(source))
  // Never empty, and never unbounded.
  check('a match with no seats falls back to its title', /players\.length === 0\) return/.test(
    /function matchupTitle\([\s\S]*?\n    \}/.exec(source)?.[0] ?? ''))
  check('labels are length-capped', /SEAT_LABEL_MAX/.test(source) && /shortenSeat\(/.test(source))
  check('the full names stay reachable', /title: \(Array\.isArray\(match\.players\)/.test(source))
}

// --- the seat card drops the generated name -------------------------------
// The coordinator names an unnamed AI seat "Red AI"/"Black AI", which restates the
// side and does it in English inside a Chinese window. The old guard only matched
// English side labels ('Red AI'.includes('红方') is false), so a Chinese build
// rendered "红方 · Red AI". A generated name is discarded now.
{
  const card = /function PlayerCard\([\s\S]*?const seatTitle = ([\s\S]*?)\n\s*: `\$\{sideLabel\} · \$\{rawName\}`/.exec(source)
  check('the card computes a title', card !== null)
  const expr = card === null ? '' : card[1]
  check('the card discards generated names',
    /DEFAULT_SEAT_NAMES\.has\(rawName\)/.test(expr), expr.slice(0, 200))
  check('the card still keeps a supplied name', /rawName\.includes\(sideLabel\)/.test(expr))
  check('the card names the side when there is nothing else', /rawName === ''/.test(expr))
  // The name is trimmed: a whitespace-only name must not become "红方 · ".
  check('the card trims the name', /player\.name\.trim\(\)/.test(source))
}

// --- the overlay wash shows the board through it --------------------------
// At .98 the board behind a panel was invisible, so the window read as blank while
// a panel was open.
{
  const overlay = /\n    \.arena-overlay \{([\s\S]*?)\n    \}/.exec(css)
  check('the overlay block exists', overlay !== null)
  const alpha = overlay === null ? [] : [...overlay[1].matchAll(/rgba\([^)]*?,\s*\.(\d+)\)/g)].map((m) => Number(`0.${m[1]}`))
  const max = Math.max(...alpha, 0)
  check('the wash is translucent enough to see the board', max > 0 && max <= 0.95, max)
  check('the wash is still dense enough to read', max >= 0.9, max)
}

// --- every dot the markup can ask for is styled ---------------------------
// The player card emitted `arena-dot-red` from the day it was written, but only
// `.arena-dot-black` was ever defined: the red seat wore an 8px transparent circle
// and its head row opened with a gap. Rather than pin the two names, this collects
// every literal that can follow `arena-dot-` in the bundle and requires a rule for
// each, so a new side or state cannot ship unstyled.
{
  const emitted = new Set()
  for (const m of source.matchAll(/arena-dot-\$\{([^`]*?)\}/g)) {
    const expr = m[1]
    for (const lit of expr.matchAll(/'([a-z][a-z0-9-]*)'/g)) {
      // A literal that is compared against, not produced, is an operand: the
      // status ternary mentions 'active' and 'finished' before choosing a class.
      const before = expr.slice(Math.max(0, lit.index - 12), lit.index)
      if (/[=!]==?\s*$/.test(before)) continue
      emitted.add(lit[1])
    }
  }
  check('the bundle names at least one dot', emitted.size > 0, [...emitted])

  const styled = new Set(
    [...css.matchAll(/\.arena-dot-([a-z][a-z0-9-]*)\s*\{/g)].map((m) => m[1]),
  )
  const missing = [...emitted].filter((name) => !styled.has(name))
  check('every dot the bundle can render has a style', missing.length === 0, missing)

  // The card's dot carries the side, so both sides must be present.
  check('the red seat has a dot', styled.has('red'))
  check('the black seat has a dot', styled.has('black'))
}

// --- move sounds -----------------------------------------------------------
// A landing is always heard; a capture and a check add a voice, and a check outranks
// a capture. The three outcomes must stay three outcomes: a fourth branch for
// "capture and check" would announce 吃 over the more important news.
//
// The audio is embedded in this bundle. A host route was tried first and failed in
// practice: the host module is read once at start-up while the bundle is re-read on
// every page load, so an install that lands after boot leaves a current client
// talking to a stale host, and the fetch 404s into silence.
{
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

  // Assets still ship, and stay small.
  for (const name of ['land', 'capture', 'check']) {
    let size = 0
    try { size = statSync(new URL(`../assets/sfx/${name}.mp3`, import.meta.url)).size } catch { size = 0 }
    check(`the ${name} sound ships`, size > 500, size)
    check(`the ${name} sound is small`, size < 20000, size)
  }

  // ...but the window does not fetch them over HTTP.
  const embedded = source.match(/data:audio\/mpeg;base64,[A-Za-z0-9+/=]+/g) ?? []
  check('all three sounds are embedded', embedded.length === 3, embedded.length)
  for (const payload of embedded) {
    check('an embedded sound is non-trivial', payload.length > 2000, payload.length)
  }
  check('the player reads the embedded payload', /const sources = SFX_DATA/.test(source))
  check('the window asks the host for no sound', !/api\/sfx/.test(source))
  check('the host serves no sound route', !/sfx/.test(host))

  // One of exactly three outcomes, with the check winning.
  check('the window warms the cache on first input', /moveSounds\.warm\(\)/.test(source))
  check('a check outranks a capture',
    /if \(checked\) moveSounds\.play\('check'\)\s*\n\s*else if \(captured\)/.test(source))
  check('a plain move still lands', /else moveSounds\.play\('land'\)/.test(source))
  check('the voice answers the knock',
    /SFX_DELAY = \{ capture: 150, check: 170 \}/.test(source))
  check('the voice sits under the knock',
    /SFX_GAIN = \{ land: 1, capture: 0\.70, check: 0\.78 \}/.test(source))

  // Replaying history must stay silent: the trigger is the ply, not the board.
  check('the trigger watches the ply', /useMoveSound\(view\)/.test(source))
  check('a different match is not a move', /previous\.id !== view\?\.id\) return/.test(source))

  // Settings persist per window.
  check('the preference is stored', /SOUND_KEY = 'dsh-arena\.sound\.v1'/.test(source))
  check('the settings panel is mounted', /h\(ArenaSoundSettings, \{ t \}\)/.test(source))
  check('the panel can preview', /moveSounds\.play\('check'\)/.test(source))
  check('volume is clamped', /Math\.min\(1, Math\.max\(0,/.test(source))
}

// --- a refused move is explained, not silently ignored ---------------------
// A move can be reachable by the piece and still illegal because it exposes the king.
// The window used to render only legal destinations and leave every other square
// disabled, so a correct rule looked like a broken one: the square was not marked, and
// a click on it produced nothing at all.
{
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const match = readFileSync(new URL('../lib/match.js', import.meta.url), 'utf8')
  const rules = readFileSync(new URL('../lib/rules/xiangqi.js', import.meta.url), 'utf8')
  const players = readFileSync(new URL('../lib/players.js', import.meta.url), 'utf8')
  const prompts = readFileSync(new URL('../lib/prompts.js', import.meta.url), 'utf8')

  // The rules expose the unfiltered moves and the coordinator publishes the difference.
  check('the rules module exposes pseudoMoves', /export function pseudoMoves\(/.test(rules))
  check('pseudoMoves is on the rules object', /^\s+pseudoMoves,/m.test(rules))
  check('legalMoves is still the filtered list',
    /return pseudoMoves\(state, blind\)\.filter\(/.test(rules))
  check('the snapshot carries the blocked moves', /blockedMoves: playable\.blocked/.test(match))
  check('a finished match sends no blocked moves',
    /if \(match\.status !== MATCH_STATUS\.active\) return \{ ui: \[\], blocked: \[\] \}/.test(match))

  // The model must not be offered the forbidden moves -- only the legal ones.
  check('the AI prompt does not read blocked moves', !/pseudoMoves|blockedMoves/.test(players))
  check('the AI prompt still reads legalMoves', /legalMoves/.test(players))
  check('the prompt composer does not read blocked moves', !/pseudoMoves|blockedMoves/.test(prompts))
  check('the host never forwards blocked moves to a seat', !/blockedMoves/.test(host))

  // The window marks the square, keeps it clickable, and answers the click.
  check('the board receives the blocked moves', /blockedMoves: view\.blockedMoves/.test(source))
  check('a forbidden square is marked', /isForbidden \? ' arena-cell-forbidden'/.test(source))
  check('a forbidden square stays clickable',
    /selected !== null && \(isTarget \|\| isForbidden\)\)/.test(source))
  check('a refused click is reported', /onRefused\(name\)/.test(source))
  check('the refused square flashes', /arena-cell-denied/.test(css))
  check('the message is shown', /t\('forbidHint'\)/.test(source))
  check('the wording is the one that was asked for', /forbidHint: '这一步会被将军'/.test(source))

  // While in check, marking every forbidden square would bury the few that matter.
  check('forbidden marks are hidden while in check',
    /inCheck === true \|\| !Array\.isArray\(blockedMoves\)\) return new Set\(\)/.test(source))
  check('being in check is announced', /t\('inCheckHint'\)/.test(source))
  check('the check notice is styled apart', /\.arena-notice-check \{/.test(css))
}

// --- DSH 0.3 surfaces ------------------------------------------------------
// Two APIs the bundle used were removed in DSH 0.3. Neither failed loudly: the route
// guard turned every request into a 403 because the method it probed for was gone, and
// the model catalogue would have thrown only when the window opened its form. These
// assertions pin the migration so the same two breaks cannot come back unnoticed.
{
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

  // Admission belongs to webServer.register (auth defaults to 'required').
  check('no route probes connection.requestRejection', !/requestRejection/.test(host.replace(/\/\*[\s\S]*?\*\//g, '')))
  check('connection is no longer injected', !/^\s+'connection',$/m.test(host))
  check('routes still register as exact or prefix',
    /kind: 'exact'|kind: 'prefix'/.test(host))

  // The catalogue moved to its own service.
  check('the catalogue is read from modelController', /ctx\.modelController\.catalog\(\)/.test(host))
  check('sessionController no longer offers a catalogue', !/sessionController\.modelCatalog/.test(host))
  check('modelController is injected', /^\s+'modelController',$/m.test(host))

  // A future major bump must be refused at load time rather than at runtime.
  // The 0.3 line stays supported: the host falls back to Workspace.path there.
  const dshRange = pkg.engines?.dsh ?? ''
  check('the bundle declares its DSH lines', typeof pkg.engines?.dsh === 'string', pkg.engines)
  check('the declaration names the running line', /\^0\.4\.0-rc\.1/.test(dshRange), dshRange)
  check('the declaration keeps the supported 0.3 line', /\^0\.3\.0-rc\.1/.test(dshRange), dshRange)
}

// --- DSH 0.4: a workspace's directory lives in its default environment -----
// DSH 0.4.0 removed Workspace.path: a workspace names a default environment, and
// `workspaceRegistry.environments.mainDirectory(id)` is where its directory now
// lives. Reading the old field yields undefined with no error, so the workspace
// picker would silently lose its path tooltip. The older field stays only as a
// fallback for pre-0.4 installs.
{
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  check('the main directory comes from the default environment',
    /environments\.mainDirectory\(workspace\.defaultEnvironmentId\)/.test(host))
  check('the workspace environment is reached through the registry',
    /workspaceRegistry\?\.environments/.test(host))
  check('the removed Workspace.path read is only a fallback',
    /typeof workspace\.path === 'string'/.test(host))
  check('a workspace with no readable environment gives no path',
    /return undefined\s*\n}/.test(host))
}

// --- the follow-default reasoning chip never collides ----------------------
// The first chip means "no effort sent, use the model's own default". It used to be
// labelled with the default's own name, which reads well until the default is one of
// the listed levels: the row then shows the same word twice and looks like a
// duplicated option. A provider that declares defaultEffort: "off" produced exactly
// that, so the chip now names its behaviour and shows the resolved level beside it.
{
  check('the follow-default chip is named for its behaviour',
    /effortDefaultNamed: '<\?>Default \(\{value\}\)'/.test(source)
    || /"effortDefaultNamed"/.test(source)
    || /effortDefaultNamed: 'Default \(\{value\}\)'/.test(source))
  check('it interpolates the resolved level',
    /t\('effortDefaultNamed'\)\.replace\('\{value\}'/.test(source))
  check('the resolved level is read separately from the label',
    /const resolvedDefault = option\.reasoning\?\.defaultEffort === undefined/.test(source))
  // It must not fall back to the raw effort name again.
  check('no path labels the chip with a bare effort name',
    !/defaultLabel = option\.reasoning\?\.defaultEffort === undefined\s*\n\s*\? t\('effortProviderDefault'\)\s*\n\s*: effortNameOf/.test(source))
  // The chip still sends nothing, so "follow the default" keeps its meaning.
  check('following the default still sends no effort',
    /effort === null \|\| chosen === null/.test(source))
}

// --- one counter, drawn one way -------------------------------------------
// The captured tray used to be its own styled box: a radius, a gradient, a shadow.
// Beside the board's carved discs it read as a different kind of object. Both now
// render the same markup, so the two cannot drift apart again.
{
  check('counters come from one helper', /function renderCounter\(side, type, extraClass/.test(source))
  // The board draws through it, including the hover and check states as classes.
  check('the board uses the shared counter',
    /renderCounter\(\s*\n\s*occupant\.s,\s*\n\s*occupant\.t,/.test(source))
  check('the board still passes its state classes',
    /hover === name \? 'arena-piece-hover' : ''/.test(source) && /kingInCheck \? 'arena-piece-check' : ''/.test(source))
  // The tray does too, and sizes the counter rather than faking one.
  check('the tray uses the shared counter', /renderCounter\(piece\.s, piece\.t\)/.test(source))
  check('the tray no longer paints its own chip',
    !/\.arena-tray-piece \{[^}]*border-radius/.test(css), null)
  check('the tray no longer paints its own gradient',
    !/\.arena-tray-piece \{[^}]*radial-gradient/.test(css), null)
  check('the tray chip is sized by the shared counter',
    /\.arena-tray-piece \.arena-piece \{[^}]*width: 100%/.test(css))
  // Only the board's SVG may draw a piece glyph; a raw glyph node in the tray would
  // mean a second, divergent rendering path.
  check('the tray renders no raw glyph', !/GLYPHS\[piece\.t\]/.test(source))
}

// --- seat sessions are retired, and titled apart --------------------------
// A seat is a real conversation in the user's workspace. Left alone after a match it
// becomes one of a row of identically named entries that never go away, which reads
// as if the user's own conversations had been renamed. Every terminal path retires
// them, and each title carries its match id so no two match.
{
  const engine = readFileSync(new URL('../lib/engine.js', import.meta.url), 'utf8')
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

  // The coordinator asks the adapter on every way a match can stop moving.
  check('the engine retires seats', /async retirePlayers\(match, reason\)/.test(engine))
  check('abort retires', /await this\.retirePlayers\(match, 'aborted'\)/.test(engine))
  check('a finished match retires', /await this\.retirePlayers\(match, 'finished'\)/.test(engine))
  check('resigning retires', /await this\.retirePlayers\(match, 'resigned'\)/.test(engine))
  check('forgetting retires', /await this\.retirePlayers\(match, 'forgotten'\)/.test(engine))
  // A cleanup failure must never change the match outcome.
  check('a retirement failure is contained', /catch \(error\) \{\s*\n\s*this\.host\.announce\?\.\(/.test(engine))

  // The Host archives rather than deletes: there is no delete, and the transcript
  // stays restorable.
  check('the host archives seat sessions', /archiveSession\(sessionId, \{ stopActivity: true \}\)/.test(host))
  check('only AI seats are retired', /if \(player\.kind !== 'ai'\) continue/.test(host))
  check('an archival failure is not fatal', /could not archive the \$\{player\.side\} seat session/.test(host))
  check('the host never deletes a session', !/deleteSession|\.removeSession\(/.test(host))

  // Titles carry the match id so repeated matches stay distinguishable.
  check('the seat title includes the match id', /seatSessionTitle\(playerName, matchId\)/.test(host))
  check('the title joins name and match id',
    /`\$\{name\} \u00b7 \$\{matchId\}`/.test(host))
  // The seat NAME must not change: it feeds the persona prompt and the card.
  check('the seat name stays a bare side label', /title: seatSessionTitle\(playerName, matchId\)/.test(host))

  // Opening a retired seat restores it first, so the click never leads nowhere.
  check('a reopen route exists', /reopen: `\$\{API_PREFIX\}\/reopen`/.test(host))
  check('reopening unarchives', /workspaceRegistry\.unarchiveSession\(sessionId\)/.test(host))
  check('the window asks before opening', /api\(ROUTES\.reopen, \{ method: 'POST', body: \{ sessionId \} \}\)/.test(source))
}

// --- seat retirement is the user's choice ----------------------------------
// Nobody may decide for the user that a finished match's conversation should leave
// the sidebar. The default is to leave it alone; archiving is opt-in, stored in the
// Host settings document so it follows the profile rather than one browser. There is
// no delete: the Host has no such call, and losing a transcript is never a default.
{
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const settings = readFileSync(new URL('../lib/settings.js', import.meta.url), 'utf8')
  const engine = readFileSync(new URL('../lib/engine.js', import.meta.url), 'utf8')

  check('the choice has exactly two values',
    /RETIREMENT_CHOICES = \['keep', 'archive'\]/.test(settings))
  check('an unset or unknown value means keep',
    /return raw === 'archive' \? 'archive' : 'keep'/.test(settings))
  check('the document persists the choice', /retirement: this\.retirement/.test(settings))
  check('there is no delete option', !/delete/.test(/RETIREMENT_CHOICES = \[[^\]]*\]/.exec(settings)?.[0] ?? ''))

  // Retirement is gated on the stored choice, not on the match ending.
  check('retirement is gated by the choice',
    /getRetirement\(\) !== 'archive'\) return/.test(host))
  check('every terminal path still goes through the hook',
    /retirePlayers\(match, 'aborted'\)/.test(engine)
    && /retirePlayers\(match, 'finished'\)/.test(engine)
    && /retirePlayers\(match, 'resigned'\)/.test(engine)
    && /retirePlayers\(match, 'forgotten'\)/.test(engine))

  // The window offers the choice and reads it from the Host.
  check('the choice has a route', /retirement: `\$\{API_PREFIX\}\/retirement`/.test(host))
  check('the choice is validated on write',
    /RETIREMENT_CHOICES\.includes\(requested\)/.test(host))
  check('the panel exists', /function ArenaRetirementSettings\(/.test(source))
  check('the panel is mounted', /h\(ArenaRetirementSettings, \{ t \}\)/.test(source))
  check('the panel reads the stored value', /api\(ROUTES\.retirement, \{\}, t\)/.test(source))
  check('the panel writes the choice',
    /body: \{ retirement: value \}/.test(source))
  check('the copy says nothing is deleted', /不会删除/.test(source))

  // The removed clean-up must not linger anywhere.
  check('no clean-up route remains', !/\/cleanup/.test(host))
  check('no clean-up panel remains', !/ArenaCleanupSettings/.test(source))
  check('no title-based sweeping remains', !/scanSeatSessions|readSessionTitle/.test(host))
}

// --- the turn timeout is a policy -----------------------------------------
// A stalled seat must not decide a match by itself, but the limit and the response are
// the user's: 0 disables the clock, and a timeout can wait, forfeit, or retry.
{
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const settings = readFileSync(new URL('../lib/settings.js', import.meta.url), 'utf8')
  const engine = readFileSync(new URL('../lib/engine.js', import.meta.url), 'utf8')

  check('the timeout has three documented actions',
    /TIMEOUT_ACTIONS = \['wait', 'forfeit', 'retry'\]/.test(settings))
  check('ten minutes is the default', /DEFAULT_TIMEOUT_MS = 10 \* 60 \* 1000/.test(settings))
  check('zero means no limit', /if \(!Number\.isFinite\(value\) \|\| value <= 0\) return 0/.test(settings))
  check('the document persists the policy',
    /timeoutMs: this\.timeoutMs/.test(settings) && /retryCount: this\.retryCount/.test(settings))

  // The host arms the timer only when a limit exists, and reports why it fired.
  check('no limit arms no timer',
    /const timeoutMs = promptSettings\.getTimeout\(\)\.timeoutMs\s*\n\s*if \(timeoutMs > 0\)/.test(host))
  check('a timeout is reported to the coordinator',
    /finish\(\{ moved: false, timedOut: true \}\)/.test(host))
  check('the policy is read per turn',
    /timeoutPolicy: \(\) => promptSettings\.getTimeout\(\)/.test(host))

  // The coordinator applies it.
  check('the engine reads the limit', /timeoutLimit\(\)/.test(engine))
  check('forfeit ends the match', /async forfeitOnTimeout\(match, side\)/.test(engine))
  check('the result reason is timeout', /match\.result = \{ winner, reason: 'timeout' \}/.test(engine))
  check('retry is bounded by a surviving budget',
    /this\.turnRetries\.get\(state\.key\)/.test(engine))
  check('a move clears the retry budget', /this\.turnRetries\.delete\(state\.key\)/.test(engine))
  check('wait marks the seat and keeps the match',
    /participant\.lastError = 'timeout'/.test(engine))
  // Retiring the seats obeys the separate retirement choice.
  check('a timeout forfeit retires per the other setting',
    /await this\.retirePlayers\(match, 'timeout'\)/.test(engine))

  // The panel exposes the limit, the action and the retry count.
  check('the panel exists', /function ArenaTimeoutSettings\(/.test(source))
  check('the panel is mounted', /h\(ArenaTimeoutSettings, \{ t \}\)/.test(source))
  check('the panel reads the policy', /api\(ROUTES\.timeout, \{\}, t\)/.test(source))
  check('the panel writes the policy',
    /api\(ROUTES\.timeout, \{\s*\n\s*method: 'POST'/.test(source))
  check('the retry count is only active for retry',
    /disabled: draft\.action !== 'retry'/.test(source))
  check('the copy explains that zero means no limit', /不限制/.test(source))
}

// --- the settings page matches the host's own rows -------------------------
// Rows are the shape the host uses everywhere else: title and description on the left,
// controls right-aligned on the same line, one hairline between rows. A panel that
// stacked would read as a different page than the settings above it.
{
  check('rows share one geometry',
    /\.arena-setting, \.arena-setting-panel \{[^}]*justify-content: space-between/.test(css))
  check('rows are spaced like the host page',
    /\.arena-setting, \.arena-setting-panel \{[^}]*padding: 20px 0/.test(css))
  check('a row falls back to stacking when narrow',
    /@media \(max-width: 760px\) \{[^}]*flex-direction: column/.test(css))

  // Controls wrap as a unit, so a label moves to the next line instead of being
  // squeezed into a column two characters wide.
  check('panel controls wrap as a unit',
    /\.arena-setting-controls \{[^}]*flex-wrap: wrap/.test(css)
    && /\.arena-setting-controls \{[^}]*justify-content: flex-end/.test(css))
  check('a field label never wraps', /\.arena-timeout-field \{[^}]*white-space: nowrap/.test(css))

  // The selected segment is the raised one, not a filled accent.
  check('the selected segment is raised',
    /\.arena-setting-choice\.isSelected \{[^}]*box-shadow/.test(css))

  // Settings inputs must not inherit the form's fill-the-column width.
  check('settings inputs have their own class',
    /\.arena-setting-input \{[^}]*width: auto/.test(css))
  check('the settings input is not the form input',
    !/className: 'arena-input arena-timeout-number'/.test(source))

  // The status slot keeps its own space and only its visibility changes, so a save
  // confirmation cannot move the controls that were just clicked.

  // The retry field stays in the row and is only disabled, because hiding it would
  // resize the row whenever the action changed.
  check('the retry field is always present',
    /disabled: draft\.action !== 'retry'/.test(source))
  // The per-action explanation lives in a tooltip rather than an extra line of copy.
  check('action hints are tooltips', /title: entry\.hint/.test(source))
  check('no hint line rema', !/arena-setting-hint/.test(source))

  // No save confirmation anywhere: the description says the change applies at once,
  // which is read before the choice rather than after it.
  check('no save confirmation element', !/arena-setting-status/.test(source))
  check('no save confirmation copy',
    !/Saved\b/.test(source) || !/presetSaved|timeoutSaved|retirementSaved/.test(source))
  // The description leaves the controls room to sit on one line.
  check('the copy column is capped', /\.arena-setting-copy \{[^}]*max-width: 54%/.test(css))
  // The preset chooser is a row like every other setting.
  check('the preset chooser is a row',
    /className: 'arena-setting-panel'[\s\S]{0,240}presetTitle/.test(source))
  check('the preset chooser has no stack class', !/arena-setting-stack` \}/.test(source))

  // A boolean is a switch, like every other toggle on the host's settings pages.
  check('the sound toggle is a switch', /role: 'switch'/.test(source))
  check('the switch reports its state',
    /'aria-checked': prefs\.enabled/.test(source))
  check('the switch is a pill', /\.arena-switch \{[^}]*border-radius: 999px/.test(css))
  check('the knob slides', /\.arena-switch\.isOn \.arena-switch-knob \{[^}]*translateX/.test(css))
  check('the old sound button is gone',
    !/aria-pressed': prefs\.enabled/.test(source))

  check('both panels are rows',
    /className: 'arena-setting-panel'[\s\S]{0,240}timeoutTitle/.test(source)
    && /className: 'arena-setting-panel'[\s\S]{0,240}retirementTitle/.test(source))
  check('no stale panel class remains', !/arena-cleanup-panel/.test(source))
}

// --- a notice never moves the board ----------------------------------------
// The check banner and the refused-move hint used to be siblings of the board, so
// showing one shortened the column and pushed the board down -- and the board moved
// differently in each mode. They are overlays now: the board occupies the same place
// whether or not anything is being said, which is also what keeps every mode aligned.
{
  check('the notice floats', /\.arena-notice \{[^}]*position: absolute/.test(css))
  check('the notice cannot block a move',
    /\.arena-notice \{[^}]*pointer-events: none/.test(css))
  check('the notice is not a layout child of the column',
    !/className: 'arena-board-col' \},\s*\n\s*notice,/.test(source))
  check('the notice renders inside the board stage',
    /notice,\s*\n\s*resultOverlay,/.test(source))
  // It sits under the result and match-list overlays, above the pieces.
  const z = /\.arena-notice \{[^}]*z-index: (\d+)/.exec(css)
  check('the notice has its own layer', z !== null && Number(z[1]) < 40, z?.[1])
}

// --- a preset added later still gets a label -------------------------------
// The chooser used to translate four hard-coded ids and fall back to the raw id for
// anything else, so a new preset appeared as "chat". The roster is the authority now,
// with a readable form of the id as the last resort, so no code change is needed when
// DSH or the user adds a preset.
{
  check('one helper resolves preset labels', /function presetLabel\(preset, t\)/.test(source))
  check('an id can be made readable', /function readablePresetId\(id\)/.test(source))
  // The roster's own name wins when it says more than the id.
  check('the roster name wins',
    /if \(name !== '' && name !== preset\?\.id\) return name/.test(source))
  // The built-in table is a fallback, not the mechanism.
  check('the built-in names are only a fallback',
    /const key = PRESET_LABELS\[preset\?\.id\]/.test(source))
  check('an unknown id falls back to a readable form',
    /return readablePresetId\(preset\?\.id\)/.test(source))
  // The old expression, which returned the bare id, must be gone.
  check('no bare-id fallback remains',
    !/label: PRESET_LABELS\[preset\.id\] === undefined/.test(source))
  // Formatting is mechanical: it must split on separators rather than keep them.
  check('the pretty form splits on separators', source.includes('split(/[-_.\\s]+/)'))
}

// --- a check is announced once, in words that fit either side --------------
// The line used to stay up for as long as the check held, which reads as a stuck
// control: the card already carries a permanent badge. It also said 你的帅, but 帅 is
// Red's king -- Black's is 将 -- so the wording was wrong for one of the two players.
{
  check('the check notice is transient',
    /setTimeout\(\(\) => setCheckNotice\(false\), 2600\)/.test(source))
  check('the check notice re-arms on the transition',
    /const was = myCheckRef\.current[\s\S]{0,400}if \(was\) return undefined/.test(source))
  check('the witness is kept across renders', /const myCheckRef = useRef\(false\)/.test(source))
  // Neutral wording: naming a king piece would be wrong for one side.
  check('the copy names no king piece', /inCheckHint: '你正被将军'/.test(source))
  check('no side-specific wording survives', !/你的帅|你的将/.test(source))
  // A refused click is still the more immediate message.
  check('a refused click outranks the check notice',
    /const notice = refused !== 0/.test(source))
}

// --- boxes that combine a width with insets --------------------------------
// Nothing in this sheet resets box-sizing globally, so any rule that sets a width
// and then adds padding or a border must say border-box itself. The match row did
// not, and the scroll box clipped the right edge -- the row's border and the
// remove control on it.
{
  const row = /\n    \.arena-row \{([\s\S]*?)\n    \}/.exec(css)
  check('the match row is border-box',
    row !== null && /box-sizing:\s*border-box/.test(row[1]), row === null ? null : row[1].slice(0, 160))
  const card = /\n    \.arena-matches-card \{([\s\S]*?)\n    \}/.exec(css)
  check('the match card is border-box',
    card !== null && /box-sizing:\s*border-box/.test(card[1]))
  const select = /\n    \.arena-select, \.arena-input \{([\s\S]*?)\n    \}/.exec(css)
  check('the select is border-box',
    select !== null && /box-sizing:\s*border-box/.test(select[1]))
  // A list must never scroll sideways; that is what hides the clipped edge.
  check('the match list scrolls vertically only',
    /\.arena-rows \{[^}]*overflow-x:\s*hidden/.test(css))
}

// --- immersive mode must not relocate the window ----------------------------
// Fullscreen lays the panel out with left:0; right:0, so its measured rect is the
// whole viewport. The effect that clamps the windowed position against that rect
// collapsed both axes to their minimums, and exiting fullscreen then restored a
// panel sitting in the top-left corner no matter where it had been.
{
  const effectAt = source.indexOf('reclampIntoView(panelRef.current')
  check('the window clamp is wired', effectAt > 0)
  check('fullscreen spans the viewport', /\.arena-panel-fs \{[\s\S]{0,2500}?left: 0; right: 0/.test(source))
  const guard = /useLayoutEffect\(\(\) => \{([\s\S]*?)const repair = \(\) => reclampIntoView/.exec(source)
  check('the clamp effect is found', guard !== null)
  if (guard !== null) {
    check('the clamp is skipped while fullscreen',
      /if \(fullscreen\) return/.test(guard[1]), guard[1].slice(0, 160))
  }
  // The windowed position must survive the toggle, so no handler may recentre on
  // entering or leaving immersive mode.
  const toggleAt = source.indexOf('const toggleFullscreen = useCallback(')
  check('toggling fullscreen is found', toggleAt > 0)
  const toggleBody = source.slice(toggleAt, toggleAt + 400)
  check('toggling does not recentre', !/recentre|setPosition/.test(toggleBody), toggleBody)
}

// --- the prompt editor talks to the Host, not to the page root --------------
// The client builds URLs relative to the app's base path, so a literal
// "/prompts" resolved against the origin and 404'd while the route lived under
// /dsh-arena/api. Every call must go through the relative ROUTES table.
{
  const literalCalls = (source.match(/api\('\//g) ?? []).length
  check('no API call escapes the base path', literalCalls === 0, `${literalCalls} absolute path(s)`)
  for (const key of ['prompts', 'promptsReset', 'promptsPreview']) {
    check(`ROUTES.${key} is declared`, new RegExp(`${key}: 'dsh-arena/api/`).test(source))
  }
  check('the prompt editor uses ROUTES.prompts', /api\(ROUTES\.prompts,/.test(source))
  check('the reset action uses ROUTES.promptsReset', /api\(ROUTES\.promptsReset,/.test(source))
  check('the preview action uses ROUTES.promptsPreview', /api\(ROUTES\.promptsPreview,/.test(source))
  // The Host must publish the same paths.
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  for (const key of ['prompts', 'promptsReset', 'promptsPreview']) {
    check(`the Host registers ${key}`, new RegExp(`${key}: ` + '`\\$\\{API_PREFIX\\}/').test(host))
  }
}

// --- each seat picks its own player, and the form mirrors the board -------
// The new-match form used to open with three "modes" (human vs AI, AI vs AI, human vs
// human). That picker could not express an arbitrary pairing -- AI on Black, human on
// Red was simply unreachable -- and it only restated what the two seat choices already
// say. Each seat now chooses for itself, and the form lists Black first because the
// board draws Black at the top.
{
  check('the mode picker is gone', !/chooseMode/.test(source))
  check('the old three-way labels are gone', !/vsAi|aiVsAi|humanVsHuman/.test(source))
  check('each seat offers AI or human', /kindAi: 'AI'/.test(source) && /kindHuman:/.test(source))
  check('one helper renders a seat', /const seatField = \(side, kind/.test(source))
  check('the black seat is rendered before the red one',
    source.indexOf("seatField('black'") > 0
    && source.indexOf("seatField('black'") < source.indexOf("seatField('red'"))
  check('the old per-seat blocks are gone', !/redIsAi \? h\(React\.Fragment/.test(source))
  check('a seat being human hides its model picker', /kind === 'ai' \? h\(React\.Fragment/.test(source))
  // Both copies of the dictionary describe the new choice.
  check('the human choice is translated', /kindHuman: '人类'/.test(source))
}

// --- no empty screen: the form is what an empty arena shows -----------------
// With no match selected the panel used to draw a message and a 新对局 button, while
// the title bar already carried a 新对局 button that did the same thing. Now the form
// takes that place; cancelling with nothing behind it closes the panel.
{
  check('the empty state is gone', !/emptyState/.test(source))
  check('the old no-matches copy is gone', !/noMatches/.test(source))
  check('a panel with no matches shows the form',
    /creating \|\| matches\.length === 0/.test(source))
  check('cancelling with no match closes the panel',
    /matches\.length === 0\) ARENA_STORE\.set\(false\)/.test(source))
  check('the form loads its lists on open',
    /if \(!visible \|\| loading \|\| matches\.length > 0\) return\s*\n\s*void openCatalogOnce\(\)/.test(source))
  check('the title-bar button still opens the form',
    /className: 'arena-bar-btn arena-bar-primary'/.test(source))
}

// --- a seat is told the match is over before its tools vanish ---------------
// The opponent resigning while an AI was thinking used to dispose the seat's move
// tool mid-turn: the model's next call became an unknown-tool error, and nothing
// said the match was already over. Now the seat is interrupted with the outcome,
// its tools stay armed until the turn settles, and a late call explains the result.
{
  const engine = readFileSync(new URL('../lib/engine.js', import.meta.url), 'utf8')
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const players = readFileSync(new URL('../lib/players.js', import.meta.url), 'utf8')

  check('a settled match settles its seats', /async endMatchSeats\(match, ending\)/.test(engine))
  check('every terminal path settles the seats',
    (engine.match(/await this\.endMatchSeats\(/g) ?? []).length === 4, (engine.match(/await this\.endMatchSeats\(/g) ?? []).length)
  check('the host can interrupt a thinking seat', /async interruptTurn\(match, ending\)/.test(host))
  check('interrupting cancels the turn', /ctx\.sessionController\.cancel\(\{ sessionId \}\)/.test(host))
  check('and says what happened', /seatEndNotice\(ending, promptSettings\.get\(\)\.lang\)/.test(host))
  check('the notice is in both languages',
    /认输/.test(host) && /match is over/.test(host))
  check('tools stay armed until the turn settles',
    /if \(match\.status !== MATCH_STATUS\.active\) this\.disposeTools\(match\.id\)/.test(engine))
  check('a late move is told the match is over', /matchOverText\(match\)/.test(players))
  check('the over text names the result',
    /The match is over: \$\{describeResult\(match\.result\)\}/.test(players))
}

if (failures > 0) {
  console.log(`${checks - failures}/${checks} layout checks passed`)
  console.log('layout check FAILED')
  process.exitCode = 1
} else {
  console.log(`${checks}/${checks} layout checks passed`)
}
