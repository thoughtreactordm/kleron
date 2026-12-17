import { tmpdir } from 'os'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DelegateJobParams } from '../../services/delegate/DelegateJobService'

// kleron_delegate steering wiring (Wave 1 + card 01MA2JZZ…): jobKind/noTools/
// needs:['shell'] resolve into a plan; the plan's tool surface and merged
// runtime reach DelegateJobService.start; kleron_delegate_plan previews it.

const h = vi.hoisted(() => ({
  allowBash: false,
  starts: [] as DelegateJobParams[]
}))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'agents.delegator.allowBash' ? h.allowBash : undefined),
    getMode: () => 'advanced'
  }
}))
vi.mock('../../services/delegate', () => ({
  delegateJobService: {
    start: (params: DelegateJobParams) => {
      h.starts.push(params)
      return `dlg-test-${h.starts.length}`
    },
    await: async () => null,
    status: () => [],
    cancel: () => {},
    cancelAll: () => ({ cancelled: [], alreadyFinished: [] })
  },
  resolveDelegateModel: async () => ({
    id: 'ollama:qwen4:35b-a3b-q4_K_M',
    source: 'explicit'
  }),
  previewDelegateRoute: async () => ({ routed: false, reasons: [], fallback: null }),
  knownDelegateIds: () => ({ ids: [], ollamaDown: false }),
  describeDelegateIds: () => ''
}))

import { delegate, delegatePlan } from '../delegate'
import type { KleronToolContext } from '../core'

const ctx = (): KleronToolContext =>
  ({ conversationId: 'c1', emit: () => {}, cwd: tmpdir() }) as unknown as KleronToolContext

beforeEach(() => {
  h.starts.length = 0
  h.allowBash = false
})

const lastStart = (): DelegateJobParams => h.starts[h.starts.length - 1]

describe('kleron_delegate steering', () => {
  it('digest kind: toolless + disallowBash + plan runtime reach start; reply summarizes the plan', async () => {
    const reply = await delegate.handler(
      { prompt: 'what does this emit?', jobKind: 'digest', files: ['a.ts'] },
      ctx()
    )
    expect(reply.isError).toBe(false)
    const parsed = JSON.parse(reply.content) as Record<string, unknown>
    expect(parsed).toMatchObject({ status: 'started', steering: { jobKind: 'digest' } })
    const params = lastStart()
    expect(params.toolless).toBe(true)
    expect(params.disallowBash).toBe(true)
    expect(params.steering?.jobKind).toBe('digest')
    expect(params.runtime).toMatchObject({ think: 'off', numCtx: 32768, numPredict: 2048 })
  })

  it('noTools with write or shell is refused before any job starts', async () => {
    const write = await delegate.handler(
      { prompt: 'edit it', noTools: true, needs: ['write'] },
      ctx()
    )
    expect(write.isError).toBe(true)
    expect(write.content).toMatch(/cannot combine/)
    const shell = await delegate.handler(
      { prompt: 'run it', noTools: true, needs: ['shell'] },
      ctx()
    )
    expect(shell.isError).toBe(true)
    expect(h.starts).toHaveLength(0)
  })

  it("needs: ['shell'] clears disallowBash only when the global allow is on", async () => {
    await delegate.handler(
      { prompt: 'run the tests', jobKind: 'patch', needs: ['write', 'shell'] },
      ctx()
    )
    expect(lastStart().disallowBash).toBe(true)
    expect(lastStart().steering?.warnings).toContain('shell-not-allowed-globally')

    h.allowBash = true
    await delegate.handler(
      { prompt: 'run the tests', jobKind: 'patch', needs: ['write', 'shell'] },
      ctx()
    )
    expect(lastStart().disallowBash).toBeUndefined()
    expect(lastStart().steering?.disallowBash).toBe(false)
  })

  it('without the shell opt-in, shell stays withheld even when globally allowed', async () => {
    h.allowBash = true
    await delegate.handler({ prompt: 'edit it', jobKind: 'patch', needs: ['write'] }, ctx())
    expect(lastStart().disallowBash).toBe(true)
  })

  it("caller's runtime wins per field over the plan defaults", async () => {
    await delegate.handler(
      {
        prompt: 'edit it',
        jobKind: 'patch',
        needs: ['write'],
        runtime: { think: 'on' }
      },
      ctx()
    )
    expect(lastStart().runtime).toMatchObject({ think: 'on', numCtx: 32768, numPredict: 3072 })
  })

  it('omitted jobKind is inferred and named in the reply', async () => {
    const reply = await delegate.handler(
      { prompt: 'summarize these files', files: ['a.ts', 'b.ts'] },
      ctx()
    )
    const parsed = JSON.parse(reply.content) as { steering: Record<string, unknown> }
    expect(parsed.steering).toMatchObject({ jobKind: 'digest', inferred: true })
  })
})

describe('kleron_delegate_plan', () => {
  it('previews the plan (inference included) and starts nothing', async () => {
    const reply = await delegatePlan.handler(
      {
        prompt: 'src/a.ts: "x" → "y"\nsrc/b.ts: "x" → "y"',
        needs: ['write']
      },
      ctx()
    )
    expect(reply.isError).toBe(false)
    const parsed = JSON.parse(reply.content) as {
      model: string
      plan: { jobKind: string; writable: boolean }
    }
    expect(parsed.model).toBe('ollama:qwen4:35b-a3b-q4_K_M')
    expect(parsed.plan.jobKind).toBe('sweep')
    expect(parsed.plan.writable).toBe(true)
    expect(h.starts).toHaveLength(0)
  })
})
