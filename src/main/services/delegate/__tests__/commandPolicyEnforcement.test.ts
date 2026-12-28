// Proves the policy is wired: `makeRunTool` must consult it before a refused command can reach
// `dispatchToolCall`.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const dispatchToolCall = vi.fn(async () => ({ content: 'dispatched', isError: false }))

const diag = vi.hoisted(() => ({
  records: [] as Array<{
    level: string
    tag: string
    msg: string
    data?: Record<string, unknown>
  }>
}))
vi.mock('../../../diagnostics/record', () => ({
  recordDiagnostic: (r: (typeof diag.records)[number]) => {
    diag.records.push(r)
    return true
  }
}))

vi.mock('../../../adapters/http-agentic/tools/dispatcher', () => ({ dispatchToolCall }))
vi.mock('../../SettingsService', () => ({ settingsService: { get: vi.fn(() => true) } }))
vi.mock('../../projectState', () => ({ getCurrentProjectPath: vi.fn(() => '/project') }))
vi.mock('../../WikiService', () => ({
  wikiService: { read: vi.fn(() => null), search: vi.fn(() => []) }
}))

vi.mock('electron', () => ({ app: { getPath: vi.fn(() => '/tmp') } }))
vi.mock('../../ChatDatabase', () => ({ hashProjectPath: vi.fn(() => 'project-hash') }))
vi.mock('../../AgentSessionService', () => ({ agentSessionService: {} }))
vi.mock('../routeLogDb', () => ({ routeLogStore: {} }))

vi.mock('../../KleronMcpService', () => ({ kleronMcpService: { openGate: vi.fn() } }))
vi.mock('../roster', () => ({
  routeDeps: vi.fn(),
  ladderStatus: vi.fn(),
  suggestRouterLadder: vi.fn()
}))

const { makeRunTool } = await import('../index')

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

  it('records the brand when a bash call is refused', async () => {
    diag.records.length = 0
    await runBash('git push --force')
    expect(diag.records.some((r) => r.tag === 'gate:policy' && r.data?.brand === 'ollama')).toBe(
      true
    )
  })
})
