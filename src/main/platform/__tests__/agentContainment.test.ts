import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  formatAgentOomMessage,
  formatMemoryLimit,
  resolveMemoryLimitBytes
} from '../../../shared/agentMemory'
import {
  createAgentContainment,
  DEFAULT_UNGATED_TASKS_MAX,
  parseMemoryPeakBytes,
  parseSystemdProperties,
  setAgentContainmentForTests,
  type AgentContainmentDeps,
  type ContainmentDiagnosticEntry
} from '../agentContainment'
import { runOneShotCli } from '../../services/delegate/cliRunner'
import { spawnAcpProcess } from '../../adapters/acp/acpProcess'

const GIB = 1024 * 1024 * 1024
const MIB = 1024 * 1024

describe('agentMemory helpers', () => {
  it('resolves auto memory limit to ~25% of RAM rounded to 512 MiB with sensible bounds', () => {
    // 60.47 GiB host (the WS16-32 incident machine) -> 15 GiB
    expect(resolveMemoryLimitBytes('auto', 61921 * MIB)).toBe(15 * GIB)
    expect(resolveMemoryLimitBytes('auto', 64 * GIB)).toBe(16 * GIB)
    expect(resolveMemoryLimitBytes('auto', 32 * GIB)).toBe(8 * GIB)
    expect(resolveMemoryLimitBytes('auto', 16 * GIB)).toBe(4 * GIB)
    expect(resolveMemoryLimitBytes('auto', 8 * GIB)).toBe(2 * GIB)
    // 4 GiB host stays at 2 GiB (50% floor); tiny 1 GiB VM caps at 512 MiB
    expect(resolveMemoryLimitBytes('auto', 4 * GIB)).toBe(2 * GIB)
    expect(resolveMemoryLimitBytes('auto', 1 * GIB)).toBe(512 * MIB)
    // High-RAM hosts cap auto at 32 GiB unless explicitly raised
    expect(resolveMemoryLimitBytes('auto', 256 * GIB)).toBe(32 * GIB)
  })

  it('parses explicit size presets, handles off, and falls back to auto on invalid strings', () => {
    expect(resolveMemoryLimitBytes('off', 64 * GIB)).toBeNull()
    expect(resolveMemoryLimitBytes('OFF', 64 * GIB)).toBeNull()
    expect(resolveMemoryLimitBytes('2G', 64 * GIB)).toBe(2 * GIB)
    expect(resolveMemoryLimitBytes('16G', 64 * GIB)).toBe(16 * GIB)
    expect(resolveMemoryLimitBytes('48G', 64 * GIB)).toBe(48 * GIB)
    expect(resolveMemoryLimitBytes('256M', 64 * GIB)).toBe(256 * MIB)
    expect(resolveMemoryLimitBytes('nonsense', 32 * GIB)).toBe(8 * GIB)
  })

  it('formats limits and OOM messages readably', () => {
    expect(formatMemoryLimit(15 * GIB)).toBe('15 GiB')
    expect(formatMemoryLimit(15.5 * GIB)).toBe('15.5 GiB')
    expect(formatMemoryLimit(512 * MIB)).toBe('512 MiB')
    const msg = formatAgentOomMessage('Antigravity', 15 * GIB, 15.1 * GIB)
    expect(msg).toContain('Antigravity was stopped')
    expect(msg).toContain('15 GiB')
    expect(msg).toContain('15.1 GiB')
    expect(msg).toContain('Settings → Providers → Agent Memory Limit')
  })
})

describe('systemd property parsers', () => {
  it('parses key=value lines from systemctl show', () => {
    const props = parseSystemdProperties(
      'ActiveState=failed\nResult=oom-kill\nMemoryPeak=16106127360\n'
    )
    expect(props).toEqual({
      ActiveState: 'failed',
      Result: 'oom-kill',
      MemoryPeak: '16106127360'
    })
  })

  it('ignores unset or sentinel MemoryPeak values', () => {
    expect(parseMemoryPeakBytes(undefined)).toBeUndefined()
    expect(parseMemoryPeakBytes('[not set]')).toBeUndefined()
    expect(parseMemoryPeakBytes('infinity')).toBeUndefined()
    expect(parseMemoryPeakBytes('18446744073709551615')).toBeUndefined()
    expect(parseMemoryPeakBytes('0')).toBeUndefined()
    expect(parseMemoryPeakBytes('134217728')).toBe(134217728)
  })
})

function makeDeps(overrides: Partial<AgentContainmentDeps> = {}): {
  deps: AgentContainmentDeps
  warnings: string[]
  diagnostics: ContainmentDiagnosticEntry[]
  probe: ReturnType<typeof vi.fn<AgentContainmentDeps['probeSystemd']>>
  queryUnit: ReturnType<typeof vi.fn<AgentContainmentDeps['queryUnit']>>
  resetFailedUnit: ReturnType<typeof vi.fn<AgentContainmentDeps['resetFailedUnit']>>
  sleep: ReturnType<typeof vi.fn<AgentContainmentDeps['sleep']>>
} {
  const warnings: string[] = []
  const diagnostics: ContainmentDiagnosticEntry[] = []
  const probe = vi.fn<AgentContainmentDeps['probeSystemd']>(
    overrides.probeSystemd ?? (() => ({ ok: true }))
  )
  const queryUnit = vi.fn<AgentContainmentDeps['queryUnit']>(
    overrides.queryUnit ??
      (async () => ({
        ActiveState: 'inactive',
        Result: 'success'
      }))
  )
  const resetFailedUnit = vi.fn<AgentContainmentDeps['resetFailedUnit']>(overrides.resetFailedUnit)
  const sleep = vi.fn<AgentContainmentDeps['sleep']>(overrides.sleep ?? (async () => {}))
  const deps: AgentContainmentDeps = {
    platform: 'linux',
    totalmem: () => 64 * GIB,
    pid: 4242,
    getMemoryLimitSetting: () => 'auto',
    warn: (m) => warnings.push(m),
    recordDiagnostic: (e) => diagnostics.push(e),
    ...overrides,
    probeSystemd: probe,
    queryUnit,
    resetFailedUnit,
    sleep
  }
  return { deps, warnings, diagnostics, probe, queryUnit, resetFailedUnit, sleep }
}

describe('createAgentContainment', () => {
  it('wraps Linux spawns in a transient systemd user scope with MemoryMax, MemorySwapMax=0, OOMPolicy=kill, and generous TasksMax', () => {
    const { deps, probe, warnings } = makeDeps()
    const containment = createAgentContainment(deps)

    const wrapped = containment.wrap(
      { command: 'agy', args: ['acp', '--disable-telemetry'] },
      { role: 'acp-agy', sessionKey: 'conv-1' }
    )

    expect(probe).toHaveBeenCalledTimes(1)
    expect(warnings).toEqual([])
    expect(wrapped.command).toBe('systemd-run')
    expect(wrapped.scope).not.toBeNull()
    expect(wrapped.scope?.unitName).toBe('kleron-agent-acp-agy-4242-1.scope')
    expect(wrapped.scope?.memoryLimitBytes).toBe(16 * GIB)
    expect(wrapped.args).toEqual([
      '--user',
      '--scope',
      '--quiet',
      '--unit=kleron-agent-acp-agy-4242-1.scope',
      '--description=Kleron agent (acp-agy)',
      '-p',
      'MemoryAccounting=yes',
      '-p',
      `MemoryMax=${16 * GIB}`,
      '-p',
      'MemorySwapMax=0',
      '-p',
      'OOMPolicy=kill',
      '-p',
      `TasksMax=${DEFAULT_UNGATED_TASKS_MAX}`,
      '--',
      'agy',
      'acp',
      '--disable-telemetry'
    ])
  })

  it('omits TasksMax for gated sessions so policy hooks cannot starve (WS61-10)', () => {
    const { deps } = makeDeps()
    const containment = createAgentContainment(deps)

    const wrapped = containment.wrap(
      { command: 'codex', args: ['app-server', '--listen', 'stdio://'] },
      { role: 'codex', sessionKey: 'conv-gated', gated: true }
    )

    expect(wrapped.command).toBe('systemd-run')
    expect(wrapped.args.join(' ')).not.toContain('TasksMax=')
    expect(wrapped.args).toContain(`MemoryMax=${16 * GIB}`)
    expect(wrapped.args).toContain('MemorySwapMax=0')
    expect(wrapped.args).toContain('OOMPolicy=kill')
    expect(wrapped.args.slice(-4)).toEqual(
      ['--', 'codex', 'app-server', '--listen', 'stdio://'].slice(-4)
    )
  })

  it('falls back to unwrapped spawns with a one-time warning and diagnostic when systemd user manager is unavailable', () => {
    const { deps, probe, warnings, diagnostics } = makeDeps({
      probeSystemd: () => ({ ok: false, reason: 'Failed to connect to bus: No medium found' })
    })
    const containment = createAgentContainment(deps)

    const first = containment.wrap({ command: 'claude', args: ['--print'] }, { role: 'claude' })
    const second = containment.wrap({ command: 'codex', args: ['app-server'] }, { role: 'codex' })

    expect(first).toEqual({ command: 'claude', args: ['--print'], scope: null })
    expect(second).toEqual({ command: 'codex', args: ['app-server'], scope: null })
    expect(probe).toHaveBeenCalledTimes(1)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('systemd user scopes unavailable')
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      level: 'warn',
      tag: 'process:containment-unavailable',
      data: { reason: 'Failed to connect to bus: No medium found' }
    })
  })

  it('passes through untouched with no probe or warning when disabled (off) or on non-Linux platforms', () => {
    const offCtx = makeDeps({ getMemoryLimitSetting: () => 'off' })
    const offRes = createAgentContainment(offCtx.deps).wrap(
      { command: 'claude', args: [] },
      { role: 'claude' }
    )
    expect(offRes).toEqual({ command: 'claude', args: [], scope: null })
    expect(offCtx.probe).not.toHaveBeenCalled()
    expect(offCtx.warnings).toEqual([])

    for (const platform of ['darwin', 'win32'] as const) {
      const ctx = makeDeps({ platform })
      const res = createAgentContainment(ctx.deps).wrap(
        { command: 'claude', args: [] },
        { role: 'claude' }
      )
      expect(res).toEqual({ command: 'claude', args: [], scope: null })
      expect(ctx.probe).not.toHaveBeenCalled()
      expect(ctx.warnings).toEqual([])
    }
  })

  it('detects Result=oom-kill, waits briefly while systemd transitions out of active, resets failed unit, and caches result', async () => {
    let calls = 0
    const { deps, queryUnit, resetFailedUnit, sleep } = makeDeps({
      queryUnit: async (): Promise<Record<string, string>> => {
        calls++
        if (calls === 1) return { ActiveState: 'active', Result: 'success' }
        return {
          ActiveState: 'failed',
          Result: 'oom-kill',
          MemoryPeak: String(16 * GIB)
        }
      }
    })
    const containment = createAgentContainment(deps)
    const wrapped = containment.wrap({ command: 'agy', args: ['acp'] }, { role: 'acp-agy' })

    const first = await wrapped.scope!.inspectExit({ code: null, signal: 'SIGKILL' })
    const second = await wrapped.scope!.inspectExit({ code: null, signal: 'SIGKILL' })

    expect(first).toEqual({
      oomKilled: true,
      unitResult: 'oom-kill',
      memoryPeakBytes: 16 * GIB,
      memoryLimitBytes: 16 * GIB,
      unitName: 'kleron-agent-acp-agy-4242-1.scope'
    })
    expect(second).toEqual(first)
    expect(queryUnit).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledTimes(1)
    expect(resetFailedUnit).toHaveBeenCalledWith('kleron-agent-acp-agy-4242-1.scope')
  })

  it('skips systemctl queries on clean exit code 0 with no signal', async () => {
    const { deps, queryUnit, resetFailedUnit } = makeDeps()
    const containment = createAgentContainment(deps)
    const wrapped = containment.wrap({ command: 'claude', args: [] }, { role: 'claude' })

    const res = await wrapped.scope!.inspectExit({ code: 0, signal: null })
    expect(res.oomKilled).toBe(false)
    expect(queryUnit).not.toHaveBeenCalled()
    expect(resetFailedUnit).not.toHaveBeenCalled()
  })

  it('records structured process:agent-oom-kill diagnostics', () => {
    const { deps, diagnostics } = makeDeps()
    const containment = createAgentContainment(deps)

    containment.recordOom({
      role: 'acp-agy',
      conversationId: 'conv-42',
      unitName: 'kleron-agent-acp-agy-4242-1.scope',
      memoryLimitBytes: 15 * GIB,
      memoryPeakBytes: 15 * GIB
    })

    expect(diagnostics).toEqual([
      {
        level: 'error',
        tag: 'process:agent-oom-kill',
        msg: 'Agent CLI scope exceeded memory limit and was OOM-killed',
        data: {
          role: 'acp-agy',
          conversationId: 'conv-42',
          unitName: 'kleron-agent-acp-agy-4242-1.scope',
          memoryLimitBytes: 15 * GIB,
          memoryPeakBytes: 15 * GIB
        }
      }
    ])
  })
})

describe('cliRunner OOM reporting integration', () => {
  afterEach(() => {
    setAgentContainmentForTests(null)
  })

  it('surfaces an actionable OOM error when a contained delegate process is OOM-killed', async () => {
    const recorded: unknown[] = []
    const scope = {
      unitName: 'kleron-agent-delegate-node-1-1.scope',
      memoryLimitBytes: 64 * MIB,
      role: 'delegate-node',
      inspectExit: vi.fn(async () => ({
        oomKilled: true,
        unitResult: 'oom-kill',
        memoryPeakBytes: 64 * MIB,
        memoryLimitBytes: 64 * MIB,
        unitName: 'kleron-agent-delegate-node-1-1.scope'
      }))
    }
    setAgentContainmentForTests({
      wrap: (target) => ({ command: target.command, args: target.args, scope }),
      recordOom: (d) => recorded.push(d)
    })

    // Run a tiny real node process that exits non-zero so cliRunner invokes scope.inspectExit.
    const result = await runOneShotCli({
      brand: 'claude',
      command: process.execPath,
      args: ['-e', 'process.exit(137)'],
      grants: { allowBash: false, writable: false, toolless: false },
      model: 'claude:haiku',
      cwd: process.cwd(),
      stdin: '',
      parse: () => ({ ok: false, error: 'generic parse error' })
    })

    expect(result.success).toBe(false)
    expect(result.error).toContain('exceeded Kleron')
    expect(result.error).toContain('64 MiB')
    expect(result.error).toContain('Settings → Providers → Agent Memory Limit')
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({
      unitName: 'kleron-agent-delegate-node-1-1.scope',
      memoryLimitBytes: 64 * MIB
    })
  })

  it('propagates OOM metadata through spawnAcpProcess when the child exits abnormally', async () => {
    const scope = {
      unitName: 'kleron-agent-acp-agy-1-1.scope',
      memoryLimitBytes: 128 * MIB,
      role: 'acp-agy',
      inspectExit: vi.fn(async () => ({
        oomKilled: true,
        unitResult: 'oom-kill',
        memoryPeakBytes: 128 * MIB,
        memoryLimitBytes: 128 * MIB,
        unitName: 'kleron-agent-acp-agy-1-1.scope'
      }))
    }
    setAgentContainmentForTests({
      wrap: (target) => ({ command: target.command, args: target.args, scope }),
      recordOom: vi.fn()
    })

    const proc = spawnAcpProcess({
      command: process.execPath,
      args: ['-e', 'process.exit(137)'],
      cwd: process.cwd(),
      containment: { role: 'acp-agy', sessionKey: 'conv-1', gated: true },
      onStderrLine: () => {}
    })

    const exit = await proc.exited
    expect(exit.code).toBe(137)
    expect(exit.oom).toEqual({
      oomKilled: true,
      unitResult: 'oom-kill',
      memoryPeakBytes: 128 * MIB,
      memoryLimitBytes: 128 * MIB,
      unitName: 'kleron-agent-acp-agy-1-1.scope'
    })
  })
})
