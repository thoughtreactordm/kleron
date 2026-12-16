// @vitest-environment node
//
// The rule that decides what may go on the remote allowlist (PR #49 review).
//
// A remote call has no window behind it, so `callInvokeHandler` and
// `callMessageHandler` hand the handler a proxy that throws on any property of
// its Electron event. A handler that reads `event.sender` therefore cannot
// serve a device at all — which is why `REMOTE_SEND` is empty: its one entry,
// `diag:report`, is recorded as `src: 'renderer'` with `event.sender.id`
// (`src/main/ipc/diagnosticsHandlers.ts`).
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }))

import { callInvokeHandler, callMessageHandler, handleIpc, onIpcMessage } from '../typedIpc'

describe('dispatching without a window', () => {
  it('throws, naming the channel, when a send handler reads its event', () => {
    // The shape of the real `diag:report` listener, reduced to the line that
    // matters: `recordReport(event.sender.id, payload)`.
    onIpcMessage('diag:report', (event, report) => {
      void `${event.sender.id}:${JSON.stringify(report)}`
    })

    expect(() =>
      callMessageHandler('diag:report', [{ level: 'warn', tag: 't', msg: 'm' }])
    ).toThrowError(/diag:report reached a handler that uses its Electron event/)
  })

  it('throws when an invoke handler reads its event', async () => {
    handleIpc('chat:listConversations', (event) => {
      void (event as unknown as { sender: { id: number } }).sender.id
      return []
    })

    await expect(callInvokeHandler('chat:listConversations', [])).rejects.toThrow(
      /chat:listConversations reached a handler that uses its Electron event/
    )
  })

  it('serves a handler that ignores its event, which is every allowlisted one', async () => {
    handleIpc('chat:getMessages', (_event, id) => ({ messages: [], hasMore: false, id }) as never)

    await expect(callInvokeHandler('chat:getMessages', ['c1'])).resolves.toMatchObject({ id: 'c1' })
  })
})
