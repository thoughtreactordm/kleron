// Covers runAntigravityDelegate's wall-clock timeout, orphaned-cascade cleanup,
// error-event handling, iteration cap, server config application, and
// allowBash:false shell-permission gating. The Cascade client/protocol layer
// is fully mocked (vitest has no electron stub) the same way `adapters/antigravity/__tests__/session.test.ts` mocks it: a
// hoisted constructor spy that records every instance + its constructor opts,
// and a FIFO queue of async-generator factories so each test controls exactly
// what `protocol.run()` yields.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decideDelegateCommand } from '../commandPolicy'
import { cascadeWriteTarget } from '../writeGuard'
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
    stopCascade: ReturnType<typeof vi.fn>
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

  // Typed with the real constructor's arity so a test can key its instance's
  // behaviour on the `{ strictModel }` option the runner passes.
  const clientCtor = vi.fn<(server?: unknown, opts?: { strictModel?: boolean }) => ClientInstance>(
    function () {
      const inst: ClientInstance = {
        startCascade: vi.fn().mockResolvedValue({ cascadeId: 'cascade-1' }),
        cancelInvocation: vi.fn().mockResolvedValue(undefined),
        stopCascade: vi.fn().mockResolvedValue({ stopped: [] })
      }
      clientInstances.push(inst)
      return inst
    }
  )

  const protocolCtor = vi.fn(function (opts: ProtocolOpts) {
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
// Real detection, faked revert: the revert does disk IO against the step's diff
// and has its own tests in writeGuard.test.ts.
const revertMock = vi.hoisted(() => vi.fn())
vi.mock('../writeGuard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../writeGuard')>()),
  revertEscapedWrite: revertMock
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

describe('runAntigravityDelegate write guard', () => {
  const root = path.resolve('/proj')

  it('stops the delegate, cancels the cascade and reverts on a write outside the project', async () => {
    revertMock.mockResolvedValue('Reverted: removed the file it created (/elsewhere/x.txt).')
    let consumedAfter = false
    nextRunEvents.push(async function* () {
      yield {
        type: 'tool_call',
        id: 'call-9',
        name: 'write_to_file',
        args: { TargetFile: path.resolve('/elsewhere/x.txt') }
      }
      consumedAfter = true
      yield { type: 'complete', cursor: 0 }
    })

    const result = await runAntigravityDelegate({
      model: 'm',
      prompt: 'x',
      cwd: root,
      writable: true
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/wrote outside the project root/)
    expect(result.error).toContain('Reverted: removed the file it created')
    expect(consumedAfter).toBe(false)
    expect(clientInstances[0].stopCascade).toHaveBeenCalledWith('cascade-1')
    expect(revertMock).toHaveBeenCalledWith(clientInstances[0], 'cascade-1', 'call-9')
  })

  it('leaves writes inside the project alone', async () => {
    nextRunEvents.push(async function* () {
      yield {
        type: 'tool_call',
        id: 'call-1',
        name: 'write_to_file',
        args: { TargetFile: path.join(root, 'src', 'a.ts') }
      }
      yield { type: 'complete', cursor: 0 }
    })

    const result = await runAntigravityDelegate({
      model: 'm',
      prompt: 'x',
      cwd: root,
      writable: true
    })

    expect(result.success).toBe(true)
    expect(revertMock).not.toHaveBeenCalled()
  })

  it('stops and reverts an in-project write when the job is read-only', async () => {
    revertMock.mockResolvedValue('Reverted: restored the original content of /proj/src/a.ts.')
    const inside = path.join(root, 'src', 'a.ts')
    nextRunEvents.push(async function* () {
      yield {
        type: 'tool_call',
        id: 'call-ro',
        name: 'write_to_file',
        args: { TargetFile: inside }
      }
      yield { type: 'complete', cursor: 0 }
    })

    const result = await runAntigravityDelegate({ model: 'm', prompt: 'x', cwd: root })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/read-only/)
    expect(result.error).toContain("needs: ['write']")
    expect(result.error).toContain('Reverted: restored the original content')
    expect(clientInstances[0].stopCascade).toHaveBeenCalledWith('cascade-1')
    expect(revertMock).toHaveBeenCalledWith(clientInstances[0], 'cascade-1', 'call-ro')
  })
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
    expect(clientInstances[0].stopCascade).not.toHaveBeenCalled()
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
    expect(clientInstances[0].stopCascade).toHaveBeenCalledWith('cascade-1')
  })

  it('fails a run that ends with neither complete nor error', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'text', content: 'unfinished' }
      // Generator just ends -- no 'complete', no 'error'.
    })

    const result = await runAntigravityDelegate({ model: 'm', prompt: 'x' })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/without completing/)
    expect(clientInstances[0].stopCascade).toHaveBeenCalledWith('cascade-1')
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
    expect(clientInstances[0].stopCascade).toHaveBeenCalledWith('cascade-1')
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
    expect(clientInstances[0].stopCascade).toHaveBeenCalledWith('cascade-1')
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

  it('builds a strictModel client: a key the catalog lacks fails the start instead of running on the default (WS21-15)', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'complete', cursor: 0 }
    })

    await runAntigravityDelegate({ model: 'm', prompt: 'x' })

    expect(clientCtor).toHaveBeenCalledWith({ id: 'shared-server' }, { strictModel: true })
  })

  it('surfaces a strict-resolution miss as a failed result naming the available keys', async () => {
    // Only a strict client misses: a fallback client would run on the default,
    // so this test fails if the runner stops asking for strictModel.
    clientCtor.mockImplementationOnce(function (
      _server: unknown,
      opts?: { strictModel?: boolean }
    ) {
      const inst = {
        startCascade: vi
          .fn()
          .mockImplementation(() =>
            opts?.strictModel
              ? Promise.reject(
                  new Error(
                    'Antigravity model argon-4 not found; available keys: gemini-4-argon-medium'
                  )
                )
              : Promise.resolve({ cascadeId: 'fallback-cascade' })
          ),
        cancelInvocation: vi.fn().mockResolvedValue(undefined),
        stopCascade: vi.fn().mockResolvedValue({ stopped: [] })
      }
      clientInstances.push(inst)
      return inst
    })

    const result = await runAntigravityDelegate({ model: 'argon-4', prompt: 'x' })

    expect(result.success).toBe(false)
    expect(result.model).toBe('argon-4')
    expect(result.error).toMatch(/argon-4 not found; available keys: gemini-4-argon-medium/)
    expect(protocolInstances).toHaveLength(0)
  })

  it('passes the Cascade invocation budget, not the KRA loop guard, as maxGeneratorInvocations', async () => {
    nextRunEvents.push(async function* () {
      yield { type: 'complete', cursor: 0 }
    })

    await runAntigravityDelegate({ model: 'm', prompt: 'x' })

    const runParams = protocolInstances[0].run.mock.calls[0][0] as CascadeTurnParams
    expect(runParams.maxGeneratorInvocations).toBe(DELEGATE_DEFAULTS.cascadeMaxInvocations)
    // A 10-invocation budget ended delegates after ~20 tool calls (2026-09-25).
    expect(runParams.maxGeneratorInvocations).toBeGreaterThan(DELEGATE_DEFAULTS.maxIterations)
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
        requestedInteraction: {
          permission: { resource: { action: 'command', target: 'npm run format' } }
        },
        step: { generic: { args: { CommandLine: 'npm run format' } } }
      } as unknown as CascadeInteractionRequest
      const decision = await handler!(permissionReq)
      expect(decision).toEqual({
        permission: {
          allow: false,
          userDenyInstruction: 'Shell commands are disabled for this delegate (allowBash is off).'
        }
      })

      // A non-permission kind is declined outright, same as AntigravitySession.
      const otherReq = { kind: 'askQuestion' } as unknown as CascadeInteractionRequest
      expect(await handler!(otherReq)).toBeNull()
    })

    it('allowBash:true runs in ask mode and installs a policy-governed interaction handler', async () => {
      nextRunEvents.push(async function* () {
        yield { type: 'complete', cursor: 0 }
      })

      await runAntigravityDelegate({ model: 'm', prompt: 'x', allowBash: true })

      const runParams = protocolInstances[0].run.mock.calls[0][0] as CascadeTurnParams
      expect(runParams.interactionMode).toBe('ask')
      expect(protocolInstances[0].opts.interactionHandler).toBeTypeOf('function')
    })

    it('honours a caller-supplied commandAllowlist (the user setting) instead of the default', async () => {
      vi.spyOn(console, 'info').mockImplementation(() => {})
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      nextRunEvents.push(async function* () {
        yield { type: 'complete', cursor: 0 }
      })

      await runAntigravityDelegate({
        model: 'm',
        prompt: 'x',
        allowBash: true,
        commandAllowlist: ['npm run audit:deps']
      })

      const handler = protocolInstances[0].opts.interactionHandler as CascadeInteractionHandler
      const req = (target: string): CascadeInteractionRequest =>
        ({
          kind: 'permission',
          requestedInteraction: { permission: { resource: { action: 'command', target } } },
          step: { generic: { args: { CommandLine: target } } }
        }) as unknown as CascadeInteractionRequest

      // In the custom list → allowed.
      expect(await handler(req('npm run audit:deps'))).toEqual({ permission: { allow: true } })
      // In the built-in default but not the custom list → refused.
      const refused = await handler(req('npm run format'))
      expect(refused).toMatchObject({ permission: { allow: false } })
      // The system prompt advertises the custom list, not the default.
      const runParams = protocolInstances[0].run.mock.calls[0][0] as CascadeTurnParams
      expect(runParams.systemPrompt).toContain('npm run audit:deps')
      expect(runParams.systemPrompt).not.toContain('npm run format')
      // Hard denials survive even a permissive custom list.
      expect(await handler(req('git status'))).toMatchObject({ permission: { allow: false } })
    })

    describe('allowBash:true — policy-governed handler', () => {
      // Platform-neutral, matching pathConfinement.test.ts's isWithinProjectRoot suite:
      // `path.resolve` gives `C:\project` on win32 and `/project` on posix, so the
      // Cwd assertions below hold on either OS.
      const projectRoot = path.resolve('/project')

      /** Runs one delegate turn (allowBash:true, cwd = projectRoot) purely to
       *  capture the interaction handler it installs, then drives that handler
       *  directly with `req` — decoupled from simulating the WAITING poll loop. */
      async function driveHandler(req: unknown): ReturnType<CascadeInteractionHandler> {
        nextRunEvents.push(async function* () {
          yield { type: 'complete', cursor: 0 }
        })
        await runAntigravityDelegate({
          model: 'm',
          prompt: 'x',
          allowBash: true,
          cwd: projectRoot
        })
        const handler = protocolInstances[protocolInstances.length - 1].opts
          .interactionHandler as CascadeInteractionHandler
        return handler(req as CascadeInteractionRequest)
      }

      it('refuses a denied command (git status) with the policy reason', async () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          const gitDecision = decideDelegateCommand('git status')
          if (gitDecision.allow) throw new Error('expected git status to be refused')
          const decision = await driveHandler({
            kind: 'permission',
            requestedInteraction: {
              permission: { resource: { action: 'command', target: 'git status' } }
            },
            step: {}
          })
          expect(decision).toEqual({
            permission: { allow: false, userDenyInstruction: gitDecision.reason }
          })
        } finally {
          infoSpy.mockRestore()
          warnSpy.mockRestore()
        }
      })

      it('allows an allowlisted command (npm run format:check)', async () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          const decision = await driveHandler({
            kind: 'permission',
            requestedInteraction: {
              permission: { resource: { action: 'command', target: 'npm run format:check' } }
            },
            step: {}
          })
          expect(decision).toEqual({ permission: { allow: true } })
        } finally {
          infoSpy.mockRestore()
          warnSpy.mockRestore()
        }
      })

      it('falls back to step.generic.args.CommandLine when no target is present', async () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          const decision = await driveHandler({
            kind: 'permission',
            requestedInteraction: { permission: { resource: { action: 'command' } } },
            step: { generic: { args: { CommandLine: 'npm run format' } } }
          })
          expect(decision).toEqual({ permission: { allow: true } })
        } finally {
          infoSpy.mockRestore()
          warnSpy.mockRestore()
        }
      })

      it('denies when the command cannot be read from either source', async () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          const decision = await driveHandler({
            kind: 'permission',
            requestedInteraction: { permission: { resource: { action: 'command' } } },
            step: {}
          })
          expect(decision).toEqual({
            permission: {
              allow: false,
              userDenyInstruction: expect.stringContaining('could not be read')
            }
          })
        } finally {
          infoSpy.mockRestore()
          warnSpy.mockRestore()
        }
      })

      it('denies a command whose Cwd escapes the project root', async () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          const decision = await driveHandler({
            kind: 'permission',
            requestedInteraction: {
              permission: { resource: { action: 'command', target: 'npm run format' } }
            },
            step: { generic: { args: { Cwd: '../..' } } }
          })
          expect(decision).toEqual({
            permission: {
              allow: false,
              userDenyInstruction: expect.stringContaining('outside the project root')
            }
          })
        } finally {
          infoSpy.mockRestore()
          warnSpy.mockRestore()
        }
      })

      it('allows a command whose Cwd is inside the project root', async () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          const decision = await driveHandler({
            kind: 'permission',
            requestedInteraction: {
              permission: { resource: { action: 'command', target: 'npm run format' } }
            },
            step: { generic: { args: { Cwd: 'src' } } }
          })
          expect(decision).toEqual({ permission: { allow: true } })
        } finally {
          infoSpy.mockRestore()
          warnSpy.mockRestore()
        }
      })

      it('declines a non-permission interaction kind', async () => {
        const decision = await driveHandler({ kind: 'askQuestion' })
        expect(decision).toBeNull()
      })

      it('logs the refusal via console.warn tagged brand=antigravity', async () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          await driveHandler({
            kind: 'permission',
            requestedInteraction: {
              permission: { resource: { action: 'command', target: 'git status' } }
            },
            step: {}
          })
          expect(warnSpy).toHaveBeenCalled()
          const line = warnSpy.mock.calls[warnSpy.mock.calls.length - 1][0] as string
          expect(line).toContain('brand=antigravity')
        } finally {
          infoSpy.mockRestore()
          warnSpy.mockRestore()
        }
      })
    })
  })
})

describe('runAntigravityDelegate diagnostics', () => {
  const root = path.resolve('/proj')

  it('logs start and end events with ok: true for a successful run', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      nextRunEvents.push(async function* () {
        yield { type: 'complete', cursor: 0 }
      })

      const result = await runAntigravityDelegate({ model: 'm', prompt: 'x' })
      expect(result.success).toBe(true)

      const runnerLogs = logSpy.mock.calls
        .map((call) => call[0])
        .filter(
          (msg): msg is string => typeof msg === 'string' && msg.startsWith('[delegate-runner] ')
        )
        .map((msg) => JSON.parse(msg.slice('[delegate-runner] '.length)))

      const startLog = runnerLogs.find((l) => l.event === 'start')
      expect(startLog).toBeDefined()
      const endLog = runnerLogs.find((l) => l.event === 'end')
      expect(endLog).toBeDefined()
      expect(endLog?.ok).toBe(true)
    } finally {
      logSpy.mockRestore()
    }
  })

  it('notes written files on a stalled error and records stalled in end log', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const insideFile = path.join(root, 'src', 'a.ts')
      nextRunEvents.push(async function* () {
        yield {
          type: 'tool_call',
          id: 'call-1',
          name: 'write_to_file',
          args: { TargetFile: insideFile }
        }
        yield {
          type: 'error',
          error:
            'The Cascade agent stopped producing steps for 90s and did not respond to a nudge; the turn was ended.'
        }
      })

      const result = await runAntigravityDelegate({
        model: 'm',
        prompt: 'x',
        cwd: root,
        writable: true
      })
      expect(result.success).toBe(false)
      expect(result.error).toContain('Files were written before it stopped')
      expect(result.error).toContain(insideFile)

      const runnerLogs = logSpy.mock.calls
        .map((call) => call[0])
        .filter(
          (msg): msg is string => typeof msg === 'string' && msg.startsWith('[delegate-runner] ')
        )
        .map((msg) => JSON.parse(msg.slice('[delegate-runner] '.length)))

      const endLog = runnerLogs.find((l) => l.event === 'end')
      expect(endLog).toBeDefined()
      expect(endLog?.stalled).toBe(true)
      expect(endLog?.writtenFiles).toContain(insideFile)
    } finally {
      logSpy.mockRestore()
    }
  })

  it('does not contain "Files were written" when a failed run has no tool calls', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      nextRunEvents.push(async function* () {
        yield { type: 'error', error: 'something broke' }
      })

      const result = await runAntigravityDelegate({ model: 'm', prompt: 'x' })
      expect(result.success).toBe(false)
      expect(result.error).not.toContain('Files were written')
    } finally {
      logSpy.mockRestore()
    }
  })
})

describe('cascadeWriteTarget', () => {
  it('returns the path for write_to_file { TargetFile }', () => {
    const target = path.resolve('/path/to/file.ts')
    expect(cascadeWriteTarget('write_to_file', { TargetFile: target })).toBe(target)
  })

  it('decodes a file:// URI', () => {
    const target = path.resolve('/path/to/file.ts')
    const uri = pathToFileURL(target).href
    expect(cascadeWriteTarget('write_to_file', { TargetFile: uri })).toBe(target)
  })

  it('returns null for view_file', () => {
    expect(
      cascadeWriteTarget('view_file', { AbsolutePath: path.resolve('/path/to/file.ts') })
    ).toBeNull()
  })
})
