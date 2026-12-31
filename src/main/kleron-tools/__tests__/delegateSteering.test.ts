import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { DelegateJobParams } from '../../services/delegate/DelegateJobService'
import { ollamaService } from '../../services/OllamaService'

// Verifies kleron_delegate steering wiring: jobKind/noTools/needs:['shell'] resolve into a plan
// whose tool surface and runtime reach DelegateJobService.start, and kleron_delegate_plan previews it.

const h = vi.hoisted(() => ({
  allowBash: false,
  checkReport: null as string | null,
  starts: [] as DelegateJobParams[],
  values: {} as Record<string, unknown>,
  reworkSpent: false
}))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) =>
      key in h.values
        ? h.values[key]
        : key === 'agents.delegator.allowBash'
          ? h.allowBash
          : undefined,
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
    cancelAll: () => ({ cancelled: [], alreadyFinished: [] }),
    takeCheckReport: () => h.checkReport,
    takeEarlierJobs: () => [],
    reworkBudgetSpent: () => h.reworkSpent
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
import { resolveOllamaRuntime } from '../../../shared/ollamaRuntime'

const ctx = (): KleronToolContext =>
  ({ conversationId: 'c1', emit: () => {}, cwd: tmpdir() }) as unknown as KleronToolContext

beforeEach(() => {
  h.starts.length = 0
  h.allowBash = false
  h.values = {}
  h.reworkSpent = false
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
    expect(params.runtime).toBeUndefined()
    expect(params.steering?.runtime).toMatchObject({
      think: 'off',
      numPredict: 2048
    })
    expect(parsed).toMatchObject({ runtime: { numPredict: 2048 } })
  })

  it('warn mode starts the job as asked and reports what was not applied', async () => {
    h.values['agents.delegator.steering.mode'] = 'warn'
    const args = { prompt: 'what does this emit?', jobKind: 'digest' as const, files: ['a.ts'] }
    const reply = JSON.parse((await delegate.handler(args, ctx())).content)
    const params = lastStart()
    expect(params.toolless).toBeUndefined()
    expect(params.steering?.runtime).toBeUndefined()
    expect(params.steering?.clauses).toEqual([])
    expect(reply.steering).toMatchObject({
      jobKind: 'digest',
      recommendedNotApplied: { toolless: true, runtime: { numPredict: 2048 } }
    })

    const { plan } = JSON.parse((await delegatePlan.handler(args, ctx())).content)
    expect(plan).toMatchObject({ toolless: false, recommended: { toolless: true } })

    await delegate.handler({ ...args, noTools: true, runtime: { think: 'on' } }, ctx())
    expect(lastStart()).toMatchObject({ toolless: true, runtime: { think: 'on' } })
  })

  it("caller's runtime reaches start alone; the reply reports the applied runtime", async () => {
    const spy = vi.spyOn(ollamaService, 'probeModel').mockResolvedValue({
      contextLength: 1_000_000,
      thinking: true,
      thinkLevels: false,
      tools: false
    })
    try {
      const reply = await delegate.handler(
        {
          prompt: 'edit it',
          jobKind: 'patch',
          needs: ['write'],
          runtime: { think: 'on', numCtx: 41000 }
        },
        ctx()
      )
      const parsed = JSON.parse(reply.content) as Record<string, unknown>
      expect(lastStart().runtime).toEqual({ think: 'on', numCtx: 41000 })
      expect(parsed).toMatchObject({
        runtime: { think: 'on', numCtx: 41000, numPredict: 3072 }
      })
      expect(parsed.steering).not.toHaveProperty('runtime')
    } finally {
      spy.mockRestore()
    }
  })

  it('carries verdicts on earlier jobs inside the JSON the chat parses', async () => {
    h.checkReport = 'dlg-1 failed: test: boom'
    const reply = await delegate.handler({ prompt: 'edit it', needs: ['write'] }, ctx())
    expect(JSON.parse(reply.content)).toMatchObject({ checkReport: 'dlg-1 failed: test: boom' })
    h.checkReport = null
    const next = await delegate.handler({ prompt: 'edit it', needs: ['write'] }, ctx())
    expect(JSON.parse(next.content)).not.toHaveProperty('checkReport')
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

  it('steering off: no plan runtime or clauses reach the job; caller runtime still does', async () => {
    h.values = { 'agents.delegator.steering.enabled': false }
    await delegate.handler(
      {
        prompt: 'edit src/a.ts',
        jobKind: 'patch',
        needs: ['write'],
        runtime: { numCtx: 41000 }
      },
      ctx()
    )
    const params = lastStart()
    expect(params.steering?.clauses).toEqual([])
    expect(params.steering?.runtime).toBeUndefined()
    expect(params.steering?.microSpec).toBeUndefined()
    expect(params.runtime).toEqual({ numCtx: 41000 })
    expect(params.writable).toBe(true)
  })

  it('steering off: explicit noTools still makes the job toolless', async () => {
    h.values = { 'agents.delegator.steering.enabled': false }
    await delegate.handler({ prompt: 'summarize it', jobKind: 'digest', noTools: true }, ctx())
    expect(lastStart().toolless).toBe(true)
  })

  it('a rework whose budget is spent warns in the start reply but still starts', async () => {
    h.reworkSpent = true
    const reply = await delegate.handler(
      { prompt: 'fix it again', needs: ['write'], reworkOf: 'dlg-x-3' },
      ctx()
    )
    const parsed = JSON.parse(reply.content) as Record<string, unknown>
    expect(parsed).toMatchObject({ status: 'started' })
    const steering = parsed.steering as { warnings: string[]; reworkBudgetSpent?: string }
    expect(steering.warnings).toContain('rework-budget-spent')
    expect(steering.reworkBudgetSpent).toBe(
      'This job already used its one rework. Fix the remaining failures directly, or re-run with a stronger model.'
    )
    expect(lastStart().steering?.jobKind).toBe('rework')
  })

  it("caller's runtime reaches start without the plan defaults merged in", async () => {
    await delegate.handler(
      {
        prompt: 'edit it',
        jobKind: 'patch',
        needs: ['write'],
        runtime: { think: 'on' }
      },
      ctx()
    )
    expect(lastStart().runtime).toEqual({ think: 'on' })
    expect(lastStart().steering?.runtime).toMatchObject({
      numPredict: 3072,
      think: 'off'
    })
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

describe('kleron test micro-spec gating', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'delegate-micro-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const ctxIn = (): KleronToolContext =>
    ({
      conversationId: 'c1',
      emit: () => {},
      cwd: dir,
      projectRoot: dir
    }) as unknown as KleronToolContext

  const domCall = {
    prompt: 'Write src/widget.dom.test.ts covering the panel',
    jobKind: 'greenfield' as const,
    needs: ['write'] as const
  }

  it('applies in a project with the mount helper, and drops the mount warning', async () => {
    const mountDir = join(dir, 'src/renderer/src/__tests__')
    mkdirSync(mountDir, { recursive: true })
    writeFileSync(join(mountDir, 'mount.ts'), 'export const mountInApp = () => {}\n')

    const reply = await delegatePlan.handler({ ...domCall, needs: ['write'] }, ctxIn())
    const parsed = JSON.parse(reply.content) as {
      plan: { microSpec?: string; warnings: string[] }
    }
    expect(parsed.plan.microSpec).toBe('kleron-tests')
    expect(parsed.plan.warnings).not.toContain('mount-not-preloaded')
  })

  it('does not apply in a project without the mount helper', async () => {
    const reply = await delegatePlan.handler({ ...domCall, needs: ['write'] }, ctxIn())
    const parsed = JSON.parse(reply.content) as {
      plan: { microSpec?: string; warnings: string[] }
    }
    expect(parsed.plan.microSpec).toBeUndefined()
    expect(parsed.plan.warnings).not.toContain('mount-not-preloaded')
  })

  it('warns in a Kleron-shaped project whose mount helper is missing', async () => {
    mkdirSync(join(dir, 'src/renderer/src/__tests__'), { recursive: true })
    const reply = await delegatePlan.handler({ ...domCall, needs: ['write'] }, ctxIn())
    const parsed = JSON.parse(reply.content) as {
      plan: { microSpec?: string; warnings: string[] }
    }
    expect(parsed.plan.microSpec).toBeUndefined()
    expect(parsed.plan.warnings).toContain('mount-not-preloaded')
  })
})

describe('kleron_delegate_plan', () => {
  it('is not named by kleron_delegate, because it is off by default', () => {
    const { description, inputSchema } = delegate
    const schema = JSON.stringify(z.toJSONSchema(z.object(inputSchema)))
    expect(description + schema).not.toContain(delegatePlan.name)
  })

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

  it('shows the spent-budget warning in the preview plan', async () => {
    h.reworkSpent = true
    const reply = await delegatePlan.handler(
      { prompt: 'fix it again', needs: ['write'], reworkOf: 'dlg-x-3' },
      ctx()
    )
    const parsed = JSON.parse(reply.content) as {
      plan: { jobKind: string; warnings: string[] }
      reworkBudgetSpent?: string
    }
    expect(parsed.plan.jobKind).toBe('rework')
    expect(parsed.plan.warnings).toContain('rework-budget-spent')
    expect(parsed.reworkBudgetSpent).toContain('stronger model')
  })

  const MODEL = 'qwen4:35b-a3b-q4_K_M'
  const setProfile = (): void => {
    h.values = {
      'ollama.modelProfiles': {
        [MODEL]: { numCtx: 20000, surfaces: { delegate: { numPredict: 9999 } } }
      },
      'ollama.numCtx': 65536
    }
  }

  it('shows the effective runtime and where each field came from', async () => {
    setProfile()
    const spy = vi.spyOn(ollamaService, 'probeModel').mockResolvedValue({
      contextLength: 1_000_000,
      thinking: true,
      thinkLevels: true,
      tools: false
    })
    try {
      const reply = await delegatePlan.handler(
        { prompt: 'edit it', jobKind: 'patch', needs: ['write'] },
        ctx()
      )
      const parsed = JSON.parse(reply.content) as {
        effectiveRuntime: Record<string, { value: unknown; source: string }>
      }
      expect(parsed.effectiveRuntime).toEqual({
        numCtx: { value: 20000, source: 'profile' },
        numPredict: { value: 9999, source: 'profile-delegate' },
        think: { value: 'low', source: 'steering' }
      })
    } finally {
      spy.mockRestore()
    }
  })

  it('preview applies the think fallback and the context clamp like the runner', async () => {
    h.values = { 'ollama.numCtx': 65536, 'agents.delegator.steering.enabled': false }
    const spy = vi
      .spyOn(ollamaService, 'probeModel')
      .mockResolvedValue({ contextLength: 4096, thinking: true, thinkLevels: true, tools: false })
    try {
      const reply = await delegatePlan.handler(
        { prompt: 'edit it', jobKind: 'patch', needs: ['write'] },
        ctx()
      )
      const parsed = JSON.parse(reply.content) as {
        effectiveRuntime: Record<string, { value: unknown; source: string }>
      }
      expect(parsed.effectiveRuntime.numCtx).toEqual({ value: 4096, source: 'fallback' })
      expect(parsed.effectiveRuntime.think).toEqual({ value: 'low', source: 'fallback' })
    } finally {
      spy.mockRestore()
    }
  })

  it("the caller's runtime outranks the profile in the preview", async () => {
    setProfile()
    const spy = vi.spyOn(ollamaService, 'probeModel').mockResolvedValue({
      contextLength: 1_000_000,
      thinking: true,
      thinkLevels: false,
      tools: false
    })
    try {
      const reply = await delegatePlan.handler(
        {
          prompt: 'edit it',
          jobKind: 'patch',
          needs: ['write'],
          runtime: { numCtx: 41000, think: 'on' }
        },
        ctx()
      )
      const parsed = JSON.parse(reply.content) as {
        effectiveRuntime: Record<string, { value: unknown; source: string }>
      }
      expect(parsed.effectiveRuntime.numCtx).toEqual({ value: 41000, source: 'caller' })
      expect(parsed.effectiveRuntime.think).toEqual({ value: true, source: 'caller' })
      expect(parsed.effectiveRuntime.numPredict).toEqual({
        value: 9999,
        source: 'profile-delegate'
      })
    } finally {
      spy.mockRestore()
    }
  })

  it("steering leaves the context to the user's setting", async () => {
    h.values = { 'ollama.numCtx': 65536 }
    const reply = await delegatePlan.handler(
      { prompt: 'edit it', jobKind: 'patch', needs: ['write'] },
      ctx()
    )
    const { effectiveRuntime } = JSON.parse(reply.content)
    expect(effectiveRuntime.numCtx).toEqual({ value: 65536, source: 'fallback' })
    expect(effectiveRuntime.numPredict).toEqual({ value: 3072, source: 'steering' })
  })

  it('the preview agrees with the resolver the runner uses', async () => {
    setProfile()
    const spy = vi.spyOn(ollamaService, 'probeModel').mockResolvedValue({
      contextLength: 1_000_000,
      thinking: true,
      thinkLevels: false,
      tools: false
    })
    const reply = await delegatePlan.handler(
      {
        prompt: 'edit it',
        jobKind: 'patch',
        needs: ['write'],
        runtime: { think: 'on' }
      },
      ctx()
    )
    spy.mockRestore()
    const parsed = JSON.parse(reply.content) as {
      effectiveRuntime: Record<string, { value: unknown; source: string }>
    }
    const steering = { numPredict: 3072, think: 'off' as const }
    const rt = resolveOllamaRuntime(
      MODEL,
      'delegate',
      h.values['ollama.modelProfiles'],
      {},
      { thinking: true, thinkLevels: false, contextLength: 1_000_000 },
      { think: 'on' },
      steering
    )
    expect(parsed.effectiveRuntime.numCtx.value).toBe(rt.numCtx)
    expect(parsed.effectiveRuntime.numPredict.value).toBe(rt.numPredict)
    expect(parsed.effectiveRuntime.think.value).toBe(rt.think)
    expect(rt.think).toBe(true)
  })
})
