// The widget authoring kit (WS3-21) keeps three copies of the SDK's shape: the
// real SDK (widgetSdk.ts), its types (kleron-widget.d.ts, the source of truth
// agents read) and the mock host (@kleron/widget-testing). These tests fail
// when one of them gains or loses a member the others don't have.

import { describe, expect, it } from 'vitest'
import * as path from 'path'
import ts from 'typescript'
import { widgetSdkSource } from '../widgetSdk'
import { createMockHost } from '../../../../../packages/widget-testing/src/index'

const D_TS = path.resolve(__dirname, '../../../../../packages/widget-testing/kleron-widget.d.ts')

/** Nested objects whose members count as part of the API. */
const NAMESPACES = new Set([
  'fs',
  'settings',
  'model',
  'panel',
  'usage',
  'chat',
  'delegate',
  'backend'
])

/** `widgetId`, `fs.read`, `model.query`, ...: every member, one level into the namespaces. */
function members(obj: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const [key, value] of Object.entries(obj)) {
    out.push(key)
    if (NAMESPACES.has(key) && value && typeof value === 'object') {
      for (const sub of Object.keys(value)) out.push(`${key}.${sub}`)
    }
  }
  return out.sort()
}

interface Booted {
  kleron: Record<string, unknown>
  printed: unknown[][]
}

/** Run the generated SDK against a stub window, document, parent and console. */
function bootSdk(apiVersion: number, devMode: boolean): Booted {
  const printed: unknown[][] = []
  const root = {
    style: { colorScheme: '', setProperty: () => {}, removeProperty: () => {} },
    classList: { toggle: () => {} }
  }
  const win: Record<string, unknown> = { addEventListener: () => {} }
  const stubConsole = {
    log: (...args: unknown[]) => void printed.push(['log', ...args]),
    info: (...args: unknown[]) => void printed.push(['info', ...args]),
    warn: (...args: unknown[]) => void printed.push(['warn', ...args]),
    error: (...args: unknown[]) => void printed.push(['error', ...args]),
    debug: (...args: unknown[]) => void printed.push(['debug', ...args])
  }
  new Function(
    'window',
    'document',
    'parent',
    'console',
    widgetSdkSource('demo', 'http://localhost:5173', 'dark', apiVersion, devMode)
  )(win, { documentElement: root }, { postMessage: () => {} }, stubConsole)
  return { kleron: win.kleron as Record<string, unknown>, printed: printed }
}

describe('the mock host matches the real SDK', () => {
  it.each([
    [1, false],
    [1, true],
    [2, false],
    [2, true],
    [3, false],
    [3, true]
  ])('apiVersion %i, dev mode %s', (apiVersion, devMode) => {
    const real = bootSdk(apiVersion, devMode).kleron
    const mock = createMockHost({ apiVersion: apiVersion as 1 | 2 | 3, devMode }).kleron
    expect(members(mock as unknown as Record<string, unknown>)).toEqual(members(real))
  })
})

describe('kleron-widget.d.ts matches the real SDK', () => {
  // Compile a probe that names every member of the booted SDK as an object
  // literal typed `Record<keyof Sdk, true>`: a member the types lack is an
  // excess property, a member only the types have is a missing one.
  function diagnostics(probe: string): string[] {
    const probePath = path.join(path.dirname(D_TS), '__probe__.ts')
    const options: ts.CompilerOptions = {
      strict: true,
      noEmit: true,
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
      types: []
    }
    const host = ts.createCompilerHost(options)
    const read = host.readFile.bind(host)
    host.readFile = (file) => (path.resolve(file) === probePath ? probe : read(file))
    const exists = host.fileExists.bind(host)
    host.fileExists = (file) => path.resolve(file) === probePath || exists(file)
    const program = ts.createProgram([D_TS, probePath], options, host)
    return ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
  }

  function probeFor(typeName: string, keys: string[]): string {
    return `const probe: Record<keyof ${typeName}, true> = { ${keys.map((k) => `${JSON.stringify(k)}: true`).join(', ')} }\nexport {}`
  }

  // Each call to diagnostics() creates a fresh TypeScript program; these two
  // tests run several probes and sit near Vitest's 5s default under CI load.
  it('declares exactly the v2 SDK members', { timeout: 30_000 }, () => {
    const { kleron } = bootSdk(2, true)
    const top = Object.keys(kleron)
    expect(diagnostics(probeFor('KleronWidget.SdkV2', top))).toEqual([])
    const model = Object.keys(kleron.model as object)
    expect(diagnostics(probeFor('KleronWidget.Model', model))).toEqual([])
    const panel = Object.keys(kleron.panel as object)
    expect(diagnostics(probeFor('KleronWidget.Panel', panel))).toEqual([])
    const fs = Object.keys(kleron.fs as object)
    expect(diagnostics(probeFor("KleronWidget.Sdk['fs']", fs))).toEqual([])
  })

  it('declares exactly the v3 SDK members', { timeout: 30_000 }, () => {
    const { kleron } = bootSdk(3, true)
    const top = Object.keys(kleron)
    expect(diagnostics(probeFor('KleronWidget.SdkV3', top))).toEqual([])
    const usage = Object.keys(kleron.usage as object)
    expect(diagnostics(probeFor('KleronWidget.Usage', usage))).toEqual([])
    const chat = Object.keys(kleron.chat as object)
    expect(diagnostics(probeFor('KleronWidget.Chat', chat))).toEqual([])
    const delegate = Object.keys(kleron.delegate as object)
    expect(diagnostics(probeFor('KleronWidget.Delegate', delegate))).toEqual([])
    const backend = Object.keys(kleron.backend as object)
    expect(diagnostics(probeFor('KleronWidget.Backend', backend))).toEqual([])
  })

  it('type-checks a v2/v3 widget written against it', () => {
    const widget = `
      kleron.setData({ count: 0 })
      kleron.onTheme(({ colorMode, vars }) => { void colorMode; void vars['--ui-bg'] })
      kleron.onCommand('refresh-pulse', (cmd) => { void cmd.toLowerCase() })
      async function load(): Promise<void> {
        const page = await kleron.model.query<{ title: string; status: string }>({ typeId: 'kleron.card', limit: 20 })
        for (const r of page.records) kleron.log(r.ref.recordId, r.data.title.toUpperCase(), r.data.status)
        const off = kleron.model.subscribe('kleron.card', (changes) => changes.forEach((c) => void c.recordIds))
        off()
        await kleron.select({ typeId: 'kleron.card', recordId: 'x' })
        kleron.panel.onParams((p) => void p.view)
        kleron.onSpace((s) => void s?.name)
        const files = await window.kleron.fs.list()
        if (files.truncated) kleron.log('cut short')

        // v3 capabilities
        const claude = await kleron.usage.get('claude')
        if (claude?.available) kleron.log(claude.windows.length)
        const allUsage = await kleron.usage.getAll()
        void allUsage.openai?.planName

        const { jobId } = await kleron.delegate.run({
          prompt: 'Summarize',
          taskClass: 'read-digest',
          maxTier: 'cheap',
          timeoutSeconds: 30
        })
        const statusList = await kleron.delegate.status(jobId)
        void statusList[0]?.status
        const result = await kleron.delegate.await(jobId)
        if (result.success) {
          await kleron.chat.draft({
            prompt: result.result,
            contextCards: [{ title: 'Digest', summary: 'Summary', content: result.result }]
          })
        }
        await kleron.delegate.cancel(jobId)

        const backendStatus = await kleron.backend.status()
        void backendStatus.state
        const offStatus = kleron.backend.onStatus((s) => void s.error)
        const offEvt = kleron.backend.onEvent('pulse:heartbeat', (payload) => void payload)
        const reply = await kleron.backend.call<{ ok: boolean }>('pulse.snapshot', { space: 'main' }, 5000)
        void reply.ok
        offStatus()
        offEvt()
      }
      void load()
      export {}
    `
    expect(diagnostics(widget)).toEqual([])
  })
})

describe('dev mode in the real SDK', () => {
  it('makes kleron.log print, with objects as JSON', () => {
    const { kleron, printed } = bootSdk(2, true)
    ;(kleron.log as (...a: unknown[]) => void)('rows', { a: 1 }, [2])
    expect(printed).toEqual([['log', 'rows', '{"a":1}', '[2]']])
    expect(kleron.devMode).toBe(true)
  })

  it('formats objects passed straight to the console', () => {
    const printed: unknown[][] = []
    const win: Record<string, unknown> = { addEventListener: () => {} }
    const stub = {
      log: () => {},
      info: () => {},
      warn: (...a: unknown[]) => void printed.push(a),
      error: () => {},
      debug: () => {}
    }
    new Function(
      'window',
      'document',
      'parent',
      'console',
      widgetSdkSource('demo', 'http://localhost:5173', 'dark', 1, true) +
        ';console.warn({ b: 2 }, undefined)'
    )(
      win,
      { documentElement: { style: { setProperty: () => {} }, classList: { toggle: () => {} } } },
      { postMessage: () => {} },
      stub
    )
    expect(printed).toEqual([['{"b":2}', 'undefined']])
  })

  it('leaves kleron.log a no-op and the console alone outside dev mode', () => {
    const { kleron, printed } = bootSdk(2, false)
    ;(kleron.log as (...a: unknown[]) => void)('hidden')
    expect(printed).toEqual([])
    expect(kleron.devMode).toBeUndefined()
  })
})
