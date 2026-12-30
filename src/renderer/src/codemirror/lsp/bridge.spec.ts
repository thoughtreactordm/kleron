import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LspDiagnostic, LspDiagnosticsPayload, LspServerStatus } from '@shared/lsp'
import {
  _resetLspBridge,
  currentVersion,
  forgetReleasedSessions,
  isLspCapableLanguage,
  nextVersion,
  registerDiagnosticsSink,
  startLspBridge,
  statusesForLanguage
} from './bridge'
import { pathToUri } from './protocol'

const FILE = '/work/a/src/App.vue'
const URI = pathToUri(FILE)

function diagnostic(message: string): LspDiagnostic {
  return {
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
    severity: 1,
    message
  }
}

function status(serverId: string, root: string): LspServerStatus {
  return { serverId, root, languageIds: ['vue'], state: 'stopped', restarts: 0 }
}

function startWithFakeApi(): {
  publish: (payload: LspDiagnosticsPayload) => void
  setStatus: (status: LspServerStatus) => void
} {
  let publish: (payload: LspDiagnosticsPayload) => void = () => {}
  let setStatus: (status: LspServerStatus) => void = () => {}
  vi.stubGlobal('window', {
    api: {
      onLspDiagnostics: (cb: typeof publish) => (publish = cb),
      onLspServerStatus: (cb: typeof setStatus) => (setStatus = cb),
      onLspReleased: () => () => {},
      lspStatuses: async () => [],
      lspLanguages: async () => []
    }
  })
  startLspBridge()
  return { publish: (p) => publish(p), setStatus: (s) => setStatus(s) }
}

afterEach(() => {
  _resetLspBridge()
  vi.unstubAllGlobals()
})

describe('languages with a server', () => {
  it('re-reads the list when the registry changes', async () => {
    let languages = ['go', 'vue']
    let registryChanged: () => void = () => {}
    vi.stubGlobal('window', {
      api: {
        onLspDiagnostics: () => {},
        lspLanguages: async () => languages,
        onLspRegistryChanged: (cb: () => void) => (registryChanged = cb)
      }
    })
    startLspBridge()
    await vi.waitFor(() => expect(isLspCapableLanguage('go')).toBe(true))
    expect(isLspCapableLanguage('zig')).toBe(false)

    languages = ['vue', 'zig']
    registryChanged()
    await vi.waitFor(() => expect(isLspCapableLanguage('zig')).toBe(true))
    expect(isLspCapableLanguage('go')).toBe(false)
  })
})

describe('forgetReleasedSessions (WS35-14)', () => {
  it('drops a released server’s diagnostics and status, keeping the others', () => {
    const { publish, setStatus } = startWithFakeApi()
    publish({ uri: URI, serverId: 'vue', diagnostics: [diagnostic('volar')] })
    publish({ uri: URI, serverId: 'typescript', diagnostics: [diagnostic('tsserver')] })
    setStatus(status('vue', '/work/a'))
    setStatus(status('typescript', '/work/a'))

    const seen: string[][] = []
    registerDiagnosticsSink(FILE, (diagnostics) => seen.push(diagnostics.map((d) => d.message)))

    forgetReleasedSessions({ sessions: [{ serverId: 'vue', root: '/work/a', uris: [URI] }] })

    expect(seen.at(-1)).toEqual(['tsserver'])
    expect(statusesForLanguage('vue').map((s) => s.serverId)).toEqual(['typescript'])
  })

  it('clears the squiggles entirely once every server is released', () => {
    const { publish } = startWithFakeApi()
    publish({ uri: URI, serverId: 'vue', diagnostics: [diagnostic('volar')] })

    forgetReleasedSessions({ sessions: [{ serverId: 'vue', root: '/work/a', uris: [URI] }] })

    // A view mounting later is not handed the stale set.
    const seen: string[][] = []
    registerDiagnosticsSink(FILE, (diagnostics) => seen.push(diagnostics.map((d) => d.message)))
    expect(seen).toEqual([])
  })

  it('keeps document versions, since main replays the document at its last one', () => {
    startWithFakeApi()
    nextVersion(FILE)
    nextVersion(FILE)

    forgetReleasedSessions({ sessions: [{ serverId: 'vue', root: '/work/a', uris: [URI] }] })

    expect(currentVersion(FILE)).toBe(2)
  })
})
