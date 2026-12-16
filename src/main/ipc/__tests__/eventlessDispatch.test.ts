// @vitest-environment node
//
// Why `REMOTE_SEND` is empty (PR #49 review).
//
// A remote call has no window behind it, so `callInvokeHandler` and
// `callMessageHandler` hand the handler a proxy that throws on any property of
// its Electron event. A handler that reads `event.sender` therefore cannot
// serve a device at all.
//
// `diag:report` was the one thing on `REMOTE_SEND`, and it reads
// `event.sender.id`. That is pinned below against the *real* registration in
// `diagnosticsHandlers.ts`, not a stand-in — so emptying the list stays
// justified if that handler is ever rewritten to take a window-less caller.
//
// This file does not sweep the whole allowlist: it pins the one channel that
// was removed, plus the dispatch rule itself on synthetic handlers. A channel
// added to `REMOTE_READ_INVOKE` or `REMOTE_CONTROL_INVOKE` still has to be
// read by hand (review, round 6).
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0-test' },
  ipcMain: { handle: vi.fn(), on: vi.fn() }
}))
vi.mock('../../diagnostics/mainDiagnostics', () => ({
  getDiagnosticsLog: () => ({
    record: vi.fn(),
    dump: (limit?: number) => [{ tag: 'dumped', limit }],
    filePath: '/tmp/diagnostics.jsonl'
  }),
  rawConsole: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../diagnostics/bugReportBundle', () => ({ buildBugReportBundle: vi.fn() }))
vi.mock('../../services/SettingsService', () => ({ settingsService: { get: () => 'advanced' } }))

import { registerDiagnosticsHandlers } from '../diagnosticsHandlers'
import { callInvokeHandler, callMessageHandler, handleIpc } from '../typedIpc'

describe('the real diag:report handler', () => {
  it('cannot serve a device, which is why REMOTE_SEND is empty', () => {
    registerDiagnosticsHandlers()

    // Nothing is mocked out of the handler's own body: it reads
    // `event.sender.id` to attribute the line to a web contents, and a remote
    // call has none.
    expect(() =>
      callMessageHandler('diag:report', [{ level: 'warn', tag: 't', msg: 'm' }])
    ).toThrowError(/diag:report reached a handler that uses its Electron event/)
  })

  it('serves diag:dump, which ignores its event', async () => {
    // The contrast: the same module registers a handler a device could use, so
    // the throw above is about that one handler and not about dispatch itself
    // refusing this module.
    registerDiagnosticsHandlers()

    await expect(callInvokeHandler('diag:dump', [10])).resolves.toEqual([
      { tag: 'dumped', limit: 10 }
    ])
  })
})

describe('the dispatch rule', () => {
  it('throws when an invoke handler reads its event, naming the channel', async () => {
    handleIpc('chat:listConversations', (event) => {
      void (event as unknown as { sender: { id: number } }).sender.id
      return []
    })

    await expect(callInvokeHandler('chat:listConversations', [])).rejects.toThrow(
      /chat:listConversations reached a handler that uses its Electron event/
    )
  })

  it('serves a handler that ignores its event', async () => {
    handleIpc('chat:getMessages', (_event, id) => ({ messages: [], hasMore: false, id }) as never)

    await expect(callInvokeHandler('chat:getMessages', ['c1'])).resolves.toMatchObject({ id: 'c1' })
  })
})
