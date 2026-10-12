// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_PROBE_RPCS,
  contractErrorMessage,
  isMissingMethodError,
  runCascadeContractCheck,
  trackedWorkspaceLimitFrom,
  type CascadeContractDeps,
  type CascadeContractReport
} from '../cascadeContract'
import type { AntigravityModelInfo } from '../AntigravityServerManager'
import { TRACKED_WORKSPACE_LIMIT } from '../AntigravityCascadeClient'

// Error messages exactly as callRpc formats the live responses (WS21-24 E8).
const MISSING = 'Antigravity GetCascadeTrajectorySteps HTTP 404: 404 page not found\n'
const UNKNOWN_ID =
  'Antigravity GetCascadeTrajectorySteps HTTP 500: {"code":"unknown","message":"trajectory not found"}'

const model = (key: string, enumValue = 'MODEL_PLACEHOLDER_M1'): AntigravityModelInfo => ({
  key,
  enum: enumValue,
  displayName: key
})

function fakeDeps(overrides: Partial<CascadeContractDeps> = {}): CascadeContractDeps {
  return {
    callRpc: async (method: string) => {
      if (method === 'GetServerConfiguration') {
        // The live shape (WS21-24 E5): fields sit inside `config`.
        return { config: { standalone: true, antigravityHub: true, maxNumTrackedWorkspaces: 10 } }
      }
      throw new Error(UNKNOWN_ID)
    },
    getAvailableModels: async () =>
      new Map([['gemini-3.8-flash-high', model('gemini-3.8-flash-high')]]),
    ideVersion: async () => '2.17.0',
    defaultModelKey: 'gemini-3.8-flash-high',
    owned: false,
    now: () => 1_700_000_000_000,
    ...overrides
  }
}

const failing = (method: string, msg: string): CascadeContractDeps['callRpc'] => {
  const base = fakeDeps().callRpc
  return async (m, body, timeoutMs) => {
    if (m === method) throw new Error(msg)
    return base(m, body, timeoutMs)
  }
}

describe('isMissingMethodError', () => {
  it('matches only what a missing method actually returns', () => {
    expect(isMissingMethodError(new Error(MISSING))).toBe(true)
    expect(
      isMissingMethodError(new Error('Antigravity X HTTP 404: {"code":"unimplemented"}'))
    ).toBe(true)
    expect(
      isMissingMethodError(new Error('Antigravity X HTTP 415: unsupported content type'))
    ).toBe(true)
  })

  it('does not treat a method answering the probe as missing', () => {
    expect(isMissingMethodError(new Error(UNKNOWN_ID))).toBe(false)
    expect(isMissingMethodError(new Error('Antigravity X HTTP 404: {"code":"not_found"}'))).toBe(
      false
    )
    expect(isMissingMethodError(new Error('ECONNRESET'))).toBe(false)
  })
})

describe('runCascadeContractCheck', () => {
  it('probes only read-only methods, and GetCascadeTrajectorySteps is the required one', () => {
    expect(CONTRACT_PROBE_RPCS.map((p) => [p.method, p.required])).toEqual([
      ['GetServerConfiguration', false],
      ['GetCascadeTrajectorySteps', true]
    ])
  })

  it('reports a healthy server like the live IDE hub', async () => {
    const report = await runCascadeContractCheck(fakeDeps())
    expect(report).toEqual({
      checkedAt: 1_700_000_000_000,
      owned: false,
      ideVersion: '2.17.0',
      rpcs: { GetServerConfiguration: 'ok', GetCascadeTrajectorySteps: 'ok' },
      serverConfig: { standalone: true, antigravityHub: true, maxNumTrackedWorkspaces: 10 },
      modelCount: 1,
      defaultModelAvailable: true,
      problems: [],
      fatal: false
    })
  })

  it('keeps only the known config fields of the right type', async () => {
    const report = await runCascadeContractCheck(
      fakeDeps({
        callRpc: async (method) =>
          method === 'GetServerConfiguration'
            ? {
                config: {
                  maxNumTrackedWorkspaces: '20',
                  appDataDir: '/home/u/.gemini',
                  standalone: true
                }
              }
            : {}
      })
    )
    expect(report.serverConfig).toEqual({ standalone: true })
  })

  it('is fatal when the required method is missing', async () => {
    const report = await runCascadeContractCheck(
      fakeDeps({ callRpc: failing('GetCascadeTrajectorySteps', MISSING) })
    )
    expect(report.rpcs.GetCascadeTrajectorySteps).toBe('missing')
    expect(report.fatal).toBe(true)
    expect(report.problems).toContain('required RPC GetCascadeTrajectorySteps is missing')
  })

  it('is not fatal when an optional method is missing', async () => {
    const report = await runCascadeContractCheck(
      fakeDeps({ callRpc: failing('GetServerConfiguration', MISSING) })
    )
    expect(report.rpcs.GetServerConfiguration).toBe('missing')
    expect(report.serverConfig).toBeNull()
    expect(report.fatal).toBe(false)
  })

  it('records a network failure on the required method without making it fatal', async () => {
    const report = await runCascadeContractCheck(
      fakeDeps({ callRpc: failing('GetCascadeTrajectorySteps', 'ECONNRESET') })
    )
    expect(report.rpcs.GetCascadeTrajectorySteps).toBe('error')
    expect(report.problems).toContain('required RPC GetCascadeTrajectorySteps failed: ECONNRESET')
    expect(report.fatal).toBe(false)
  })

  it('reports catalog problems without making them fatal', async () => {
    const empty = await runCascadeContractCheck(
      fakeDeps({ getAvailableModels: async () => new Map() })
    )
    expect(empty.problems).toContain('model catalog is empty')
    const failed = await runCascadeContractCheck(
      fakeDeps({
        getAvailableModels: async () => Promise.reject(new Error('HTTP 401: unauthorized'))
      })
    )
    expect(failed.problems).toContain('model catalog unavailable: HTTP 401: unauthorized')
    expect(empty.fatal || failed.fatal).toBe(false)
  })

  it('matches the default model the way resolveModelEnum does, so a keyed entry with no enum is not available', async () => {
    const report = await runCascadeContractCheck(
      fakeDeps({
        getAvailableModels: async () =>
          new Map([['gemini-3.8-flash-high', model('gemini-3.8-flash-high', '')]])
      })
    )
    expect(report.defaultModelAvailable).toBe(false)
    expect(report.problems).toContain('default model gemini-3.8-flash-high is not in the catalog')
  })

  it('never throws when the version lookup fails', async () => {
    const report = await runCascadeContractCheck(
      fakeDeps({ ideVersion: async () => Promise.reject(new Error('no exe')) })
    )
    expect(report.ideVersion).toBeNull()
  })
})

describe('trackedWorkspaceLimitFrom', () => {
  const report = (max?: number): CascadeContractReport =>
    ({
      serverConfig: max === undefined ? null : { maxNumTrackedWorkspaces: max }
    }) as CascadeContractReport
  it("uses the server's cap when it is a positive integer, else the fallback", () => {
    expect(trackedWorkspaceLimitFrom(report(20), TRACKED_WORKSPACE_LIMIT)).toBe(20)
    expect(trackedWorkspaceLimitFrom(report(0), TRACKED_WORKSPACE_LIMIT)).toBe(
      TRACKED_WORKSPACE_LIMIT
    )
    expect(trackedWorkspaceLimitFrom(report(), TRACKED_WORKSPACE_LIMIT)).toBe(
      TRACKED_WORKSPACE_LIMIT
    )
    expect(trackedWorkspaceLimitFrom(null, TRACKED_WORKSPACE_LIMIT)).toBe(TRACKED_WORKSPACE_LIMIT)
  })
})

describe('contractErrorMessage', () => {
  const fatal = (ideVersion: string | null): CascadeContractReport =>
    ({
      ideVersion,
      rpcs: { GetCascadeTrajectorySteps: 'missing', GetServerConfiguration: 'missing' }
    }) as unknown as CascadeContractReport

  it('names the missing required method and the version', () => {
    expect(contractErrorMessage(fatal('2.17.0'))).toBe(
      'Antigravity 2.17.0 no longer offers GetCascadeTrajectorySteps, which Kleron needs to run Gemini chats. Update Kleron, or report this with your Antigravity version.'
    )
  })

  it('leaves the version out when unknown', () => {
    expect(contractErrorMessage(fatal(null))).toMatch(
      /^Antigravity no longer offers GetCascadeTrajectorySteps,/
    )
  })
})
