import { describe, expect, it } from 'vitest'
import type { SubagentStep } from '@shared/streamEvents'
import { createStepItemsBuilder, type StepRenderItem } from '../subagentStepItems'
import { groupRoundParts, type RoundInnerPart } from '../useMessageSegments'

const html = (s: SubagentStep): string => `<p>${s.text}</p>`

/** Reference output: the full rebuild SubagentDetail ran on every step. */
function fullRebuild(steps: SubagentStep[]): StepRenderItem[] {
  const items: StepRenderItem[] = []
  let current: { part: RoundInnerPart; sourceIndex: number }[] = []
  const flush = (): void => {
    if (current.length === 0) return
    for (const g of groupRoundParts(current.map((c) => c.part))) {
      let key: string | undefined
      if (g.kind === 'tool-card' && g.toolUse.callId) key = g.toolUse.callId
      else if (g.kind === 'tool-result' && g.part.callId) key = g.part.callId
      if (!key) {
        const targetPart =
          g.kind === 'tool-card' ? g.toolUse : g.kind === 'thinking' ? g.parts[0] : g.part
        const found = current.find((c) => c.part === targetPart)
        key = `step-${found !== undefined ? found.sourceIndex : items.length}`
      }
      items.push({ key, kind: 'group', group: g })
    }
    current = []
  }
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]
    if (s.kind === 'text') {
      flush()
      if (s.text) items.push({ key: s.callId || `step-${i}`, kind: 'text', html: html(s) })
      continue
    }
    if (s.kind === 'tool-use') {
      const toolInput =
        s.toolInput && typeof s.toolInput === 'object'
          ? (s.toolInput as Record<string, unknown>)
          : undefined
      current.push({
        part: {
          type: 'tool-use',
          toolName: s.toolName ?? 'unknown',
          callId: s.callId,
          summary: s.toolName ?? s.text ?? 'Tool call',
          ...(toolInput && { toolInput })
        },
        sourceIndex: i
      })
      continue
    }
    current.push({
      part: { type: 'tool-result', callId: s.callId, content: s.text ?? '', isError: s.isError },
      sourceIndex: i
    })
  }
  flush()
  return items
}

/** Appends like the backgroundTasks store: in place, batch-trimming 100 from the front past 600. */
function append(steps: SubagentStep[], step: SubagentStep): void {
  steps.push(step)
  if (steps.length > 600) steps.splice(0, steps.length - 500)
}

function feedAndCompare(all: SubagentStep[]): void {
  const build = createStepItemsBuilder(html)
  const steps: SubagentStep[] = []
  for (const step of all) {
    append(steps, step)
    expect(build(steps)).toEqual(fullRebuild(steps))
  }
}

const use = (callId?: string, toolName = 'Read', toolInput?: unknown): SubagentStep => ({
  kind: 'tool-use',
  timestamp: 0,
  toolName,
  callId,
  toolInput
})
const res = (callId?: string, text = 'ok', isError?: boolean): SubagentStep => ({
  kind: 'tool-result',
  timestamp: 0,
  callId,
  text,
  isError
})
const text = (t: string): SubagentStep => ({ kind: 'text', timestamp: 0, text: t })

describe('createStepItemsBuilder', () => {
  it('pairs results with their uses as steps arrive', () => {
    feedAndCompare([
      text('starting'),
      use('a'),
      use('b'),
      res('b'),
      res('a'),
      text('mid'),
      use(),
      res(),
      use(),
      use(),
      res(),
      res('orphan'),
      text(''),
      use('c'),
      res('c'),
      res('c')
    ])
  })

  it('lets a callId-less use take an id-bearing result before a matching later use', () => {
    feedAndCompare([use('x'), use(), res('x'), use('x'), res('x'), res('x')])
  })

  it('regroups a run with delegate spawn and await cards', () => {
    const all = [
      use('s', 'mcp__kleron__kleron_delegate', { prompt: 'do it' }),
      res('s', JSON.stringify({ jobId: 'job1' })),
      use('w', 'mcp__kleron__kleron_delegate_await', { jobId: 'job1' }),
      use('r'),
      res('r'),
      res('w', JSON.stringify({ success: true, result: 'done' })),
      text('after'),
      use('z'),
      res('z')
    ]
    feedAndCompare(all)
    const items = createStepItemsBuilder(html)(all)
    expect(items.map((i) => i.key)).toEqual(['s', 'r', 'step-6', 'z'])
    expect(items[0]).toMatchObject({ group: { awaitResult: { success: true, result: 'done' } } })
  })

  it('matches the full rebuild through front trims', () => {
    const all: SubagentStep[] = []
    for (let i = 0; i < 1400; i++) {
      if (i % 37 === 0) all.push(text(`t${i}`))
      else if (i % 2 === 0) all.push(use(`c${i}`))
      else all.push(res(`c${i - 1}`))
    }
    feedAndCompare(all)
  })

  it('matches the full rebuild on random step sequences', () => {
    let seed = 7
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    for (let round = 0; round < 40; round++) {
      const all: SubagentStep[] = []
      for (let i = 0; i < 120; i++) {
        const id = rand(4) === 0 ? undefined : `id${rand(6)}`
        const r = rand(10)
        all.push(
          r < 1 ? text(rand(2) ? 'x' : '') : r < 5 ? use(id) : res(id, `r${i}`, rand(5) === 0)
        )
      }
      feedAndCompare(all)
    }
  })

  it('starts over when given a different array', () => {
    const build = createStepItemsBuilder(html)
    build([use('a'), res('a')])
    const next = [text('fresh')]
    expect(build(next)).toEqual(fullRebuild(next))
    expect(build([])).toEqual([])
  })

  it('keeps built items when steps are appended to a list that started empty', () => {
    const build = createStepItemsBuilder(html)
    const steps: SubagentStep[] = []
    build(steps)
    steps.push(use('a'), res('a'))
    const card = build(steps)[0]
    steps.push(use('b'))
    expect(build(steps)[0]).toBe(card)
  })

  it('returns the same array when nothing was appended', () => {
    const build = createStepItemsBuilder(html)
    const steps = [use('a')]
    expect(build(steps)).toBe(build(steps))
  })
})
