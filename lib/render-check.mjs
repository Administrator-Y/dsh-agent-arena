/** Offline render harness: evaluate client.js with a stub React and walk the tree. */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync('C:/Users/YANG/Documents/dshplugin/dsh-arena/client.js', 'utf8')

let captured
const win = {
  __ModuleLoader__: { load(config) { captured = config } },
  localStorage: { getItem: () => null, setItem: () => {} },
  innerWidth: 3200,
  innerHeight: 2000,
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
}

const player = (side, name, id) => ({
  side, kind: 'ai', name, sessionId: id,
  model: { provider: 'commandcode-goat-autosync', model: 'deepseek/deepseek-v4.1-flash' },
  status: 'idle', lastError: null, inCheck: false,
})

const board = new Array(90).fill(null)
board[3 * 9 + 3] = { s: 'red', t: 'K' }
board[9 * 9 + 4] = { s: 'black', t: 'K' }

function makeMatch(history) {
  return {
    id: 'm1',
    gameId: 'xiangqi',
    gameTitle: { en: 'Chinese chess', zh: '中国象棋' },
    status: 'finished',
    turn: 'black',
    ply: history.length,
    board,
    startBoard: board,
    history,
    players: [player('red', 'Red AI', 's1'), player('black', 'Black AI', 's2')],
    result: { winner: 'black', reason: 'resign' },
    legalMoves: [],
    lastError: null,
    createdAt: 1,
    updatedAt: 2,
  }
}

const LEGACY = makeMatch([
  // Pre-upgrade shape: notation only. This is what killed the overlay.
  { seq: 1, side: 'red', text: 'b2e2', at: 1 },
  { seq: 2, side: 'black', text: 'b7e7', at: 2 },
])
const MODERN = makeMatch([
  { seq: 1, side: 'red', text: 'b2e2', from: 'b2', to: 'e2', captured: null, at: 1 },
  { seq: 2, side: 'black', text: 'b7e7', from: 'b7', to: 'e7', captured: { s: 'red', t: 'C' }, at: 2 },
])

/** Load client.js and return its registration for one match payload. */
function loadClient(match) {
  let registration = null
  const hooks = {
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}] },
    useEffect() {},
    useMemo(fn) { return fn() },
    useCallback(fn) { return fn },
    useRef(init) { return { current: init === undefined ? null : init } },
  }
  const React = {
    createElement: (type, props, ...kids) => ({
      type,
      props: { ...(props ?? {}), children: kids.length > 0 ? kids : undefined },
    }),
    Fragment: 'Fragment',
    useState: hooks.useState,
    useEffect: hooks.useEffect,
    useMemo: hooks.useMemo,
    useCallback: hooks.useCallback,
    useRef: hooks.useRef,
  }
  const sandbox = {
    window: win,
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    JSON, Math, Date, URL, Object, Array, String, Number, Boolean, Error, Set, Map, Promise,
    document: { baseURI: 'http://x/', addEventListener: () => {} },
    navigator: {},
    fetch: async () => ({
      ok: true,
      json: async () => ({ ok: true, matches: [match], games: [{ id: 'xiangqi', title: match.gameTitle }] }),
    }),
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  // `react-dom` is a real seed-table module (17 shipped bundles require it). The
  // harness stands in for it: a portal's children are walked inline so the tree
  // still validates, and createPortal returns them directly.
  const ReactDOM = {
    createPortal: (children) => children,
    version: '19.0.0',
  }
  const mod = captured.factory((spec) => {
    if (spec === 'react') return React
    if (spec === 'react-dom') return ReactDOM
    throw new Error(`unexpected require ${spec}`)
  })
  let component
  const ctx = {
    effect: (fn) => { try { return fn() } catch { return () => {} } },
    locale: { register: () => () => {}, bind: () => () => '' },
    slots: { inject: (_k, cb) => cb(), register: (_o, c) => { component = c; return () => {} } },
    uiWorkspace: { openSession: () => {} },
    get: () => undefined,
  }
  mod.apply(ctx)
  registration = component
  return registration
}

/** Walk the stub tree, invoking each component body and recording failures. */
function renderTree(component, t) {
  const seen = []
  const problems = []
  const outer = component({ t })
  const visit = (node, depth) => {
    if (node === null || node === undefined || depth > 80) return
    if (Array.isArray(node)) {
      for (const child of node) visit(child, depth + 1)
      return
    }
    if (typeof node !== 'object') return
    if (typeof node.type === 'function') {
      const name = node.type.name || 'anon'
      seen.push(name)
      let rendered
      try {
        rendered = node.type(node.props)
      } catch (error) {
        problems.push(`${name}: ${error.message}`)
        return
      }
      visit(rendered, depth + 1)
      return
    }
    visit(node.props?.children, depth + 1)
  }
  visit(outer, 0)
  return { seen, problems }
}

let failed = false
for (const [label, match] of [['legacy history', LEGACY], ['modern history', MODERN]]) {
  const component = loadClient(match)
  const { seen, problems } = renderTree(component, (key) => key)
  // The overlay starts closed, so it must render NOTHING. A throw here is still
  // a failure: it would mean the closed path itself is broken.
  // `seen` includes the overlay component itself; anything beyond it means the
  // closed state rendered a panel it should not have.
  const extra = seen.filter((name) => name !== 'ArenaWindow')
  const closedClean = extra.length === 0 && problems.length === 0
  if (!closedClean) failed = true
  console.log(`${closedClean ? 'PASS' : 'FAIL'} ${label}: renders nothing while closed (extra=[${extra.join(', ')}])`)
  for (const problem of problems) console.log(`     throw -> ${problem}`)
}

if (failed) {
  console.log('render check FAILED')
  process.exitCode = 1
} else {
  console.log('render check passed')
}
