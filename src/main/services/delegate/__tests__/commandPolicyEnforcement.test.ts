// `commandPolicy.test.ts` proves the decision function is right. This proves it
// is actually *wired*: that `makeRunTool` consults the policy before a refused
// command can reach `dispatchToolCall` (and from there `spawn(..., shell: true)`).
// A correct policy nobody calls is worth nothing.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const dispatchToolCall = vi.fn(async () => ({ content: 'dispatched', isError: false }))

// `delegate/index` is electron-bound; stub the seams so the dispatcher under
// test can be imported without an electron runtime ([[vitest-no-electron-stub]]).
vi.mock('../../../adapters/http-agentic/tools/dispatcher', () => ({ dispatchToolCall }))
vi.mock('../../SettingsService', () => ({ settingsService: { get: vi.fn(() => true) } }))
vi.mock('../../projectState', () => ({ getCurrentProjectPath: vi.fn(() => '/project') }))
vi.mock('../../WikiService', () => ({
  wikiService: { read: vi.fn(() => null), search: vi.fn(() => []) }
}))
// WS23 wired the router, route log and agent-session lookups into the same
// module; none are exercised by the dispatcher under test, so stub each seam
// at its boundary rather than dragging sqlite/electron/session adapters in.
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => '/tmp') } }))
vi.mock('../../ChatDatabase', () => ({ hashProjectPath: vi.fn(() => 'project-hash') }))
vi.mock('../../AgentSessionService', () => ({ agentSessionService: {} }))
vi.mock('../routeLogDb', () => ({ routeLogStore: {} }))
// The CLI shell-gate hook route; the in-process dispatcher never opens one.
vi.mock('../../KleronMcpService', () => ({ kleronMcpService: { openGate: vi.fn() } }))
vi.mock('../roster', () => ({
  routeDeps: vi.fn(),
  ladderStatus: vi.fn(),
  suggestRouterLadder: vi.fn()
}))

const { makeRunTool } = await import('../index')

/** Invoke the delegate tool dispatcher with a `bash` call, allowBash on. */
async function runBash(command: string): Promise<{ content: string; isError?: boolean }> {
  const runTool = makeRunTool('/project', new AbortController().signal, true, 'ollama')
  return runTool({
    id: 'call_1',
    type: 'function',
    function: { name: 'bash', arguments: JSON.stringify({ command }) }
  })
}

describe('makeRunTool — command policy enforcement', () => {
  beforeEach(() => dispatchToolCall.mockClear())

  it.each([
    'npm run format && git push --force',
    'npx vitest run $(git rev-parse HEAD)',
    'git reset --hard origin/main',
    'npm install left-pad',
    'rm -rf src',
    'npm run format\ngit push'
  ])('refuses %j without ever reaching the dispatcher', async (command) => {
    const result = await runBash(command)
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/^Refused:/)
    // The load-bearing assertion: no spawn, not even a rejected one.
    expect(dispatchToolCall).not.toHaveBeenCalled()
  })

  it('passes an allowlisted command through to the dispatcher unchanged', async () => {
    const result = await runBash('npm run format:check')
    expect(result.isError).toBe(false)
    expect(dispatchToolCall).toHaveBeenCalledOnce()
    expect(dispatchToolCall).toHaveBeenCalledWith(
      'bash',
      { command: 'npm run format:check' },
      expect.objectContaining({ cwd: '/project' })
    )
  })

  it('still refuses bash outright when the setting is off, before the policy runs', async () => {
    const runTool = makeRunTool('/project', new AbortController().signal, false, 'ollama')
    const result = await runTool({
      id: 'call_1',
      type: 'function',
      function: { name: 'bash', arguments: JSON.stringify({ command: 'npm run format' }) }
    })
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/disabled for delegates/)
    expect(dispatchToolCall).not.toHaveBeenCalled()
  })

  it('leaves non-shell tools untouched by the policy', async () => {
    const runTool = makeRunTool('/project', new AbortController().signal, true, 'ollama')
    const result = await runTool({
      id: 'call_1',
      type: 'function',
      function: { name: 'read_file', arguments: JSON.stringify({ path: 'package.json' }) }
    })
    expect(result.isError).toBe(false)
    expect(dispatchToolCall).toHaveBeenCalledOnce()
  })

  it('refuses a bash call whose arguments are not valid JSON', async () => {
    const runTool = makeRunTool('/project', new AbortController().signal, true, 'ollama')
    const result = await runTool({
      id: 'call_1',
      type: 'function',
      function: { name: 'bash', arguments: '{not json' }
    })
    expect(result.isError).toBe(true)
    expect(dispatchToolCall).not.toHaveBeenCalled()
  })

  it('logs the brand tag when a bash call is refused', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await runBash('git push --force')
      const lines = warnSpy.mock.calls.map((call) => String(call[0]))
      expect(lines.some((line) => line.includes('brand=ollama'))).toBe(true)
    } finally {
      warnSpy.mockRestore()
    }
  })
})
