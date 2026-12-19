import { describe, expect, it, vi } from 'vitest'
import {
  CHECKPOINT_SENTINEL,
  applyCheckpoint,
  calibrateCharsPerToken,
  checkpointSummaryOf,
  estimateHistoryTokens,
  hydrateHistory,
  isCheckpointMessage,
  planCheckpoint,
  pruneToolResults,
  replaceCheckpointSummary,
  replayView,
  runCheckpoint,
  type CheckpointDeps,
  type TokenBudget
} from '../compaction'
import { TOOL_IMAGES_PREFIX, type ChatMessage } from '../request'

const BIG = 'x'.repeat(2_000)

/** One tool round: an assistant call and its reply. */
function round(n: number, output = BIG): ChatMessage[] {
  return [
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: `c${n}`, type: 'function', function: { name: 'read_file', arguments: '{}' } }
      ]
    },
    { role: 'tool', tool_call_id: `c${n}`, tool_name: 'read_file', content: output }
  ]
}

const budget = (contextLimit?: number): TokenBudget => ({
  contextLimit,
  charsPerToken: 4,
  overheadChars: 0
})

describe('Stage 1: pruneToolResults', () => {
  it('keeps the last N tool rounds verbatim and stubs older large outputs', () => {
    const history: ChatMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'go' },
      ...round(1),
      ...round(2, 'small output'),
      ...round(3),
      ...round(4),
      { role: 'assistant', content: 'done' }
    ]
    const view = pruneToolResults(history, 2)
    // round 1 is old and large: stubbed with its name and size
    expect(view[3].content).toBe(
      '[read_file output pruned (2000 chars) — re-run the tool if you need it]'
    )
    // round 2 is old but small: kept
    expect(view[5].content).toBe('small output')
    // rounds 3 and 4 are the newest two: kept
    expect(view[7].content).toBe(BIG)
    expect(view[9].content).toBe(BIG)
    // prose and user turns are never touched
    expect(view[1]).toBe(history[1])
    expect(view[10]).toBe(history[10])
    // non-destructive: the history keeps the full output
    expect(history[3].content).toBe(BIG)
  })

  it('prunes nothing while there are no more rounds than it keeps', () => {
    const history: ChatMessage[] = [{ role: 'user', content: 'go' }, ...round(1), ...round(2)]
    expect(pruneToolResults(history, 4)).toEqual(history)
  })

  it('always keeps the most recent tool exchange', () => {
    const history: ChatMessage[] = [{ role: 'user', content: 'go' }, ...round(1), ...round(2)]
    const view = pruneToolResults(history, 0)
    expect(view[2].content).toContain('pruned')
    expect(view[4].content).toBe(BIG)
  })

  it('drops the images of older tool image turns', () => {
    const history: ChatMessage[] = [
      { role: 'user', content: 'go' },
      ...round(1),
      {
        role: 'user',
        content: `${TOOL_IMAGES_PREFIX} screenshot]`,
        images: [{ mimeType: 'image/png', base64: 'AAAA' }]
      },
      ...round(2)
    ]
    const view = pruneToolResults(history, 1)
    expect(view[3]).toEqual({
      role: 'user',
      content: `${TOOL_IMAGES_PREFIX} screenshot] (image omitted; pruned)`
    })
  })

  it('replayView prunes only from 60% of the window', () => {
    const history: ChatMessage[] = [{ role: 'user', content: 'go' }, ...round(1), ...round(2)]
    // ~1000 tokens of history
    expect(replayView(history, budget(10_000), 1)).toBe(history)
    expect(replayView(history, budget(undefined), 1)).toBe(history)
    const view = replayView(history, budget(1_500), 1)
    expect(view).not.toBe(history)
    expect(view[2].content).toContain('pruned')
  })
})

describe('estimates', () => {
  it('counts content, tool calls and images', () => {
    const tokens = estimateHistoryTokens(
      [
        {
          role: 'user',
          content: 'abcd'.repeat(10),
          images: [{ mimeType: 'image/png', base64: '' }]
        }
      ],
      { charsPerToken: 4, overheadChars: 40 }
    )
    expect(tokens).toBe(20 + 800)
  })

  it('ignores calibration outside sane bounds', () => {
    expect(calibrateCharsPerToken(3_500, 1_000)).toBe(3.5)
    expect(calibrateCharsPerToken(10_000, 100)).toBeNull()
    expect(calibrateCharsPerToken(0, 100)).toBeNull()
  })
})

/** A chat of `n` user turns, each with an answer. */
function chat(n: number, size = 400): { history: ChatMessage[]; turns: Set<ChatMessage> } {
  const history: ChatMessage[] = [{ role: 'system', content: 'sys' }]
  const turns = new Set<ChatMessage>()
  for (let i = 1; i <= n; i++) {
    const user: ChatMessage = {
      role: 'user',
      content: `ask ${i} src/file${i}.ts ${'q'.repeat(size)}`
    }
    turns.add(user)
    history.push(user, { role: 'assistant', content: `answer ${i} ${'a'.repeat(size)}` })
  }
  return { history, turns }
}

describe('Stage 2: planCheckpoint', () => {
  it('keeps at least the minimum tail and folds the rest', () => {
    const { history, turns } = chat(5)
    const plan = planCheckpoint(history, (m) => turns.has(m), budget(undefined), 2)
    // system stays; turns 1–3 fold; turns 4–5 stay
    expect(plan).toEqual({ start: 1, tailStart: 7 })
  })

  it('returns null when there is nothing older than the tail', () => {
    const { history, turns } = chat(2)
    expect(planCheckpoint(history, (m) => turns.has(m), budget(undefined), 2)).toBeNull()
    expect(planCheckpoint(history, (m) => turns.has(m), budget(undefined), 1)).not.toBeNull()
  })

  it('grows the tail while it fits a quarter of the window, still folding one turn', () => {
    const { history, turns } = chat(5, 40)
    const plan = planCheckpoint(history, (m) => turns.has(m), budget(1_000_000), 2)
    expect(plan).toEqual({ start: 1, tailStart: 3 })
  })
})

describe('Stage 2: runCheckpoint', () => {
  function deps(summary: string | null | Error): CheckpointDeps & {
    summarize: ReturnType<typeof vi.fn>
    persist: ReturnType<typeof vi.fn>
  } {
    return {
      summarize: vi.fn(async () => {
        if (summary instanceof Error) throw summary
        return summary === null ? null : { text: summary, model: 'cheap-model' }
      }),
      persist: vi.fn(() => 'cp-1')
    }
  }

  it('folds older turns into one summary message and stores it', async () => {
    const { history, turns } = chat(5)
    const tail = history[7]
    const d = deps('## Goal\nShip it')
    const onStart = vi.fn()
    const outcome = await runCheckpoint(
      {
        messages: history,
        isUserTurn: (m) => turns.has(m),
        budget: budget(1_000),
        trigger: 'auto',
        minKeepTurns: 2,
        onStart
      },
      d
    )
    expect(onStart).toHaveBeenCalledOnce()
    expect(outcome).toMatchObject({
      status: 'done',
      summary: '## Goal\nShip it',
      checkpointId: 'cp-1',
      model: 'cheap-model',
      fallback: false
    })
    if (outcome.status !== 'done') throw new Error('unreachable')
    expect(outcome.postTokens).toBeLessThan(outcome.preTokens)
    expect(history).toHaveLength(1 + 1 + 4)
    expect(history[0].content).toBe('sys')
    expect(isCheckpointMessage(history[1])).toBe(true)
    expect(checkpointSummaryOf(history[1])).toBe('## Goal\nShip it')
    expect(history[2]).toBe(tail)
    expect(d.persist).toHaveBeenCalledWith(
      expect.objectContaining({ tailTurn: tail, trigger: 'auto', model: 'cheap-model' })
    )
    // the summarizer read the folded turns
    const prompt = d.summarize.mock.calls[0][0] as string
    expect(prompt).toContain('User: ask 1')
    expect(prompt).not.toContain('ask 4')
  })

  it('passes the focus into the prompt', async () => {
    const { history, turns } = chat(3)
    const d = deps('ok')
    await runCheckpoint(
      {
        messages: history,
        isUserTurn: (m) => turns.has(m),
        budget: budget(10_000),
        trigger: 'manual',
        focus: 'the auth bug',
        minKeepTurns: 1
      },
      d
    )
    expect(d.summarize.mock.calls[0][0]).toContain('focus on: the auth bug')
  })

  it.each([
    ['no model answers', null],
    ['the model call throws', new Error('offline')]
  ])('falls back to the plain digest when %s', async (_label, result) => {
    const { history, turns } = chat(4)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const outcome = await runCheckpoint(
      {
        messages: history,
        isUserTurn: (m) => turns.has(m),
        budget: budget(10_000),
        trigger: 'auto',
        minKeepTurns: 2
      },
      deps(result)
    )
    warn.mockRestore()
    expect(outcome).toMatchObject({ status: 'done', fallback: true })
    if (outcome.status !== 'done') throw new Error('unreachable')
    expect(outcome.summary).toContain('## What was asked')
    expect(outcome.summary).toContain('src/file1.ts')
    expect(outcome).not.toHaveProperty('model')
    expect(isCheckpointMessage(history[1])).toBe(true)
  })

  it('rolls the previous summary into the next one', async () => {
    const { history, turns } = chat(4)
    applyCheckpoint(history, { start: 1, tailStart: 3 }, 'FIRST SUMMARY')
    const d = deps('second')
    await runCheckpoint(
      {
        messages: history,
        isUserTurn: (m) => turns.has(m),
        budget: budget(10_000),
        trigger: 'auto',
        minKeepTurns: 2
      },
      d
    )
    expect(d.summarize.mock.calls[0][0]).toContain('FIRST SUMMARY')
    expect(history.filter(isCheckpointMessage)).toHaveLength(1)
    expect(checkpointSummaryOf(history[1])).toBe('second')
  })

  it('keeps a plan-mode block through the fold', () => {
    const { history } = chat(3)
    const plan: ChatMessage = { role: 'system', content: '<kleron_plan_mode> plan only' }
    history.splice(2, 0, plan)
    applyCheckpoint(history, { start: 1, tailStart: 6 }, 'S')
    expect(history[1].content.startsWith(CHECKPOINT_SENTINEL)).toBe(true)
    expect(history[2]).toBe(plan)
  })

  it('skips without a model call when there is nothing to fold', async () => {
    const { history, turns } = chat(2)
    const d = deps('x')
    const outcome = await runCheckpoint(
      {
        messages: history,
        isUserTurn: (m) => turns.has(m),
        budget: budget(10_000),
        trigger: 'auto',
        minKeepTurns: 2
      },
      d
    )
    expect(outcome.status).toBe('skipped')
    expect(d.summarize).not.toHaveBeenCalled()
  })

  it('replaceCheckpointSummary swaps an edited summary in', () => {
    const { history } = chat(3)
    applyCheckpoint(history, { start: 1, tailStart: 3 }, 'old')
    expect(replaceCheckpointSummary(history, 'edited')).toBe(true)
    expect(checkpointSummaryOf(history[1])).toBe('edited')
    expect(replaceCheckpointSummary(chat(1).history, 'x')).toBe(false)
  })
})

describe('resume hydration', () => {
  const stored = [
    { id: 'm1', role: 'user' as const, content: 'first ask' },
    { id: 'm2', role: 'agent' as const, content: 'first answer' },
    { id: 'm3', role: 'system' as const, content: 'Context compacted' },
    { id: 'm4', role: 'user' as const, content: 'second ask' },
    { id: 'm5', role: 'agent' as const, content: 'second answer' },
    { id: 'm6', role: 'agent' as const, content: 'background note' },
    { id: 'm7', role: 'user' as const, content: 'the turn being sent now' }
  ]

  it('rebuilds from the latest checkpoint and the messages after it', () => {
    const { messages, userTurnIds } = hydrateHistory(stored, {
      upToMessageId: 'm3',
      summary: 'SUMMARY'
    })
    expect(isCheckpointMessage(messages[0])).toBe(true)
    expect(checkpointSummaryOf(messages[0])).toBe('SUMMARY')
    expect(messages.slice(1)).toEqual([
      { role: 'user', content: 'second ask' },
      { role: 'assistant', content: 'second answer\n\nbackground note' }
    ])
    expect([...userTurnIds.values()]).toEqual(['m4'])
  })

  it('replays the whole chat when there is no checkpoint', () => {
    const { messages } = hydrateHistory(stored, null)
    expect(messages[0]).toEqual({ role: 'user', content: 'first ask' })
    expect(messages.some(isCheckpointMessage)).toBe(false)
    // system rows are skipped; the trailing unanswered user turn is left off
    expect(messages.at(-1)?.role).toBe('assistant')
    expect(messages).toHaveLength(4)
  })

  it('replays the whole chat when the checkpoint points at a deleted message', () => {
    const { messages } = hydrateHistory(stored, { upToMessageId: 'gone', summary: 'S' })
    expect(messages.some(isCheckpointMessage)).toBe(false)
    expect(messages[0].content).toBe('first ask')
  })
})
