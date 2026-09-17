// Covers runAntigravityDelegate's wall-clock timeout, orphaned-cascade cleanup,
// error-event handling, iteration cap, server config application, and
// allowBash:false shell-permission gating. The Cascade client/protocol layer
// is fully mocked (vitest has no electron stub) the same way `adapters/antigravity/__tests__/session.test.ts` mocks it: a
// hoisted constructor spy that records every instance + its constructor opts,
// and a FIFO queue of async-generator factories so each test controls exactly
// what `protocol.run()` yields.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  CascadeInteractionHandler,
  CascadeInteractionRequest,
  CascadeProtocolEvent,
  CascadeTurnParams
} from '../../../adapters/antigravity/AntigravityCascadeProtocol'

const {
  protocolCtor,
  clientCtor,
  protocolInstances,
  clientInstances,
  nextRunEvents,
  applyServerConfigMock
} = vi.hoisted(() => {
  interface ProtocolOpts {
    cascadeClient: unknown
    interactionHandler?: CascadeInteractionHandler
  }
  interface ClientInstance {
    startCascade: ReturnType<typeof vi.fn>
    cancelInvocation: ReturnType<typeof vi.fn>
  }
  interface ProtocolInstance {
    opts: ProtocolOpts
    run: ReturnType<typeof vi.fn>
  }

  const protocolInstances: ProtocolInstance[] = []
  const clientInstances: ClientInstance[] = []
  // One factory per expected run() call, consumed FIFO. A test that doesn't
  // supply one gets the trivial default: a single 'complete' event.
  const nextRunEvents: Array<(params: CascadeTurnParams) => AsyncGenerator<CascadeProtocolEvent>> =
    []
  async function* defaultGen(): AsyncGenerator<CascadeProtocolEvent> {
    // `cursor` is unused by this runner (it never parks/resumes a turn) --
    // an arbitrary value satisfies the type now that `complete` carries one
    // (AntigravityCascadeProtocol's background-work/self-resuming-turn work).
    yield { type: 'complete', cursor: 0 }
  }

  const applyServerConfigMock = vi.fn()

  const clientCtor = vi.fn(() => {
    const inst: ClientInstance = {
      startCascade: vi.fn().mockResolvedValue({ cascadeId: 'cascade-1' }),
      cancelInvocation: vi.fn().mockResolvedValue(undefined)
    }
    clientInstances.push(inst)
    return inst
  })

  const protocolCtor = vi.fn((opts: ProtocolOpts) => {
    const inst: ProtocolInstance = {
      opts,
      run: vi.fn((params: CascadeTurnParams) => {
        const factory = nextRunEvents.shift()
        return factory ? factory(params) : defaultGen()
      })
    }
    protocolInstances.push(inst)
    return inst
  })

  return {
    protocolCtor,
    clientCtor,
    protocolInstances,
    clientInstances,
    nextRunEvents,
    applyServerConfigMock
  }
})

vi.mock('../../../adapters/antigravity/AntigravityServerManager', () => ({
  AntigravityServerManager: { shared: vi.fn(() => ({ id: 'shared-server' })) }
}))
vi.mock('../../../adapters/antigravity/AntigravityCascadeClient', () => ({
  AntigravityCascadeClient: clientCtor
}))
vi.mock('../../../adapters/antigravity/AntigravityCascadeProtocol', () => ({
  AntigravityCascadeProtocol: protocolCtor
}))
vi.mock('../../../adapters/antigravity/serverConfig', () => ({
  applyAntigravityServerConfig: applyServerConfigMock
}))

import { DELEGATE_DEFAULTS, runAntigravityDelegate } from '../runners'

/** Yields `text` then hangs until `params.abortSignal` fires, then returns
 *  with no `complete` event — the shape a real aborted/timed-out cascade
 *  turn takes (see AntigravityCascadeProtocol's own abort checks). */
async function* hangUntilAborted(
  params: CascadeTurnParams,
  text = 'partial'
): AsyncGenerator<CascadeProtocolEvent> {
  yield { type: 'text', content: text }
  await new Promise<void>((resolve) => {
    if (params.abortSignal?.aborted) {
      resolve()
      return
    }
    params.abortSignal?.addEventListener('abort', () => resolve(), { once: true })
  })
}

afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  protocolInstances.length = 0
  clientInstances.length = 0
  nextRunEvents.length = 0
})

describe('runAntigravityDelegate', () => {
  it('succeeds on a complete event and trims the collected text', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'text', content: '  hello world  ' }
      yield { type: 'complete', cursor: 0 }
    })

    const result = await runAntigravityDelegate({ model: 'gemini-3-flash-agent', prompt: 'hi' })

    expect(result.success).toBe(true)
    expect(result.text).toBe('hello world')
    expect(result.model).toBe('gemini-3-flash-agent')
    expect(clientInstances[0].cancelInvocation).not.toHaveBeenCalled()
  })

  it('fails when an error event arrives after text, even though text was emitted', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'text', content: 'partial answer' }
      yield { type: 'error', error: 'cascade blew up' }
    })

    const result = await runAntigravityDelegate({ model: 'm', prompt: 'x' })

    expect(result.success).toBe(false)
    expect(result.error).toBe('cascade blew up')
    expect(result.text).toBe('')
    // The run did not end with 'complete' -- the cascade must be cancelled,
    // not left orphaned server-side.
    expect(clientInstances[0].cancelInvocation).toHaveBeenCalledWith('cascade-1', true)
  })

  it('fails a run that ends with neither complete nor error', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'text', content: 'unfinished' }
      // Generator just ends -- no 'complete', no 'error'.
    })

    const result = await runAntigravityDelegate({ model: 'm', prompt: 'x' })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/without completing/)
    expect(clientInstances[0].cancelInvocation).toHaveBeenCalledWith('cascade-1', true)
  })

  it('cancels the cascade and fails with the cancel message on external abort mid-run', async () => {
    nextRunEvents.push((params) => hangUntilAborted(params))

    const controller = new AbortController()
    const resultPromise = runAntigravityDelegate({
      model: 'm',
      prompt: 'x',
      signal: controller.signal
    })

    // Let the run reach the hang point, then cancel from outside.
    await vi.waitFor(() => {
      expect(protocolInstances).toHaveLength(1)
    })
    controller.abort()

    const result = await resultPromise
    expect(result.success).toBe(false)
    expect(result.error).toBe('Delegate was cancelled.')
    expect(clientInstances[0].cancelInvocation).toHaveBeenCalledWith('cascade-1', true)
  })

  it('times out after the wall-clock budget, cancels the cascade, and reports the exact message', async () => {
    vi.useFakeTimers()
    nextRunEvents.push((params) => hangUntilAborted(params))

    const resultPromise = runAntigravityDelegate({
      model: 'm',
      prompt: 'x',
      timeoutMs: 5_000
    })

    await vi.advanceTimersByTimeAsync(5_000)
    const result = await resultPromise

    expect(result.success).toBe(false)
    expect(result.error).toBe('Delegate timed out after 5s.')
    expect(clientInstances[0].cancelInvocation).toHaveBeenCalledWith('cascade-1', true)
  })

  it('passes the combined abort signal into startCascade and protocol.run', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'complete', cursor: 0 }
    })

    await runAntigravityDelegate({ model: 'm', prompt: 'x' })

    const [, , , startSignal] = clientInstances[0].startCascade.mock.calls[0]
    expect(startSignal).toBeInstanceOf(AbortSignal)
    const runParams = protocolInstances[0].run.mock.calls[0][0] as CascadeTurnParams
    expect(runParams.abortSignal).toBe(startSignal)
  })

  it('applies the server config helper to the shared server before running', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'complete', cursor: 0 }
    })

    await runAntigravityDelegate({ model: 'm', prompt: 'x' })

    expect(applyServerConfigMock).toHaveBeenCalledWith({ id: 'shared-server' })
  })

  it('passes DELEGATE_DEFAULTS.maxIterations as maxGeneratorInvocations', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'complete', cursor: 0 }
    })

    await runAntigravityDelegate({ model: 'm', prompt: 'x' })

    const runParams = protocolInstances[0].run.mock.calls[0][0] as CascadeTurnParams
    expect(runParams.maxGeneratorInvocations).toBe(DELEGATE_DEFAULTS.maxIterations)
  })

  describe('allowBash gating', () => {
    it('allowBash:false runs in ask mode with a handler that denies a run_command permission request', async () => {
      nextRunEvents.push(async function* () {
        yield { type: 'complete', cursor: 0 }
      })

      await runAntigravityDelegate({ model: 'm', prompt: 'x', allowBash: false })

      const runParams = protocolInstances[0].run.mock.calls[0][0] as CascadeTurnParams
      expect(runParams.interactionMode).toBe('ask')

      const handler = protocolInstances[0].opts.interactionHandler
      expect(handler).toBeTypeOf('function')

      const permissionReq = {
        kind: 'permission',
        requestedInteraction: { permission: { resource: { action: 'command' } } }
      } as unknown as CascadeInteractionRequest
      const decision = await handler!(permissionReq)
      expect(decision).toEqual({
        permission: { allow: false, userDenyInstruction: expect.any(String) }
      })

      // A non-permission kind is declined outright, same as AntigravitySession.
      const otherReq = { kind: 'askQuestion' } as unknown as CascadeInteractionRequest
      expect(await handler!(otherReq)).toBeNull()
    })

    it('allowBash:true does not switch to ask mode and installs no interaction handler', async () => {
      nextRunEvents.push(async function* () {
        yield { type: 'complete', cursor: 0 }
      })

      await runAntigravityDelegate({ model: 'm', prompt: 'x', allowBash: true })

      const runParams = protocolInstances[0].run.mock.calls[0][0] as CascadeTurnParams
      expect(runParams.interactionMode).not.toBe('ask')
      expect(protocolInstances[0].opts.interactionHandler).toBeUndefined()
    })
  })
})
