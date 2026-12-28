// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as os from 'os'
import { z } from 'zod'

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getVersion: () => '0.0.0-test'
  }
}))

vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: () => true,
  createDropRecorder: () => () => {}
}))

vi.mock('../windowBroadcast', () => ({ broadcast: vi.fn(), onBroadcast: () => () => {} }))

import { KLERON_TOOLS, type KleronTool, type KleronToolContext } from '../../kleron-tools'
import { kleronMcpService } from '../KleronMcpService'
import { settingsService } from '../SettingsService'

vi.spyOn(settingsService, 'getMode').mockReturnValue('advanced')

describe('KleronMcpService — request AbortSignal & HTTP disconnect plumbing (WS70-3, C5)', () => {
  const registeredTestTools: KleronTool[] = []

  function addTestTool(tool: KleronTool): void {
    KLERON_TOOLS.push(tool)
    registeredTestTools.push(tool)
  }

  afterEach(async () => {
    while (registeredTestTools.length > 0) {
      const tool = registeredTestTools.pop()!
      const idx = KLERON_TOOLS.indexOf(tool)
      if (idx !== -1) KLERON_TOOLS.splice(idx, 1)
    }
    await kleronMcpService.stopAll()
  })

  it('aborts ctx.signal when the HTTP client disconnects before the response is written', async () => {
    let observedCtx: KleronToolContext | undefined
    let entered!: () => void
    const toolEntered = new Promise<void>((resolve) => (entered = resolve))
    let aborted!: () => void
    const signalAborted = new Promise<void>((resolve) => (aborted = resolve))

    addTestTool({
      name: 'kleron_test_disconnect_probe',
      description: 'Test probe for HTTP disconnect signal',
      inputSchema: { id: z.string() },
      gate: () => true,
      async handler(_args, ctx) {
        observedCtx = ctx
        ctx.signal?.addEventListener('abort', () => aborted(), { once: true })
        entered()
        await signalAborted
        return { content: 'aborted', isError: false }
      }
    })

    const ep = await kleronMcpService.issueSession({
      conversationId: 'conv-abort-1',
      brand: 'claude',
      transport: 'stream-session',
      terminalId: 'term-abort-1'
    })

    const clientAbort = new AbortController()
    const requestPromise = fetch(ep.url, {
      method: 'POST',
      signal: clientAbort.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${ep.sessionToken}`
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'kleron_test_disconnect_probe', arguments: { id: '1' } }
      })
    }).catch(() => undefined)

    await toolEntered
    expect(observedCtx?.signal).toBeDefined()
    expect(observedCtx?.signal?.aborted).toBe(false)

    clientAbort.abort()
    await signalAborted
    expect(observedCtx?.signal?.aborted).toBe(true)
    await requestPromise
  })

  it('keeps ctx.signal un-aborted for a normal completed response', async () => {
    let observedSignal: AbortSignal | undefined

    addTestTool({
      name: 'kleron_test_normal_signal_probe',
      description: 'Test probe for normal completion signal',
      inputSchema: {},
      gate: () => true,
      async handler(_args, ctx) {
        observedSignal = ctx.signal
        return { content: JSON.stringify({ ok: true }), isError: false }
      }
    })

    const ep = await kleronMcpService.issueSession({
      conversationId: 'conv-normal-1',
      brand: 'claude',
      transport: 'stream-session',
      terminalId: 'term-normal-1'
    })

    const res = await fetch(ep.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${ep.sessionToken}`
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'kleron_test_normal_signal_probe', arguments: {} }
      })
    })
    expect(res.status).toBe(200)
    await res.text()
    expect(observedSignal).toBeDefined()
    expect(observedSignal?.aborted).toBe(false)
  })
})
