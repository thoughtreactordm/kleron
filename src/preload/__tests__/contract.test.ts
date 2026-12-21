// @vitest-environment node
//
// Preload contract tests (WS47-1, spec-codebase-hardening D10). The compiler
// already ties each side to src/shared/ipc/contract.ts: main registers through
// `handleIpc`/`onIpcMessage`/`handleSyncIpc`, and the preload domains call
// `invokeIpc`/`sendIpc`/`onIpc`/`sendSyncIpc`. These tests check what types
// can't: every contract channel is registered in main exactly once and reached
// from `window.api`, each method forwards its arguments onto the wire, and
// each method hands main's result back unchanged.
import path from 'path'
import ts from 'typescript'
import { beforeAll, describe, expect, it, vi } from 'vitest'

type Listener = (event: unknown, ...args: unknown[]) => void
interface WireCall {
  kind: 'invoke' | 'send' | 'sendSync' | 'on'
  channel: string
  args: unknown[]
}

const h = vi.hoisted(() => ({
  calls: [] as WireCall[],
  listeners: new Map<string, Set<Listener>>(),
  /** What the fake main resolves an invoke with; reset per call. */
  reply: undefined as unknown
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  webUtils: { getPathForFile: () => '' },
  ipcRenderer: {
    invoke: (channel: string, ...args: unknown[]) => {
      h.calls.push({ kind: 'invoke', channel, args })
      return Promise.resolve(h.reply)
    },
    send: (channel: string, ...args: unknown[]) => {
      h.calls.push({ kind: 'send', channel, args })
    },
    sendSync: (channel: string, ...args: unknown[]) => {
      h.calls.push({ kind: 'sendSync', channel, args })
      if (channel === 'platform:windowsBuild') return 0
      if (channel === 'window:glassBacking') return { seeThrough: false, support: 'unsupported' }
      return false
    },
    on: (channel: string, listener: Listener) => {
      h.calls.push({ kind: 'on', channel, args: [] })
      if (!h.listeners.has(channel)) h.listeners.set(channel, new Set())
      h.listeners.get(channel)!.add(listener)
    },
    removeListener: (channel: string, listener: Listener) => {
      h.listeners.get(channel)?.delete(listener)
    }
  }
}))

const ROOT = path.resolve(__dirname, '../../..')
const CONTRACT = path.join(ROOT, 'src/shared/ipc/contract.ts')

/** Map name → channels, read from the contract's interfaces. */
function contractChannels(program: ts.Program): Record<string, Set<string>> {
  const sf = program.getSourceFile(CONTRACT)!
  const out: Record<string, Set<string>> = {}
  for (const st of sf.statements) {
    if (!ts.isInterfaceDeclaration(st) || !/^Ipc\w+Map$/.test(st.name.text)) continue
    out[st.name.text] = new Set(
      st.members.map((m) => (m.name && ts.isStringLiteral(m.name) ? m.name.text : '?'))
    )
  }
  return out
}

/** Every channel main registers through the typed wrappers, by wrapper. */
function mainRegistrations(program: ts.Program): Record<string, string[]> {
  const checker = program.getTypeChecker()
  const out: Record<string, string[]> = { handleIpc: [], onIpcMessage: [], handleSyncIpc: [] }
  const mainDir = path.join(ROOT, 'src/main') + path.sep
  for (const sf of program.getSourceFiles()) {
    if (!path.normalize(sf.fileName).startsWith(mainDir) || sf.fileName.includes('__tests__'))
      continue
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text in out) {
        const t = checker.getTypeAtLocation(n.arguments[0])
        out[n.expression.text].push(t.isStringLiteral() ? t.value : `<non-literal ${sf.fileName}>`)
      }
      n.forEachChild(visit)
    }
    visit(sf)
  }
  return out
}

let maps: Record<string, Set<string>>
let registered: Record<string, string[]>
let api: Record<string, unknown>

beforeAll(async () => {
  const cfg = ts.getParsedCommandLineOfConfigFile(
    path.join(ROOT, 'tsconfig.node.json'),
    { composite: false, noEmit: true },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }
  )!
  const program = ts.createProgram(cfg.fileNames, cfg.options)
  maps = contractChannels(program)
  registered = mainRegistrations(program)
  await import('../index')
  api = (globalThis as unknown as { window: { api: Record<string, unknown> } }).window.api
}, 60_000)

const duplicates = (list: string[]): string[] => list.filter((c, i) => list.indexOf(c) !== i)

describe('main registers every contract channel', () => {
  it.each([
    ['IpcInvokeMap', 'handleIpc'],
    ['IpcSendMap', 'onIpcMessage'],
    ['IpcSendSyncMap', 'handleSyncIpc']
  ])('%s ↔ %s, exactly once each', (map, wrapper) => {
    const list = registered[wrapper]
    expect(duplicates(list)).toEqual([])
    expect([...new Set(list)].sort()).toEqual([...maps[map]].sort())
  })
})

/** A sentinel per argument, so forwarding can be traced through reshaping. */
const sentinel = (method: string, i: number): { sentinel: string } => ({
  sentinel: `${method}#${i}`
})

/** True when `needle` appears anywhere inside `hay` (args are often wrapped). */
function contains(hay: unknown, needle: unknown): boolean {
  if (hay === needle) return true
  if (hay && typeof hay === 'object')
    return Object.values(hay as Record<string, unknown>).some((v) => contains(v, needle))
  return false
}

// Methods that deliberately reshape an argument instead of passing it on.
const RESHAPES_ARGS: Record<string, string> = {
  antigravityListModels: 'coerces `force` to a boolean',
  museListModels: 'coerces `force` to a boolean',
  httpAgenticListModels: 'turns `force` into `{ force: true } | undefined`',
  kiroListModels: 'turns `force` into `{ force: true } | undefined`'
}
// Methods whose resolved value is main's reply reshaped (or checked) on purpose.
const RESHAPES_RESULT: Record<string, string> = {
  lspRequest: 'narrows the union result by `kind` (same value)'
}

describe('window.api forwards onto the wire', () => {
  const methods = (): string[] =>
    Object.keys(api).filter((k) => typeof api[k] === 'function' && k !== 'pathForFile')

  it('reaches every invoke, send and event channel in the contract', async () => {
    h.calls.length = 0
    for (const name of methods()) {
      const fn = api[name] as (...a: unknown[]) => unknown
      const args = name.startsWith('on')
        ? [() => {}]
        : Array.from({ length: fn.length }, (_, i) => sentinel(name, i))
      h.reply = 'reply'
      const r = fn(...args)
      if (r instanceof Promise) await r.catch(() => {}) // expected: some reject on a fake reply
    }
    const seen = (kind: WireCall['kind']): string[] =>
      [...new Set(h.calls.filter((c) => c.kind === kind).map((c) => c.channel))].sort()
    expect(seen('invoke')).toEqual([...maps.IpcInvokeMap].sort())
    expect(seen('send')).toEqual([...maps.IpcSendMap].sort())
    expect(seen('on')).toEqual([...maps.IpcEventMap].sort())
  })

  it('passes each argument through to main', async () => {
    const dropped: string[] = []
    for (const name of methods()) {
      if (name.startsWith('on') || name in RESHAPES_ARGS) continue
      const fn = api[name] as (...a: unknown[]) => unknown
      const args = Array.from({ length: fn.length }, (_, i) => sentinel(name, i))
      h.calls.length = 0
      h.reply = 'reply'
      const r = fn(...args)
      if (r instanceof Promise) await r.catch(() => {}) // expected: some reject on a fake reply
      const wire = h.calls.filter((c) => c.kind !== 'on').flatMap((c) => c.args)
      args.forEach((a, i) => {
        if (!contains(wire, a)) dropped.push(`${name} arg ${i}`)
      })
    }
    expect(dropped).toEqual([])
  })

  it("resolves with main's reply unchanged", async () => {
    const changed: string[] = []
    for (const name of methods()) {
      if (name.startsWith('on') || name in RESHAPES_RESULT) continue
      const fn = api[name] as (...a: unknown[]) => unknown
      h.calls.length = 0
      const reply = { reply: name }
      h.reply = reply
      const r = fn(...Array.from({ length: fn.length }, (_, i) => sentinel(name, i)))
      if (!(r instanceof Promise) || !h.calls.some((c) => c.kind === 'invoke')) continue
      if ((await r) !== reply) changed.push(name)
    }
    expect(changed).toEqual([])
  })

  it('delivers event payloads to the callback and unsubscribes', () => {
    const broken: string[] = []
    for (const name of methods().filter((k) => /^on[A-Z]/.test(k))) {
      h.calls.length = 0
      const before = (channel: string): number => h.listeners.get(channel)?.size ?? 0
      const got: unknown[][] = []
      const off = (api[name] as (cb: (...a: unknown[]) => void) => () => void)((...a) =>
        got.push(a)
      )
      const channel = h.calls.find((c) => c.kind === 'on')?.channel
      if (!channel) {
        broken.push(`${name}: never subscribed`)
        continue
      }
      const subscribed = before(channel)
      const payload = { payload: name }
      for (const l of h.listeners.get(channel) ?? []) l({}, payload)
      if (!got.some((a) => contains(a, payload))) broken.push(`${name}: payload not delivered`)
      off()
      if (before(channel) !== subscribed - 1) broken.push(`${name}: listener kept`)
    }
    expect(broken).toEqual([])
  })
})
