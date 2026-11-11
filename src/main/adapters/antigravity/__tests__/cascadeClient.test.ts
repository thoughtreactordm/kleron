// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as os from 'os'
import * as path from 'path'
import { pathToFileURL } from 'url'
import {
  AntigravityCascadeClient,
  TRACKED_WORKSPACE_LIMIT,
  isConversationPresetUnsupportedError,
  isTooManyTrackedWorkspacesError,
  permissionPresetFor,
  trackedWorkspaceUriToPath,
  buildAddTrackedWorkspaceRequest,
  buildCancelCascadeInvocationRequest,
  buildGetCascadeTrajectoryStepsRequest,
  buildHandleCascadeUserInteractionRequest,
  buildLoadTrajectoryRequest,
  buildSendUserCascadeMessageRequest,
  buildSetPermissionPresetRequest,
  buildStartCascadeRequest,
  toTrackedWorkspacePath,
  toWorkspaceUri
} from '../AntigravityCascadeClient'
import type { AntigravityServerManager } from '../AntigravityServerManager'

type FakeServer = {
  ensureRunning: ReturnType<typeof vi.fn>
  endpointEpoch: ReturnType<typeof vi.fn>
  callRpc: ReturnType<typeof vi.fn>
  resolveModelEnum: ReturnType<typeof vi.fn>
  installedIdeVersion: ReturnType<typeof vi.fn>
  getAvailableModels: ReturnType<typeof vi.fn>
}

function fakeServer(epoch = 'epoch-1'): FakeServer {
  return {
    ensureRunning: vi.fn().mockResolvedValue({ httpsPort: 1, csrf: epoch, owned: true }),
    endpointEpoch: vi.fn().mockReturnValue(epoch),
    callRpc: vi.fn().mockResolvedValue({}),
    resolveModelEnum: vi.fn().mockResolvedValue('MODEL_RESOLVED'),
    // Read by the once-per-epoch contract check (ensureContract).
    installedIdeVersion: vi.fn().mockResolvedValue('2.15.1'),
    getAvailableModels: vi.fn().mockResolvedValue(new Map())
  }
}

function client(server: FakeServer): AntigravityCascadeClient {
  return new AntigravityCascadeClient(server as unknown as AntigravityServerManager)
}

afterEach(() => vi.restoreAllMocks())

describe('workspace path/URI conversion', () => {
  it('converts a Windows path to the forward-slash form AddTrackedWorkspace wants', () => {
    expect(toTrackedWorkspacePath('C:\\Users\\steph\\proj')).toBe('C:/Users/steph/proj')
  })

  it('converts a Windows path to the file:// URI form StartCascade wants', () => {
    expect(toWorkspaceUri('C:\\Users\\steph\\proj')).toBe('file:///C:/Users/steph/proj')
  })
})

describe('request builders', () => {
  it('builds AddTrackedWorkspace with the plain-path shape confirmed live', () => {
    expect(buildAddTrackedWorkspaceRequest('C:\\proj')).toEqual({ workspace: 'C:/proj' })
  })

  it('builds StartCascade with the exact fields the live probe required', () => {
    expect(buildStartCascadeRequest('C:\\proj', 'MODEL_PLACEHOLDER_M318')).toEqual({
      workspaceUris: ['file:///C:/proj'],
      requestedModel: 'MODEL_PLACEHOLDER_M318',
      source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
      trajectoryType: 'CORTEX_TRAJECTORY_TYPE_CASCADE'
    })
  })

  it('builds LoadTrajectory keyed on cascadeId, not trajectoryId', () => {
    expect(buildLoadTrajectoryRequest('cascade-1')).toEqual({ cascadeId: 'cascade-1' })
  })

  it('builds GetCascadeTrajectorySteps with an inclusive stepOffset cursor', () => {
    expect(buildGetCascadeTrajectoryStepsRequest('cascade-1', 5)).toEqual({
      cascadeId: 'cascade-1',
      stepOffset: 5
    })
  })

  it('builds SendUserCascadeMessage with the ModelOrAlias shape and the honoured bound field', () => {
    const body = buildSendUserCascadeMessageRequest({
      cascadeId: 'cascade-1',
      text: 'hello',
      modelEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      completionMaxTokens: 8192,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000
    })
    expect(body).toEqual({
      cascadeId: 'cascade-1',
      items: [{ text: 'hello' }],
      blocking: false,
      cascadeConfig: {
        plannerConfig: {
          // {model: <enum>} -- a DIFFERENT shape from StartCascade's bare
          // enum string. Confirmed live: the bare-string shape 500s here.
          requestedModel: { model: 'MODEL_PLACEHOLDER_M318' },
          toolConfig: {
            autoAllowAllInteractions: true,
            autoInteractionBehavior: 'AUTO_INTERACTION_BEHAVIOR_ALLOW_ALL',
            userInteractionTimeoutSeconds: 30,
            toolOutput: { maxOutputBytes: 48_000 }
          },
          completionConfigOverride: { maxTokens: 8192 }
        },
        executorConfig: { maxGeneratorInvocations: 40 }
      }
    })
  })

  // Decision point: the plan is explicit that `plannerConfig.maxOutputTokens`
  // is parsed, echoed back, and silently ignored by the server (confirmed
  // live: maxOutputTokens=1 still produced a 2,373-token response), while
  // `completionConfigOverride.maxTokens` is the field that is actually
  // honoured. A regression that reintroduces the ignored field would still
  // "work" against a mock, so assert its absence explicitly.
  it('never sends the ignored plannerConfig.maxOutputTokens field', () => {
    const body = buildSendUserCascadeMessageRequest({
      cascadeId: 'cascade-1',
      text: 'hello',
      modelEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      completionMaxTokens: 8192,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000
    })
    const plannerConfig = (body.cascadeConfig as { plannerConfig: Record<string, unknown> })
      .plannerConfig
    expect(plannerConfig.maxOutputTokens).toBeUndefined()
  })

  it('omits completionConfigOverride entirely when no bound is given, rather than sending an empty override', () => {
    const body = buildSendUserCascadeMessageRequest({
      cascadeId: 'cascade-1',
      text: 'hello',
      modelEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: true,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000
    })
    const plannerConfig = (body.cascadeConfig as { plannerConfig: Record<string, unknown> })
      .plannerConfig
    expect(plannerConfig.completionConfigOverride).toBeUndefined()
    expect(body.blocking).toBe(true)
  })

  // Phase 2A step 6: [LIVE] step3-mcp-results.md -- customizationDiscoveryConfig
  // is the proven-live path that exposes Kleron's tools to the model.
  it('includes customizationDiscoveryConfig.mcp.servers when mcpEndpoints are given', () => {
    const body = buildSendUserCascadeMessageRequest({
      cascadeId: 'cascade-1',
      text: 'hello',
      modelEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000,
      mcpEndpoints: [
        { serverName: 'nimbalyst', url: 'http://127.0.0.1:3456/mcp/core', bearerToken: 't' }
      ]
    })
    const plannerConfig = (body.cascadeConfig as { plannerConfig: Record<string, unknown> })
      .plannerConfig
    expect(plannerConfig.customizationDiscoveryConfig).toEqual({
      mcp: {
        servers: [
          {
            serverName: 'nimbalyst',
            serverUrl: 'http://127.0.0.1:3456/mcp/core?token=t',
            headers: { Authorization: 'Bearer t' }
          }
        ]
      }
    })
  })

  it('omits customizationDiscoveryConfig entirely when no MCP endpoints are given', () => {
    const body = buildSendUserCascadeMessageRequest({
      cascadeId: 'cascade-1',
      text: 'hello',
      modelEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000,
      mcpEndpoints: []
    })
    const plannerConfig = (body.cascadeConfig as { plannerConfig: Record<string, unknown> })
      .plannerConfig
    expect(plannerConfig.customizationDiscoveryConfig).toBeUndefined()
  })

  // Phase 2A step 7. The placement matters and is not interchangeable: the same
  // payload under `customAgentSpec` is rejected with HTTP 500 and the turn never
  // reaches the model, so a system prompt broke the turn outright rather than
  // being ignored (system-prompt-canary.md). On plannerConfig it is read -- a
  // canary token injected this way came back in the reply.
  it('puts the system prompt on plannerConfig, never on customAgentSpec', () => {
    const body = buildSendUserCascadeMessageRequest({
      cascadeId: 'cascade-1',
      text: 'hello',
      modelEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000,
      systemPrompt: 'Be concise and direct.'
    })
    const plannerConfig = (body.cascadeConfig as { plannerConfig: Record<string, unknown> })
      .plannerConfig
    expect(plannerConfig.promptSectionCustomizationConfig).toEqual({
      appendPromptSections: [{ title: 'Kleron', content: 'Be concise and direct.' }]
    })
    // The rejected placement must stay empty.
    expect(body.customAgentSpec).toBeUndefined()
  })

  it('omits the prompt section entirely when systemPrompt is omitted or whitespace', () => {
    const withoutPrompt = buildSendUserCascadeMessageRequest({
      cascadeId: 'cascade-1',
      text: 'hello',
      modelEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000
    })
    const withoutPlanner = (
      withoutPrompt.cascadeConfig as { plannerConfig: Record<string, unknown> }
    ).plannerConfig
    expect(withoutPlanner.promptSectionCustomizationConfig).toBeUndefined()
    expect(withoutPrompt.customAgentSpec).toBeUndefined()

    const emptyPrompt = buildSendUserCascadeMessageRequest({
      cascadeId: 'cascade-1',
      text: 'hello',
      modelEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000,
      systemPrompt: '   \n  '
    })
    const emptyPlanner = (emptyPrompt.cascadeConfig as { plannerConfig: Record<string, unknown> })
      .plannerConfig
    expect(emptyPlanner.promptSectionCustomizationConfig).toBeUndefined()
    expect(emptyPrompt.customAgentSpec).toBeUndefined()
  })
})

describe('AntigravityCascadeClient.sendUserCascadeMessage', () => {
  it('resolves a bare model key to an enum before calling SendUserCascadeMessage', async () => {
    const server = fakeServer()
    const c = client(server)

    await c.sendUserCascadeMessage({
      cascadeId: 'cascade-1',
      text: 'hi',
      modelKeyOrEnum: 'gemini-3-flash-agent',
      blocking: false,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000
    })

    expect(server.resolveModelEnum).toHaveBeenCalledWith('gemini-3-flash-agent', undefined, {
      fallback: true
    })
    expect(server.callRpc).toHaveBeenCalledWith(
      'SendUserCascadeMessage',
      expect.objectContaining({
        cascadeId: 'cascade-1',
        cascadeConfig: expect.objectContaining({
          plannerConfig: expect.objectContaining({ requestedModel: { model: 'MODEL_RESOLVED' } })
        })
      }),
      expect.any(Number),
      undefined
    )
  })

  it('a strictModel client resolves without the default-model fallback on a follow-up turn too', async () => {
    const server = fakeServer()
    server.resolveModelEnum.mockRejectedValue(new Error('Antigravity model argon-4 not found'))
    const c = new AntigravityCascadeClient(server as unknown as AntigravityServerManager, {
      strictModel: true
    })

    await expect(
      c.sendUserCascadeMessage({
        cascadeId: 'cascade-1',
        text: 'hi',
        modelKeyOrEnum: 'argon-4',
        blocking: false,
        maxGeneratorInvocations: 40,
        userInteractionTimeoutSeconds: 30,
        toolOutputMaxBytes: 48_000
      })
    ).rejects.toThrow(/argon-4 not found/)

    expect(server.resolveModelEnum).toHaveBeenCalledWith('argon-4', undefined, { fallback: false })
    expect(server.callRpc).not.toHaveBeenCalled()
  })

  it('skips resolution when already given a server enum', async () => {
    const server = fakeServer()
    const c = client(server)

    await c.sendUserCascadeMessage({
      cascadeId: 'cascade-1',
      text: 'hi',
      modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000
    })

    expect(server.resolveModelEnum).not.toHaveBeenCalled()
  })

  it('forwards systemPrompt into the request body on plannerConfig', async () => {
    const server = fakeServer()
    const c = client(server)

    await c.sendUserCascadeMessage({
      cascadeId: 'cascade-1',
      text: 'hi',
      modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
      blocking: false,
      maxGeneratorInvocations: 40,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 48_000,
      systemPrompt: 'Follow user rules.'
    })

    expect(server.callRpc).toHaveBeenCalledWith(
      'SendUserCascadeMessage',
      expect.objectContaining({
        cascadeId: 'cascade-1',
        cascadeConfig: expect.objectContaining({
          plannerConfig: expect.objectContaining({
            promptSectionCustomizationConfig: {
              appendPromptSections: [{ title: 'Kleron', content: 'Follow user rules.' }]
            }
          })
        })
      }),
      expect.any(Number),
      undefined
    )
  })
})

describe('AntigravityCascadeClient.getCascadeTrajectorySteps', () => {
  it('calls GetCascadeTrajectorySteps with the given cursor and returns the parsed steps', async () => {
    const server = fakeServer()
    server.callRpc.mockResolvedValue({ steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT' }] })
    const c = client(server)

    const result = await c.getCascadeTrajectorySteps('cascade-1', 3)

    expect(server.callRpc).toHaveBeenCalledWith(
      'GetCascadeTrajectorySteps',
      { cascadeId: 'cascade-1', stepOffset: 3 },
      expect.any(Number),
      undefined
    )
    expect(result).toEqual({ steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT' }] })
  })
})

const callsTo = (server: FakeServer, method: string): unknown[][] =>
  server.callRpc.mock.calls.filter((call: unknown[]) => call[0] === method)

describe('AntigravityCascadeClient.ensureWorkspaceTracked', () => {
  it('calls AddTrackedWorkspace once per workspace per epoch', async () => {
    const server = fakeServer()
    const c = client(server)
    await c.ensureWorkspaceTracked('C:\\proj')
    await c.ensureWorkspaceTracked('C:\\proj')
    expect(callsTo(server, 'AddTrackedWorkspace')).toHaveLength(1)
    expect(server.callRpc).toHaveBeenCalledWith(
      'AddTrackedWorkspace',
      { workspace: 'C:/proj' },
      expect.any(Number),
      undefined
    )
  })

  it('re-adds after the endpoint epoch changes (a respawn forgets server-side tracking)', async () => {
    const server = fakeServer('epoch-1')
    const c = client(server)
    await c.ensureWorkspaceTracked('C:\\proj')
    server.endpointEpoch.mockReturnValue('epoch-2')
    await c.ensureWorkspaceTracked('C:\\proj')
    expect(callsTo(server, 'AddTrackedWorkspace')).toHaveLength(2)
  })
})

describe('AntigravityCascadeClient.ensureContract', () => {
  // The check is cached per epoch at module level, so each test uses its own.
  it('fails with an actionable message, before tracking anything, when a required RPC is missing', async () => {
    const server = fakeServer('epoch-contract-missing')
    server.callRpc.mockImplementation(async (method: string) => {
      if (method === 'GetCascadeTrajectorySteps') {
        // The live missing-method response (WS21-24 E8).
        throw new Error('Antigravity GetCascadeTrajectorySteps HTTP 404: 404 page not found\n')
      }
      return {}
    })
    await expect(client(server).ensureWorkspaceTracked('C:\\proj')).rejects.toThrow(
      'Antigravity 2.15.1 no longer offers GetCascadeTrajectorySteps'
    )
    expect(callsTo(server, 'AddTrackedWorkspace')).toHaveLength(0)
  })

  it('runs once per server incarnation, across clients', async () => {
    const server = fakeServer('epoch-contract-once')
    await client(server).ensureWorkspaceTracked('C:\\a')
    await client(server).ensureWorkspaceTracked('C:\\b')
    expect(callsTo(server, 'GetServerConfiguration')).toHaveLength(1)
  })

  it('checks again after a fatal result instead of locking chats out until a restart', async () => {
    const server = fakeServer('epoch-contract-recheck')
    server.callRpc.mockImplementationOnce(async () => ({})) // GetServerConfiguration
    server.callRpc.mockImplementationOnce(async () => {
      throw new Error('Antigravity GetCascadeTrajectorySteps HTTP 404: 404 page not found\n')
    })
    await expect(client(server).ensureWorkspaceTracked('C:\\proj')).rejects.toThrow(
      'no longer offers'
    )
    // The next attempt re-runs the check; this time the method answers.
    await client(server).ensureWorkspaceTracked('C:\\proj')
    expect(callsTo(server, 'GetCascadeTrajectorySteps')).toHaveLength(2)
    expect(callsTo(server, 'AddTrackedWorkspace')).toHaveLength(1)
  })
})

describe('AntigravityCascadeClient.stopCascade', () => {
  it('sends the cancel and the tree stop together, not one after the other', async () => {
    const server = fakeServer()
    const pending: string[] = []
    server.callRpc.mockImplementation((method: string) => {
      pending.push(method)
      return new Promise((resolve) =>
        setTimeout(() => resolve({ stoppedConversationIds: ['c1'] }), 10)
      )
    })
    const stop = client(server).stopCascade('c1')
    // Both are already in flight before either has answered.
    expect(pending).toEqual(['CancelCascadeInvocation', 'ForceStopCascadeTree'])
    await expect(stop).resolves.toEqual({ stopped: ['c1'] })
  })

  it('never rejects, and a failed cancel does not stop the tree stop', async () => {
    const server = fakeServer()
    server.callRpc.mockImplementation(async (method: string) => {
      if (method === 'CancelCascadeInvocation') throw new Error('ECONNRESET')
      return { stoppedConversationIds: ['c1', 'child-1'] }
    })
    await expect(client(server).stopCascade('c1')).resolves.toEqual({ stopped: ['c1', 'child-1'] })
  })
})

describe('AntigravityCascadeClient tracked-workspace cap', () => {
  // A path that exists (the OS temp dir) and one that cannot.
  const existing = os.tmpdir()
  const missing = path.join(os.tmpdir(), `kleron-missing-${Date.now()}`, 'gone')
  const infos = {
    workspaceInfos: [
      { workspaceUri: pathToFileURL(existing).href },
      { workspaceUri: pathToFileURL(missing).href }
    ]
  }

  function serverWith(epoch: string, addImpl?: () => Promise<unknown>): FakeServer {
    const server = fakeServer(epoch)
    server.callRpc.mockImplementation(async (method: string) => {
      if (method === 'GetWorkspaceInfos') return infos
      if (method === 'AddTrackedWorkspace' && addImpl) return addImpl()
      return {}
    })
    return server
  }

  it('untracks only folders that no longer exist, once per server incarnation', async () => {
    const server = serverWith('cap-epoch-sweep')
    const c = client(server)
    await c.ensureWorkspaceTracked('C:\\a')
    await c.ensureWorkspaceTracked('C:\\b')

    expect(callsTo(server, 'GetWorkspaceInfos')).toHaveLength(1)
    const removed = callsTo(server, 'RemoveTrackedWorkspace').map((call) => call[1])
    expect(removed).toEqual([{ workspace: missing.replace(/\\/g, '/') }])
  })

  it('on "too many tracked workspaces", sweeps stale folders and retries once', async () => {
    let adds = 0
    const server = serverWith('cap-epoch-retry', async () => {
      adds++
      if (adds === 2) {
        throw new Error('HTTP 429: resource_exhausted: too many tracked workspaces')
      }
      return {}
    })
    const c = client(server)
    await c.ensureWorkspaceTracked('C:\\first')
    await c.ensureWorkspaceTracked('C:\\second')

    expect(callsTo(server, 'AddTrackedWorkspace')).toHaveLength(3)
    // Once up front for the epoch, once more on the 429.
    expect(callsTo(server, 'GetWorkspaceInfos')).toHaveLength(2)
  })

  it('explains the cap when every tracked folder still exists', async () => {
    const server = fakeServer('cap-epoch-full')
    server.callRpc.mockImplementation(async (method: string) => {
      if (method === 'GetWorkspaceInfos') {
        return { workspaceInfos: [{ workspaceUri: pathToFileURL(existing).href }] }
      }
      if (method === 'AddTrackedWorkspace') {
        throw new Error('HTTP 429: resource_exhausted: too many tracked workspaces')
      }
      return {}
    })
    const c = client(server)
    await expect(c.ensureWorkspaceTracked('C:\\new')).rejects.toThrow(
      `tracks at most ${TRACKED_WORKSPACE_LIMIT} workspaces`
    )
    expect(callsTo(server, 'RemoveTrackedWorkspace')).toHaveLength(0)
  })

  it('rethrows other AddTrackedWorkspace failures untouched', async () => {
    const server = serverWith('cap-epoch-other', async () => {
      throw new Error('HTTP 500: boom')
    })
    await expect(client(server).ensureWorkspaceTracked('C:\\x')).rejects.toThrow('boom')
  })

  it('untrackWorkspace sends the forward-slash path', async () => {
    const server = fakeServer('cap-epoch-untrack')
    await client(server).untrackWorkspace('C:\\Users\\me\\proj')
    expect(server.callRpc).toHaveBeenCalledWith(
      'RemoveTrackedWorkspace',
      { workspace: 'C:/Users/me/proj' },
      expect.any(Number),
      undefined
    )
  })

  it('recognises the cap error and converts tracked URIs to paths', () => {
    expect(isTooManyTrackedWorkspacesError('too many tracked workspaces')).toBe(true)
    expect(isTooManyTrackedWorkspacesError('HTTP 500')).toBe(false)
    expect(trackedWorkspaceUriToPath(pathToFileURL(existing).href)).toBe(existing)
    expect(trackedWorkspaceUriToPath('not a uri')).toBeNull()
  })
})

describe('AntigravityCascadeClient.startCascade', () => {
  it('resolves a bare model key to an enum before calling StartCascade', async () => {
    const server = fakeServer()
    server.callRpc.mockResolvedValue({ cascadeId: 'c1' })
    const c = client(server)

    const result = await c.startCascade('C:\\proj', 'gemini-3-flash-agent')

    expect(server.resolveModelEnum).toHaveBeenCalledWith('gemini-3-flash-agent', undefined, {
      fallback: true
    })
    expect(server.callRpc).toHaveBeenCalledWith(
      'StartCascade',
      expect.objectContaining({ requestedModel: 'MODEL_RESOLVED' }),
      expect.any(Number),
      undefined
    )
    expect(result).toEqual({ cascadeId: 'c1' })
  })

  it('a strictModel client resolves without the default-model fallback, so a miss fails the start', async () => {
    const server = fakeServer()
    server.callRpc.mockResolvedValue({ cascadeId: 'c1' })
    server.resolveModelEnum.mockRejectedValue(new Error('Antigravity model argon-4 not found'))
    const c = new AntigravityCascadeClient(server as unknown as AntigravityServerManager, {
      strictModel: true
    })

    await expect(c.startCascade('C:\\proj', 'argon-4')).rejects.toThrow(/argon-4 not found/)

    expect(server.resolveModelEnum).toHaveBeenCalledWith('argon-4', undefined, { fallback: false })
    expect(server.callRpc).not.toHaveBeenCalledWith(
      'StartCascade',
      expect.anything(),
      expect.anything(),
      undefined
    )
  })

  it('skips resolution when already given a server enum', async () => {
    const server = fakeServer()
    server.callRpc.mockResolvedValue({ cascadeId: 'c1' })
    const c = client(server)

    await c.startCascade('C:\\proj', 'MODEL_PLACEHOLDER_M318')

    expect(server.resolveModelEnum).not.toHaveBeenCalled()
  })

  it('throws when StartCascade returns no cascadeId', async () => {
    const server = fakeServer()
    server.callRpc.mockResolvedValue({})
    const c = client(server)

    await expect(c.startCascade('C:\\proj', 'MODEL_PLACEHOLDER_M318')).rejects.toThrow(
      /no cascadeId/
    )
  })
})

describe('AntigravityCascadeClient.ensureCascade', () => {
  it('starts fresh when no persisted cascade id is given', async () => {
    const server = fakeServer()
    server.callRpc.mockResolvedValue({ cascadeId: 'new-cascade' })
    const c = client(server)

    const result = await c.ensureCascade({
      workspacePath: 'C:\\proj',
      modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318'
    })

    expect(server.callRpc).toHaveBeenCalledWith(
      'StartCascade',
      expect.anything(),
      expect.any(Number),
      undefined
    )
    expect(server.callRpc.mock.calls.map((c: unknown[]) => c[0])).not.toContain('LoadTrajectory')
    expect(result).toEqual({ cascadeId: 'new-cascade', resumed: false })
  })

  it('reattaches via LoadTrajectory when a persisted id resolves, without starting a new cascade', async () => {
    const server = fakeServer()
    server.callRpc.mockResolvedValue({}) // LoadTrajectory response shape
    const c = client(server)

    const result = await c.ensureCascade({
      workspacePath: 'C:\\proj',
      modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
      persistedCascadeId: 'old-cascade'
    })

    expect(server.callRpc).toHaveBeenCalledWith(
      'LoadTrajectory',
      { cascadeId: 'old-cascade' },
      expect.any(Number),
      undefined
    )
    expect(server.callRpc.mock.calls.map((c: unknown[]) => c[0])).not.toContain('StartCascade')
    expect(result).toEqual({ cascadeId: 'old-cascade', resumed: true })
  })

  it('falls back to starting fresh when LoadTrajectory rejects a stale id', async () => {
    const server = fakeServer()
    server.callRpc.mockImplementation(async (method: string) => {
      if (method === 'LoadTrajectory') throw new Error('not found')
      if (method === 'StartCascade') return { cascadeId: 'fresh-cascade' }
      return {}
    })
    const c = client(server)

    const result = await c.ensureCascade({
      workspacePath: 'C:\\proj',
      modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
      persistedCascadeId: 'stale-cascade'
    })

    expect(result).toEqual({ cascadeId: 'fresh-cascade', resumed: false })
  })
})

describe('buildCancelCascadeInvocationRequest', () => {
  // [LIVE] step3-results.md probe cancel1: this exact body returned 200.
  it('defaults killBackgroundTasks to true, matching the live probe', () => {
    expect(buildCancelCascadeInvocationRequest('cascade-1')).toEqual({
      cascadeId: 'cascade-1',
      killBackgroundTasks: true
    })
  })

  it('honours an explicit killBackgroundTasks override', () => {
    expect(buildCancelCascadeInvocationRequest('cascade-1', false)).toEqual({
      cascadeId: 'cascade-1',
      killBackgroundTasks: false
    })
  })
})

describe('AntigravityCascadeClient.cancelInvocation', () => {
  it('calls CancelCascadeInvocation with the cascade id', async () => {
    const server = fakeServer()
    const c = client(server)

    await c.cancelInvocation('cascade-1')

    expect(server.callRpc).toHaveBeenCalledWith(
      'CancelCascadeInvocation',
      { cascadeId: 'cascade-1', killBackgroundTasks: true },
      expect.any(Number),
      undefined
    )
  })
})

// Plan step 4. The enum behind field 53 is exactly {UNSPECIFIED, ALLOW_ALL,
// DENY_ALL} -- no ASK value -- so "ask" is the ABSENCE of both auto fields.
// [DESCRIPTOR-ONLY]: no probe has ever sent anything but the default arm.
describe('interaction mode -> CascadeToolConfig fields 46/53', () => {
  const base = {
    cascadeId: 'cascade-1',
    text: 'hello',
    modelEnum: 'MODEL_PLACEHOLDER_M318',
    blocking: false,
    maxGeneratorInvocations: 40,
    userInteractionTimeoutSeconds: 30,
    toolOutputMaxBytes: 48_000
  }
  const toolConfig = (body: Record<string, unknown>): Record<string, unknown> =>
    (body.cascadeConfig as { plannerConfig: { toolConfig: Record<string, unknown> } }).plannerConfig
      .toolConfig

  it('an explicit auto-allow is byte-identical to omitting the mode (the default did not move)', () => {
    expect(buildSendUserCascadeMessageRequest({ ...base, interactionMode: 'auto-allow' })).toEqual(
      buildSendUserCascadeMessageRequest(base)
    )
  })

  it('ask omits BOTH auto fields rather than sending UNSPECIFIED, and keeps the rest of toolConfig', () => {
    expect(
      toolConfig(buildSendUserCascadeMessageRequest({ ...base, interactionMode: 'ask' }))
    ).toEqual({
      userInteractionTimeoutSeconds: 30,
      toolOutput: { maxOutputBytes: 48_000 }
    })
  })

  it('deny-all sends the DENY_ALL enum without the deprecated bool', () => {
    const tc = toolConfig(
      buildSendUserCascadeMessageRequest({ ...base, interactionMode: 'deny-all' })
    )
    expect(tc.autoInteractionBehavior).toBe('AUTO_INTERACTION_BEHAVIOR_DENY_ALL')
    expect(tc).not.toHaveProperty('autoAllowAllInteractions')
  })
})

describe('HandleCascadeUserInteraction', () => {
  // [DESCRIPTOR-ONLY] {cascadeId (1), interaction (2)}; identity fields sit
  // beside the oneof arm, not inside it.
  it('builds the request with the interaction body beside cascadeId', () => {
    expect(
      buildHandleCascadeUserInteractionRequest('cascade-1', {
        trajectoryId: 'traj-1',
        stepIndex: 5,
        runCommand: { confirm: true }
      })
    ).toEqual({
      cascadeId: 'cascade-1',
      interaction: { trajectoryId: 'traj-1', stepIndex: 5, runCommand: { confirm: true } }
    })
  })

  it('client method posts to the HandleCascadeUserInteraction RPC and forwards the abort signal', async () => {
    const server = fakeServer()
    const c = client(server)
    const ac = new AbortController()

    await c.handleUserInteraction(
      'cascade-1',
      { trajectoryId: 'traj-1', stepIndex: 5, permission: { allow: false } },
      undefined,
      ac.signal
    )

    expect(server.callRpc).toHaveBeenCalledWith(
      'HandleCascadeUserInteraction',
      {
        cascadeId: 'cascade-1',
        interaction: { trajectoryId: 'traj-1', stepIndex: 5, permission: { allow: false } }
      },
      expect.any(Number),
      ac.signal
    )
  })
})

describe('review fixes: sweep sharing and cancelled reattach', () => {
  it('makes a second session wait for a sweep already in progress before adding its workspace', async () => {
    const server = fakeServer('epoch-shared-sweep')
    const order: string[] = []
    let releaseSweep: () => void = () => undefined
    server.callRpc.mockImplementation(async (method: string, body: { workspace?: string }) => {
      if (method === 'GetWorkspaceInfos') {
        order.push('sweep-start')
        await new Promise<void>((resolve) => (releaseSweep = resolve))
        order.push('sweep-end')
        return { workspaceInfos: [] }
      }
      if (method === 'AddTrackedWorkspace') order.push(`add ${body.workspace}`)
      return {}
    })
    const first = client(server).ensureWorkspaceTracked('C:/a')
    const second = client(server).ensureWorkspaceTracked('C:/b')
    await vi.waitFor(() => expect(order).toContain('sweep-start'))
    // Neither add may go out while the sweep that frees slots is still running.
    expect(order).toEqual(['sweep-start'])
    releaseSweep()
    await Promise.all([first, second])
    expect(order.slice(0, 2)).toEqual(['sweep-start', 'sweep-end'])
    expect(order.filter((entry) => entry.startsWith('add'))).toHaveLength(2)
    expect(callsTo(server, 'GetWorkspaceInfos')).toHaveLength(1)
  })

  // A failed sweep used to be remembered as done for the server's lifetime,
  // so later sessions skipped the one thing that frees tracked-workspace slots.
  it('runs the sweep again for the next session when the first one failed', async () => {
    const server = fakeServer('epoch-failed-sweep')
    let failSweep = true
    server.callRpc.mockImplementation(async (method: string) => {
      if (method === 'GetWorkspaceInfos') {
        if (failSweep) throw new Error('Operation cancelled')
        return { workspaceInfos: [] }
      }
      return {}
    })
    await client(server).ensureWorkspaceTracked('C:/failed-a')
    failSweep = false
    await client(server).ensureWorkspaceTracked('C:/failed-b')
    expect(callsTo(server, 'GetWorkspaceInfos')).toHaveLength(2)
    // A sweep that worked is still shared for the rest of the epoch.
    await client(server).ensureWorkspaceTracked('C:/failed-c')
    expect(callsTo(server, 'GetWorkspaceInfos')).toHaveLength(2)
  })

  it('does not start a fresh cascade when the reattach was cancelled', async () => {
    const server = fakeServer('epoch-cancelled-reattach')
    const ac = new AbortController()
    server.callRpc.mockImplementation(async (method: string) => {
      if (method === 'LoadTrajectory') {
        ac.abort()
        throw new Error('Operation cancelled')
      }
      if (method === 'StartCascade') return { cascadeId: 'fresh-cascade' }
      return {}
    })
    await expect(
      client(server).ensureCascade({
        workspacePath: 'C:/proj',
        modelKeyOrEnum: 'MODEL_X',
        persistedCascadeId: 'old-cascade',
        abortSignal: ac.signal
      })
    ).rejects.toThrow('Operation cancelled')
    expect(callsTo(server, 'StartCascade')).toHaveLength(0)
  })
})

describe('conversation permission preset', () => {
  const send = (
    c: AntigravityCascadeClient,
    cascadeId: string,
    interactionMode?: 'ask' | 'auto-allow' | 'deny-all'
  ): Promise<void> =>
    c.sendUserCascadeMessage({
      cascadeId,
      text: 'hi',
      modelKeyOrEnum: 'MODEL_X',
      blocking: false,
      maxGeneratorInvocations: 1,
      userInteractionTimeoutSeconds: 30,
      toolOutputMaxBytes: 1000,
      ...(interactionMode ? { interactionMode } : {})
    })

  it('maps every mode that must see each command to REQUEST_REVIEW, and auto-allow to TURBO', () => {
    expect(permissionPresetFor('ask')).toBe('AGENT_PERMISSION_PRESET_REQUEST_REVIEW')
    expect(permissionPresetFor('deny-all')).toBe('AGENT_PERMISSION_PRESET_REQUEST_REVIEW')
    expect(permissionPresetFor('auto-allow')).toBe('AGENT_PERMISSION_PRESET_TURBO')
  })

  it('merges the preset into the annotations rather than replacing them', () => {
    expect(buildSetPermissionPresetRequest('c1', 'AGENT_PERMISSION_PRESET_TURBO')).toEqual({
      cascadeId: 'c1',
      annotations: { permissionPreset: 'AGENT_PERMISSION_PRESET_TURBO' },
      mergeAnnotations: true
    })
  })

  it('sets the preset before the first send, and again only when the mode changes', async () => {
    const server = fakeServer('epoch-preset-1')
    const c = client(server)
    await send(c, 'c1', 'ask')
    await send(c, 'c1', 'ask')
    expect(server.callRpc.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      'UpdateConversationAnnotations',
      'SendUserCascadeMessage',
      'SendUserCascadeMessage'
    ])
    await send(c, 'c1')
    expect(callsTo(server, 'UpdateConversationAnnotations')).toHaveLength(2)
    expect(callsTo(server, 'UpdateConversationAnnotations')[1][1]).toMatchObject({
      annotations: { permissionPreset: 'AGENT_PERMISSION_PRESET_TURBO' }
    })
  })

  it('sets it again after a respawn, and remembers it across clients', async () => {
    const server = fakeServer('epoch-preset-2')
    await send(client(server), 'c1', 'ask')
    await send(client(server), 'c1', 'ask')
    expect(callsTo(server, 'UpdateConversationAnnotations')).toHaveLength(1)
    server.endpointEpoch.mockReturnValue('epoch-preset-3')
    await send(client(server), 'c1', 'ask')
    expect(callsTo(server, 'UpdateConversationAnnotations')).toHaveLength(2)
  })

  it('still sends, and stops asking, on a server without conversation presets', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const server = fakeServer('epoch-preset-old')
    server.callRpc.mockImplementation(async (method: string) => {
      if (method === 'UpdateConversationAnnotations') {
        throw new Error(
          'HTTP 400: {"code":"failed_precondition","message":"failed_precondition: permission_preset: conversation-scoped permissions are not enabled"}'
        )
      }
      return {}
    })
    const c = client(server)
    await send(c, 'c1', 'ask')
    await send(c, 'c2', 'ask')
    expect(callsTo(server, 'UpdateConversationAnnotations')).toHaveLength(1)
    expect(callsTo(server, 'SendUserCascadeMessage')).toHaveLength(2)
  })

  it('still sends in auto-allow when the preset fails, and retries it next turn', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const server = fakeServer('epoch-preset-flaky')
    server.callRpc.mockImplementationOnce(async () => {
      throw new Error('socket hang up')
    })
    const c = client(server)
    await send(c, 'c1', 'auto-allow')
    await send(c, 'c1', 'auto-allow')
    expect(callsTo(server, 'UpdateConversationAnnotations')).toHaveLength(2)
    expect(callsTo(server, 'SendUserCascadeMessage')).toHaveLength(2)
  })

  // The conversation may still be on TURBO from an auto-allow turn. Sending
  // anyway would run commands unprompted in a chat the user set to ask.
  it.each(['ask', 'deny-all'] as const)(
    'does not send in %s mode when the switch to REQUEST_REVIEW fails',
    async (mode) => {
      const server = fakeServer(`epoch-preset-downgrade-${mode}`)
      const c = client(server)
      await send(c, 'c1', 'auto-allow')
      server.callRpc.mockImplementationOnce(async () => {
        throw new Error('Antigravity UpdateConversationAnnotations timed out')
      })
      await expect(send(c, 'c1', mode)).rejects.toThrow(/was not sent/)
      expect(callsTo(server, 'SendUserCascadeMessage')).toHaveLength(1)

      // Nothing was cached for the failed attempt: the next send asks again.
      await send(c, 'c1', mode)
      expect(callsTo(server, 'UpdateConversationAnnotations')).toHaveLength(3)
      expect(callsTo(server, 'SendUserCascadeMessage')).toHaveLength(2)
    }
  )

  it('lets a Stop during the preset call end the send', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const server = fakeServer('epoch-preset-abort')
    const ac = new AbortController()
    server.callRpc.mockImplementationOnce(async () => {
      ac.abort()
      throw new Error('Operation cancelled')
    })
    await expect(
      client(server).sendUserCascadeMessage(
        {
          cascadeId: 'c1',
          text: 'hi',
          modelKeyOrEnum: 'MODEL_X',
          blocking: false,
          maxGeneratorInvocations: 1,
          userInteractionTimeoutSeconds: 30,
          toolOutputMaxBytes: 1000
        },
        1000,
        ac.signal
      )
    ).rejects.toThrow('Operation cancelled')
    expect(callsTo(server, 'SendUserCascadeMessage')).toHaveLength(0)
    expect(warn).not.toHaveBeenCalled()
  })

  it('tells a refusal from any other failure', () => {
    expect(
      isConversationPresetUnsupportedError(
        new Error('HTTP 400: conversation-scoped permissions are not enabled')
      )
    ).toBe(true)
    expect(isConversationPresetUnsupportedError(new Error('HTTP 404: 404 page not found'))).toBe(
      true
    )
    expect(
      isConversationPresetUnsupportedError(
        new Error('HTTP 400: permission_preset NONE is not a conversation preset')
      )
    ).toBe(false)
    expect(isConversationPresetUnsupportedError(new Error('socket hang up'))).toBe(false)
  })
})
