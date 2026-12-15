/**
 * New-match form selection regression.
 *
 * The form reads two lists that arrive asynchronously: models and workspaces.
 * Capturing either in a `useState` initializer freezes the value from the first
 * render — an empty string — and the field then silently sends a stale choice.
 * That shipped: picking a workspace and pressing Start used the *previous*
 * workspace unless the user happened to change the mode afterwards.
 *
 * This drives the real `NewMatchForm` from the bundle with a hook runtime that
 * preserves slots across renders, then simulates the real sequence: render
 * without data, render with data, pick, re-render, Start.
 */

import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let failures = 0
let checks = 0
/** @param {string} label @param {boolean} ok @param {unknown} [detail] */
function check(label, ok, detail) {
  checks += 1
  if (ok) return
  failures += 1
  console.log(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

/**
 * Minimal hook runtime with React's slot semantics: one slot per hook call,
 * consumed in the same order on every render, setters schedule a re-render.
 */
/** Compare two dependency arrays. */
function sameDeps(left, right) {
  if (left === undefined || right === undefined) return left === right
  if (left.length !== right.length) return false
  return left.every((value, index) => Object.is(value, right[index]))
}

function createRuntime() {
  const slots = []
  let cursor = 0
  let depth = 0
  let effects = []

  const React = {
    Fragment: 'Fragment',
    createElement: (type, props, ...kids) => ({
      type,
      props: { ...(props ?? {}), children: kids.length > 0 ? kids : undefined },
    }),
    useState(initial) {
      const index = cursor
      cursor += 1
      if (slots[index] === undefined) {
        slots[index] = { value: typeof initial === 'function' ? initial() : initial, set: null }
      }
      const slot = slots[index]
      slot.set = (next) => {
        const value = typeof next === 'function' ? next(slot.value) : next
        if (Object.is(value, slot.value)) return
        slot.value = value
        // A real render happens later; tests re-render explicitly.
      }
      return [slot.value, slot.set]
    },
    useEffect(effect) { cursor += 1; effects.push(effect) },
    useMemo(factory, deps) {
      const index = cursor
      cursor += 1
      const previous = slots[index]?.value
      if (previous !== undefined && sameDeps(previous.deps, deps)) return previous.value
      const value = factory()
      slots[index] = { value: { value, deps } }
      return value
    },
    useCallback(fn, deps) {
      const index = cursor
      cursor += 1
      const previous = slots[index]?.value
      // React returns the SAME function identity until a dependency changes, so
      // a stale closure is a real bug this stub must reproduce.
      if (previous !== undefined && sameDeps(previous.deps, deps)) return previous.fn
      slots[index] = { value: { fn, deps } }
      return fn
    },
    useRef(initial) {
      const index = cursor
      cursor += 1
      if (slots[index] === undefined) slots[index] = { value: { current: initial ?? null } }
      return slots[index].value
    },
  }

  return {
    React,
    /** Render one component function with the shared slot store. */
    render(component, props) {
      cursor = 0
      depth += 1
      let tree
      try {
        tree = component(props)
      } finally {
        depth -= 1
      }
      const pending = effects
      effects = []
      for (const effect of pending) effect()
      return tree
    },
  }
}

/* -------------------------------------------------------------------------- */
/* Load the form out of the bundle                                            */
/* -------------------------------------------------------------------------- */

// `EffortRow` is rendered by the form, so the harness needs its real source too.
const effortStart = source.indexOf('function EffortRow(')
const effortEnd = source.indexOf('function NewMatchForm(')
check('EffortRow is present in the bundle', effortStart > 0 && effortEnd > effortStart)
const effortSource = effortStart > 0 && effortEnd > effortStart
  ? source.slice(effortStart, effortEnd)
  : ''

const start = source.indexOf('function NewMatchForm(')
const end = source.indexOf('/** Read a model option safely. */')
check('NewMatchForm is present in the bundle', start > 0 && end > start)
const formSource = source.slice(start, end)

// Re-implement the bundle's own helpers so the form behaves identically.
const modelOptions = (value) => {
  if (value === null || value === undefined || !Array.isArray(value.groups)) return []
  const options = []
  for (const group of value.groups) {
    for (const entry of group.models ?? []) {
      options.push({
        provider: group.id,
        model: entry.id,
        label: `${group.name} · ${entry.name}`,
        reasoning: entry.reasoning ?? null,
      })
    }
  }
  return options
}
const preferredModelIndex = (options, value) => {
  if (options.length === 0) return 0
  const wanted = value?.default ?? null
  if (wanted !== null && wanted !== undefined) {
    const index = options.findIndex(
      (option) => option.provider === wanted.provider && option.model === wanted.model,
    )
    if (index >= 0) return index
  }
  return 0
}
const pick = (options, index) => {
  const option = options[index] ?? options[0]
  return option === undefined
    ? { provider: '', model: '' }
    : { provider: option.provider, model: option.model }
}

const runtime = createRuntime()
const h = (type, config, ...kids) => ({
  type,
  props: { ...(config ?? {}), children: kids.length > 0 ? kids : undefined },
})

// eslint-disable-next-line no-new-func
// The form now remembers the workspace choice in localStorage. Back it with a
// map so the test can assert persistence too.
const remembered = new Map()
const readRememberedWorkspace = () => (remembered.has('id') ? remembered.get('id') : null)
const rememberWorkspace = (id) => {
  if (typeof id === 'string' && id !== '') remembered.set('id', id)
}

// The bundle's own effort helpers, re-implemented identically.
const effortChoicesOf = (option) => {
  const reasoning = option?.reasoning ?? null
  if (reasoning === null || !Array.isArray(reasoning.efforts)) return []
  return reasoning.efforts.map((effort) => ({ id: effort.id, name: effort.name ?? effort.id }))
}
const effortNameOf = (option, effortId) => {
  if (effortId === undefined || effortId === null) return null
  const found = effortChoicesOf(option).find((effort) => effort.id === effortId)
  return found === undefined ? effortId : found.name
}

// The form calls `EffortRow`, so it must exist as its own value.
const EffortRow = effortSource === ''
  ? () => null
  : new Function(
    'h', 'React', 'effortChoicesOf', 'effortNameOf',
    `${effortSource}\nreturn EffortRow`,
  )(h, runtime.React, effortChoicesOf, effortNameOf)

const NewMatchForm = new Function(
  'h', 'React', 'useState', 'useEffect', 'useMemo', 'useCallback',
  'modelOptions', 'preferredModelIndex', 'pick', 'api', 'ROUTES',
  'readRememberedWorkspace', 'rememberWorkspace',
  'effortChoicesOf', 'effortNameOf', 'EffortRow',
  // Only the form body is compiled here; `EffortRow` arrives as a parameter so
  // the form resolves it from this argument list.
  `${formSource}\nreturn NewMatchForm`,
)(
  h, runtime.React,
  runtime.React.useState, runtime.React.useEffect, runtime.React.useMemo, runtime.React.useCallback,
  modelOptions, preferredModelIndex, pick, async () => ({ ok: true }), {},
  readRememberedWorkspace, rememberWorkspace,
  effortChoicesOf, effortNameOf,
  EffortRow,
)

/* -------------------------------------------------------------------------- */
/* Fixtures and tree helpers                                                  */
/* -------------------------------------------------------------------------- */

const catalog = {
  default: { provider: 'provider-a', model: 'm0' },
  groups: [{
    id: 'provider-a',
    name: 'Provider A',
    models: [{ id: 'm0', name: 'Model 0' }, { id: 'm1', name: 'Model 1' }],
  }],
  failures: [],
  routableProviders: ['provider-a'],
}
const workspaces = {
  items: [
    { id: 'ws-1', title: 'Recent', path: 'C:/recent' },
    { id: 'ws-2', title: 'Older', path: 'C:/older' },
  ],
  defaultId: 'ws-1',
}

/** Collect every element of one tag type. */
function findAll(node, tag, out = [], depth = 0) {
  if (node === null || node === undefined || depth > 60) return out
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, tag, out, depth + 1)
    return out
  }
  if (typeof node !== 'object') return out
  if (node.type === tag) out.push(node)
  findAll(node.props?.children, tag, out, depth + 1)
  return out
}

/** The primary action button (Start). */
function startButton(tree) {
  return findAll(tree, 'button').find((button) => String(button.props?.className ?? '').includes('arena-btn-primary'))
}

const created = []
const baseProps = {
  catalog,
  workspaces,
  t: (key) => key,
  onCancel: () => {},
  onCreate: async (request) => { created.push(request) },
}
/** Render the form with overrides. */
function render(overrides = {}) {
  return runtime.render((props) => NewMatchForm(props), { ...baseProps, ...overrides })
}

/* -------------------------------------------------------------------------- */
/* 1. Before the lists arrive nothing is selectable                          */
/* -------------------------------------------------------------------------- */

let tree = render({ catalog: null, workspaces: null })
// Default mode is human vs AI, so the red model select and the workspace select
// both render, but with no data there are no options to choose from.
const emptySelects = findAll(tree, 'select')
check('selects render but carry no options before data',
  emptySelects.every((select) => findAll(select, 'option').length === 0),
  emptySelects.map((select) => findAll(select, 'option').length))

/* -------------------------------------------------------------------------- */
/* 2. Data arrives: the defaults must be correct without any user action      */
/* -------------------------------------------------------------------------- */

tree = render()
const selects = findAll(tree, 'select')
// Both seats are AI by default: Black's model select, Red's model select, then the
// workspace select.
check('three selects render in the default mode', selects.length === 3, selects.length)

const workspaceSelect = selects.at(-1)
check('the workspace field defaults to the most recent workspace',
  workspaceSelect?.props?.value === 'ws-1', workspaceSelect?.props?.value)

await startButton(tree)?.props.onClick()
check('Start sends the default workspace (not an empty string)',
  created.at(-1)?.workspaceId === 'ws-1', created.at(-1))

/* -------------------------------------------------------------------------- */
/* 3. An explicit pick is what gets sent — across a re-render                 */
/* -------------------------------------------------------------------------- */

tree = render()
findAll(tree, 'select').at(-1)?.props?.onChange({ target: { value: 'ws-2' } })
// Re-render exactly as React would after the state update.
tree = render()
const afterPick = findAll(tree, 'select').at(-1)
check('the workspace pick survives a re-render', afterPick?.props?.value === 'ws-2', afterPick?.props?.value)

await startButton(tree)?.props.onClick()
check('Start sends the picked workspace, not the default',
  created.at(-1)?.workspaceId === 'ws-2', created.at(-1))

/* -------------------------------------------------------------------------- */
/* 4. The same for model selection and for a mode change                      */
/* -------------------------------------------------------------------------- */

tree = render()
// Black's model select comes first in the form, so Red's is the second one.
findAll(tree, 'select')[1]?.props?.onChange({ target: { value: '1' } })
tree = render()
check('the model pick survives a re-render',
  findAll(tree, 'select')[1]?.props?.value === 1, findAll(tree, 'select')[1]?.props?.value)

await startButton(tree)?.props.onClick()
check('Start sends the picked model',
  created.at(-1)?.red?.model?.model === 'm1', created.at(-1)?.red)

// Each seat chooses for itself whether a person or an agent sits there. There is no
// global mode any more: the old picker could not express an arbitrary pairing.
tree = render()
const kindTabs = findAll(tree, 'button').filter((button) => button.props?.onClick !== undefined
  && String(button.props?.className ?? '').includes('arena-tab')
  && /^kind(Ai|Human)$/.test(String(button.props?.children ?? '')))
check('each seat offers an AI and a Human', kindTabs.length === 4,
  kindTabs.map((button) => button.props.children))
const kindState = kindTabs.map((button) => `${button.props.children}:${button.props['aria-checked']}`)
check('the default pairing is AI against AI',
  JSON.stringify(kindState) === JSON.stringify(['kindAi:true', 'kindHuman:false', 'kindAi:true', 'kindHuman:false']),
  kindState)
// The labels follow the board: Black first, Red second.
const seatLabels = findAll(tree, 'span')
  .filter((node) => node.props?.className === 'arena-label')
  .map((node) => String(node.props?.children ?? ''))
check('Black is listed above Red, as on the board',
  seatLabels.includes('chooseBlack') && seatLabels.includes('chooseRed')
  && seatLabels.indexOf('chooseBlack') < seatLabels.indexOf('chooseRed'),
  seatLabels.slice(0, 4))

// With both seats AI by default, handing one seat to a person must drop that seat's
// model picker and keep the workspace choice.
const blackHumanTab = kindTabs.find((button) => String(button.props?.children ?? '') === 'kindHuman')
check('the black seat can be given to a human', blackHumanTab !== undefined)
blackHumanTab?.props?.onClick()
tree = render()
check('a human seat drops its model picker',
  findAll(tree, 'select').length === 2, findAll(tree, 'select').length)
const afterMode = findAll(tree, 'select').at(-1)
check('changing a seat keeps the workspace pick',
  afterMode?.props?.value === 'ws-2', afterMode?.props?.value)
await startButton(tree)?.props?.onClick()
check('Start still sends the picked workspace after the seat change',
  created.at(-1)?.workspaceId === 'ws-2', created.at(-1))
check('the request pairs an AI Red with a human Black',
  created.at(-1)?.red?.kind === 'ai' && created.at(-1)?.black?.kind === 'human', created.at(-1))

// Back to the default pairing so the later sections see the usual form.
const blackAiAgain = findAll(tree, 'button').find((button) => String(button.props?.children ?? '') === 'kindAi'
  && String(button.props?.className ?? '').includes('arena-tab'))
blackAiAgain?.props?.onClick()
tree = render()
check('the pairing returns to AI against AI',
  findAll(tree, 'select').length === 3, findAll(tree, 'select').length)

// Both seats as people: no model picker and no workspace at all -- the pairing the old
// "Human vs Human" mode used to be the only way to reach.
{
  const humanRuntime = createRuntime()
  const createdHuman = []
  const HumanForm = new Function(
    'h', 'React', 'useState', 'useEffect', 'useMemo', 'useCallback',
    'modelOptions', 'preferredModelIndex', 'pick', 'api', 'ROUTES',
    'readRememberedWorkspace', 'rememberWorkspace',
    'effortChoicesOf', 'effortNameOf', 'EffortRow',
    `${formSource}\nreturn NewMatchForm`,
  )(
    h, humanRuntime.React,
    humanRuntime.React.useState, humanRuntime.React.useEffect, humanRuntime.React.useMemo, humanRuntime.React.useCallback,
    modelOptions, preferredModelIndex, pick, async () => ({ ok: true }), {},
    readRememberedWorkspace, rememberWorkspace,
    effortChoicesOf, effortNameOf,
    EffortRow,
  )
  const props = {
    catalog, workspaces, t: (key) => key, onCancel: () => {},
    onCreate: async (request) => { createdHuman.push(request) },
  }
  let tree = humanRuntime.render((p) => HumanForm(p), props)
  const humanTabs = findAll(tree, 'button').filter((button) => String(button.props?.children ?? '') === 'kindHuman'
    && String(button.props?.className ?? '').includes('arena-tab'))
  // Black is listed first, so the first Human tab belongs to Black and the second to Red.
  check('both seats offer a Human tab', humanTabs.length === 2, humanTabs.length)
  humanTabs[0]?.props?.onClick()
  humanTabs[1]?.props?.onClick()
  tree = humanRuntime.render((p) => HumanForm(p), props)
  check('two people need no model picker and no workspace',
    findAll(tree, 'select').length === 0, findAll(tree, 'select').length)
  await startButton(tree)?.props?.onClick()
  check('two humans are sent as two human seats',
    createdHuman.at(-1)?.red?.kind === 'human' && createdHuman.at(-1)?.black?.kind === 'human',
    createdHuman.at(-1))
  check('two humans send no workspace', createdHuman.at(-1)?.workspaceId === undefined,
    createdHuman.at(-1)?.workspaceId)
}


/* -------------------------------------------------------------------------- */
/* 5. A stale pick that is no longer offered falls back to the default        */
/* -------------------------------------------------------------------------- */

const shrunken = { items: [workspaces.items[1]], defaultId: 'ws-2' }
tree = render({ workspaces: shrunken })
const shrunkSelect = findAll(tree, 'select').at(-1)
check('a pick outside the offered list falls back to the default',
  shrunkSelect?.props?.value === 'ws-2', shrunkSelect?.props?.value)

/* -------------------------------------------------------------------------- */
/* 6. The remembered choice wins over the server's default                    */
/* -------------------------------------------------------------------------- */

// Creating a match bumps the chosen workspace's `updatedAt`, so a default
// derived from recency reinforces itself and ignores what the user picked. The
// remembered value must outrank it.
check('the pick was written to storage', remembered.get('id') === 'ws-2', remembered.get('id'))

// A fresh form instance (as when the window is reopened) starts from storage.
const freshRuntime = createRuntime()
const FreshForm = new Function(
  'h', 'React', 'useState', 'useEffect', 'useMemo', 'useCallback',
  'modelOptions', 'preferredModelIndex', 'pick', 'api', 'ROUTES',
  'readRememberedWorkspace', 'rememberWorkspace',
  'effortChoicesOf', 'effortNameOf', 'EffortRow',
  `${formSource}\nreturn NewMatchForm`,
)(
  h, freshRuntime.React,
  freshRuntime.React.useState, freshRuntime.React.useEffect, freshRuntime.React.useMemo, freshRuntime.React.useCallback,
  modelOptions, preferredModelIndex, pick, async () => ({ ok: true }), {},
  readRememberedWorkspace, rememberWorkspace,
  effortChoicesOf, effortNameOf,
  EffortRow,
)
const freshTree = freshRuntime.render(
  (props) => FreshForm(props),
  // The server says ws-1 is the default; the remembered pick must still win.
  { catalog, workspaces, t: (key) => key, onCancel: () => {}, onCreate: async () => {} },
)
const freshSelect = findAll(freshTree, 'select').at(-1)
check('a reopened form restores the remembered workspace',
  freshSelect?.props?.value === 'ws-2', freshSelect?.props?.value)

/* -------------------------------------------------------------------------- */
/* 6b. Reasoning level selection                                              */
/* -------------------------------------------------------------------------- */

// A model that offers levels shows the chooser; one that does not shows nothing.
// Leaving the first chip selected must send no `reasoningEffort` at all, so an
// untouched form behaves exactly as it did before the control existed.
{
  const withReasoning = {
    default: { provider: 'provider-a', model: 'm0' },
    groups: [{
      id: 'provider-a',
      name: 'Provider A',
      models: [
        { id: 'm0', name: 'Model 0', reasoning: { defaultEffort: 'medium', efforts: [
          { id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' },
        ] } },
        { id: 'm1', name: 'Model 1' },
      ],
    }],
    failures: [],
    routableProviders: ['provider-a'],
  }
  const created = []
  const levelRuntime = createRuntime()
  const LevelForm = new Function(
    'h', 'React', 'useState', 'useEffect', 'useMemo', 'useCallback',
    'modelOptions', 'preferredModelIndex', 'pick', 'api', 'ROUTES',
    'readRememberedWorkspace', 'rememberWorkspace',
    'effortChoicesOf', 'effortNameOf', 'EffortRow',
    `${formSource}\nreturn NewMatchForm`,
  )(
    h, levelRuntime.React,
    levelRuntime.React.useState, levelRuntime.React.useEffect, levelRuntime.React.useMemo, levelRuntime.React.useCallback,
    modelOptions, preferredModelIndex, pick, async () => ({ ok: true }), {},
    readRememberedWorkspace, rememberWorkspace,
    effortChoicesOf, effortNameOf,
    EffortRow,
  )

  const props = {
    catalog: withReasoning,
    workspaces,
    t: (key) => key,
    onCancel: () => {},
    onCreate: async (request) => { created.push(request) },
  }
  let tree = levelRuntime.render((p) => LevelForm(p), props)
  // The harness renders only the root component; a nested component node keeps
  // its function as `type` until invoked. Expand every one so the chips inside
  // become real elements.
  const expand = (node, depth = 0) => {
    if (node === null || node === undefined || depth > 60) return node
    if (Array.isArray(node)) return node.map((child) => expand(child, depth + 1))
    if (typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      const inner = node.type(node.props)
      return expand(inner, depth + 1)
    }
    return { type: node.type, props: { ...node.props, children: expand(node.props?.children, depth + 1) } }
  }
  tree = expand(tree)

  // The harness wraps children in an array; flatten for label comparison.
  const labelOf = (node) => (Array.isArray(node.props.children)
    ? node.props.children.join('')
    : String(node.props.children ?? ''))
  const buttons = findAll(tree, 'button').map(labelOf)
  // Two AI seats, each with a follow-default chip plus the three offered levels.
  check('the level chooser renders its chips',
    buttons.includes('Low') && buttons.includes('High'), buttons)
  // The fixture's model declares defaultEffort 'medium', which is also a listed
  // level. The follow-default chip must still be distinguishable from that level:
  // naming it after the default made the row show 'Medium' twice, as if the same
  // option were offered twice.
  check('the follow-default chip is not labelled with a level name',
    buttons.filter((label) => label === 'Medium').length === 1, buttons)
  // The default mode is human-vs-ai, so exactly one seat shows the row.
  check('the follow-default chip is present',
    buttons.filter((label) => label === 'effortDefaultNamed').length === 1, buttons)

  // Pick "High" on the red seat, then start.
  const levelButton = (root, label) => findAll(root, 'button')
    .find((node) => labelOf(node) === label)
  const highButton = levelButton(tree, 'High')
  check('the High chip exists', highButton !== undefined)
  check('a level chip is clickable', highButton !== undefined)
  highButton.props.onClick()

  const after = expand(levelRuntime.render((p) => LevelForm(p), props))
  const start = startButton(after)
  check('a Start button exists', start !== undefined)
  await start.props.onClick()

  const request = created.at(-1)
  check('the chosen level reaches the request',
    request?.red?.model?.reasoningEffort === 'high', request?.red?.model)
  // The untouched black seat keeps the provider's own default.
  check('the untouched seat sends no level',
    request?.black?.model?.reasoningEffort === undefined, request?.black?.model)
}

/* -------------------------------------------------------------------------- */
/* 7. Static guard: submit's dependency array must cover what it reads          */
/* -------------------------------------------------------------------------- */

// A useCallback with an incomplete dependency array keeps a stale closure, so a
// later state change never reaches the request. That shipped: the workspace pick
// was sent as the old default.
const submitAt = source.indexOf('const submit = useCallback(')
const submitDeps = /\}, \[([^\]]+)\]\)/.exec(source.slice(submitAt, submitAt + 2400))
check('submit declares a dependency array', submitDeps !== null)
if (submitDeps !== null) {
  const declared = submitDeps[1].split(',').map((part) => part.trim()).filter(Boolean)
  const body = source.slice(submitAt, submitAt + submitDeps.index)
  // Values the callback reads that React must treat as dependencies.
  const readable = ['workspaceId', 'needsWorkspace', 'redIsAi', 'blackIsAi', 'options', 'redPick', 'blackPick', 'redEffort', 'blackEffort', 'onCreate']
  const missing = readable.filter((name) => body.includes(name) && !declared.includes(name))
  check('submit depends on every value it reads', missing.length === 0, missing)
}

if (failures > 0) {
  console.log(`${checks - failures}/${checks} form checks passed`)
  console.log('form selection check FAILED')
  process.exitCode = 1
} else {
  console.log(`${checks}/${checks} form checks passed`)
}
