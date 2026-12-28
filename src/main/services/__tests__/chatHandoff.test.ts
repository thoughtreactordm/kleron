// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { ChatMessagePart } from '../../../shared/chat'
import type { CompactionCheckpoint, PersistedChatMessage } from '../../../shared/chatDb'
import type { BuildHandoffRequest } from '../../../shared/chatHandoff'
import { STOP_MARKER_TOKEN } from '../../../shared/chatStopMarker'
import { NO_OUTPUT_PLACEHOLDER, TOOL_CALLS_ONLY_PLACEHOLDER } from '../../../shared/chatTranscript'
import {
  buildHandoffContext,
  DEFAULT_HANDOFF_KEEP_RECENT_TURNS,
  DEFAULT_HANDOFF_VERBATIM_TOKEN_BUDGET,
  formatHandoffMessage,
  type HandoffBuilderDeps,
  type HandoffDiagnosticData
} from '../chatHandoff'

let seq = 0

function msg(
  overrides: Partial<PersistedChatMessage> & Pick<PersistedChatMessage, 'id' | 'role'>
): PersistedChatMessage {
  return {
    conversationId: 'conv-1',
    content: '',
    displayContent: null,
    timestamp: '2026-12-26T12:00:00.000Z',
    terminalId: null,
    agentLabel: overrides.role === 'agent' ? 'Claude Opus' : null,
    agentIcon: null,
    agentBrand: overrides.role === 'agent' ? 'claude' : null,
    agentModel: overrides.role === 'agent' ? 'claude-opus-5' : null,
    sortOrder: ++seq,
    parts: [],
    ...overrides
  }
}

function makeDeps(opts: {
  messages: PersistedChatMessage[]
  checkpoint?: CompactionCheckpoint | null
  summarize?: HandoffBuilderDeps['summarize']
  settings?: Partial<ReturnType<HandoffBuilderDeps['getSettings']>>
}): {
  deps: HandoffBuilderDeps
  diagCalls: Array<{ level: 'info' | 'warn'; msg: string; data: HandoffDiagnosticData }>
  summarizeSpy: ReturnType<typeof vi.fn>
} {
  const diagCalls: Array<{ level: 'info' | 'warn'; msg: string; data: HandoffDiagnosticData }> = []
  const summarizeSpy = vi.fn(
    opts.summarize ?? (async () => ({ text: '## Goal\nCondensed brief', model: 'cheap-model' }))
  )
  const deps: HandoffBuilderDeps = {
    getMessages: () => opts.messages,
    getLatestCheckpoint: () => opts.checkpoint ?? null,
    summarize: summarizeSpy,
    getSettings: () => ({
      mode: 'auto',
      verbatimTokenBudget: DEFAULT_HANDOFF_VERBATIM_TOKEN_BUDGET,
      keepRecentTurns: DEFAULT_HANDOFF_KEEP_RECENT_TURNS,
      ...opts.settings
    }),
    recordDiag: (level, message, data) => {
      diagCalls.push({ level, msg: message, data })
    }
  }
  return { deps, diagCalls, summarizeSpy }
}

function baseReq(overrides: Partial<BuildHandoffRequest> = {}): BuildHandoffRequest {
  return {
    conversationId: 'conv-1',
    targetBrand: 'openai',
    targetAgentLabel: 'Codex',
    ...overrides
  }
}

describe('chatHandoff part-aware serialization (§4.2)', () => {
  it('serializes every ChatMessagePart type safely without thinking, base64, or multi-KB stdout', async () => {
    const giantStdout = 'STDOUT_LINE\n'.repeat(1_000)
    const giantError = 'E'.repeat(500)
    const rawPatch = '@@ -1,50 +1,50 @@\n' + '+added line\n'.repeat(200)
    const base64Image = 'data:image/png;base64,' + 'A'.repeat(2_000)
    const base64Thumb = 'data:image/webp;base64,' + 'B'.repeat(2_000)

    const userParts: ChatMessagePart[] = [
      {
        type: 'image',
        dataUri: base64Image,
        filename: 'layout-bug.png',
        mediaType: 'image/png',
        caption: 'Broken sidebar'
      },
      {
        type: 'kanban-card',
        taskId: 'WS73-2',
        title: 'Handoff context builder',
        status: 'In Progress',
        priority: 'high',
        labels: ['ws73', 'chat']
      },
      {
        type: 'context-card',
        cardType: 'code-selection',
        title: 'chatHandoff.ts',
        filePath: 'src/main/services/chatHandoff.ts',
        line: 42,
        fullText: 'FULL_TEXT_SHOULD_NOT_BE_INLINED',
        thumbnailDataUri: base64Thumb
      }
    ]

    const agent1Parts: ChatMessagePart[] = [
      { type: 'thinking', text: 'SECRET_CHAIN_OF_THOUGHT_MUST_NEVER_LEAK' },
      { type: 'text', text: 'I will inspect the files and plan the fix.' },
      {
        type: 'tool-use',
        callId: 'r1',
        toolName: 'Read',
        summary: 'Read: src/a.ts',
        filePath: 'src/a.ts'
      },
      { type: 'tool-result', callId: 'r1', content: giantStdout },
      {
        type: 'tool-use',
        callId: 'r2',
        toolName: 'Read',
        summary: 'Read: src/b.ts',
        filePath: 'src/b.ts'
      },
      { type: 'tool-result', callId: 'r2', content: giantStdout },
      {
        type: 'plan',
        status: 'approved',
        content: '# Old Plan\n- [x] Step 1\n- [ ] Step 2 (superseded)'
      }
    ]

    const agent2Parts: ChatMessagePart[] = [
      { type: 'thinking', text: 'SECOND_SECRET_THOUGHT' },
      { type: 'text', text: 'Applied edits and ran tests.' },
      {
        type: 'tool-use',
        callId: 'e1',
        toolName: 'Edit',
        summary: 'Edit: src/foo.ts',
        filePath: 'src/foo.ts'
      },
      { type: 'tool-result', callId: 'e1', content: giantStdout },
      {
        type: 'tool-use',
        callId: 'b1',
        toolName: 'Bash',
        summary: 'Bash: npm test',
        toolInput: { command: 'npm test' }
      },
      { type: 'tool-result', callId: 'b1', content: giantError, isError: true, exitCode: 1 },
      {
        type: 'diff-card',
        baselineSha: 'abc123',
        cwd: '/repo',
        files: [
          { filePath: 'src/a.ts', patch: rawPatch, additions: 14, deletions: 3 },
          { filePath: 'src/b.ts', patch: rawPatch, additions: 2, deletions: 1 }
        ],
        omitted: { files: 1, additions: 5, deletions: 0 }
      },
      {
        type: 'plan',
        status: 'approved',
        filePath: '.kleron/plans/handoff.md',
        content: '# Active Plan\n- [x] Build builder\n- [ ] Wire IPC'
      },
      {
        type: 'artifact',
        artifactId: '01abc-arch',
        artifactType: 'mermaid',
        title: 'Handoff Flow',
        version: 2
      },
      {
        type: 'multiple-choice',
        choices: [
          { key: 'a', text: 'Keep verbatim' },
          { key: 'b', text: 'Summarize' }
        ],
        selectedKey: 'a'
      },
      { type: 'binary-choice', selectedKey: 'yes' },
      { type: 'error', text: 'Transient timeout occurred' },
      { type: 'compaction-divider', trigger: 'auto', summary: '' },
      {
        type: 'handoff-divider',
        fromAgentLabel: 'Claude',
        toAgentLabel: 'Codex',
        mode: 'verbatim',
        turnsIncluded: 1,
        estimatedTokens: 100
      },
      {
        type: 'handoff-link',
        direction: 'from',
        conversationId: 'parent-1',
        conversationTitle: 'Parent'
      }
    ]

    const messages: PersistedChatMessage[] = [
      msg({ id: 'u1', role: 'user', content: 'Please fix the handoff bug.', parts: userParts }),
      msg({
        id: 'a1',
        role: 'agent',
        content: 'I will inspect the files and plan the fix.',
        parts: agent1Parts
      }),
      msg({ id: 'u2', role: 'user', content: 'Go ahead with the fix.' }),
      msg({ id: 'a2', role: 'agent', content: 'Applied edits and ran tests.', parts: agent2Parts })
    ]

    const { deps } = makeDeps({ messages })
    const res = await buildHandoffContext('/repo', baseReq(), deps)

    expect(res.mode).toBe('verbatim')
    expect(res.turnsIncluded).toBe(2)
    expect(res.fromBrand).toBe('claude')
    expect(res.fromAgentLabel).toBe('Claude Opus')

    // Prose & attribution
    expect(res.prefix).toContain('<conversation_handoff from="Claude Opus" to="Codex" turns="2">')
    expect(res.prefix).toContain('Please fix the handoff bug.')
    expect(res.prefix).toContain('<assistant agent="Claude Opus">')

    // Thinking strictly excluded
    expect(res.prefix).not.toContain('SECRET_CHAIN_OF_THOUGHT_MUST_NEVER_LEAK')
    expect(res.prefix).not.toContain('SECOND_SECRET_THOUGHT')

    // Tool-use + tool-result compact summaries & collapsing (never raw multi-KB stdout)
    expect(res.prefix).toContain('[tool: Read src/a.ts, src/b.ts]')
    expect(res.prefix).toContain('[tool: Edit src/foo.ts → ok]')
    expect(res.prefix).toContain('[tool: Bash "npm test" → exit 1: ')
    expect(res.prefix).not.toContain('STDOUT_LINE')
    expect(res.prefix).not.toContain('E'.repeat(250))

    // Diff card: file deltas only, no patch text
    expect(res.prefix).toContain(
      '[diff: modified src/a.ts (+14/-3), src/b.ts (+2/-1), +1 more (+5/-0)]'
    )
    expect(res.prefix).not.toContain('+added line')

    // Plans: older collapsed to one line, latest verbatim with step checkboxes
    expect(res.prefix).toContain('[plan (superseded, approved): Old Plan]')
    expect(res.prefix).not.toContain('Step 2 (superseded)')
    expect(res.prefix).toContain('[plan (approved): Active Plan — .kleron/plans/handoff.md]')
    expect(res.prefix).toContain('- [x] Build builder')
    expect(res.prefix).toContain('- [ ] Wire IPC')

    // Artifact path
    expect(res.prefix).toContain('[artifact: Handoff Flow at .kleron/artifacts/01abc-arch/v2.mmd]')

    // Pinned cards without base64 or fullText
    expect(res.prefix).toContain(
      '[pinned: kanban-card WS73-2 "Handoff context builder" (status: In Progress, priority: high)]'
    )
    expect(res.prefix).toContain(
      '[pinned: code-selection chatHandoff.ts (src/main/services/chatHandoff.ts:42)]'
    )
    expect(res.prefix).not.toContain('FULL_TEXT_SHOULD_NOT_BE_INLINED')
    expect(res.prefix).not.toContain('BBBBBBBB')

    // Image metadata only, no base64
    expect(res.prefix).toContain('[image attached: layout-bug.png, image/png, "Broken sidebar"]')
    expect(res.prefix).not.toContain('AAAAAAAA')
    expect(res.prefix).not.toContain('data:image/png;base64')

    // Choices & error
    expect(res.prefix).toContain('[choice selected: Keep verbatim]')
    expect(res.prefix).toContain('[choice selected: yes]')
    expect(res.prefix).toContain('[error: Transient timeout occurred]')
  })

  it('normalizes agentContentForHistory placeholders on legacy / empty-part turns', () => {
    const lost = formatHandoffMessage(
      msg({ id: 'a1', role: 'agent', content: NO_OUTPUT_PLACEHOLDER })
    )
    expect(lost).toBe('[output lost by client: Kleron did not capture this reply]')

    const toolOnlyNoParts = formatHandoffMessage(
      msg({ id: 'a2', role: 'agent', content: TOOL_CALLS_ONLY_PLACEHOLDER })
    )
    expect(toolOnlyNoParts).toBe('[tool calls only, no text reply]')

    const toolOnlyWithParts = formatHandoffMessage(
      msg({
        id: 'a3',
        role: 'agent',
        content: TOOL_CALLS_ONLY_PLACEHOLDER,
        parts: [
          {
            type: 'tool-use',
            callId: 'c1',
            toolName: 'Edit',
            summary: 'Edit: src/x.ts',
            filePath: 'src/x.ts'
          },
          { type: 'tool-result', callId: 'c1', content: 'ok' }
        ]
      })
    )
    expect(toolOnlyWithParts).toBe('[tool: Edit src/x.ts → ok]')
  })
})

describe('chatHandoff checkpoint floor slicing', () => {
  it('slices from chat_compaction_checkpoints and emits <compaction_summary>', async () => {
    const messages = [
      msg({ id: 'm1', role: 'user', content: 'old question' }),
      msg({ id: 'm2', role: 'agent', content: 'old answer' }),
      msg({ id: 'm3', role: 'user', content: 'new question' }),
      msg({ id: 'm4', role: 'agent', content: 'new answer' })
    ]
    const checkpoint: CompactionCheckpoint = {
      id: 'cp-1',
      conversationId: 'conv-1',
      upToMessageId: 'm2',
      summary: 'Summary of old work in src/auth.ts.',
      trigger: 'auto',
      preTokens: 50_000,
      postTokens: 1_200,
      model: 'claude:haiku',
      createdAt: 1000,
      updatedAt: 1000
    }
    const { deps, diagCalls } = makeDeps({ messages, checkpoint })
    const res = await buildHandoffContext('/repo', baseReq(), deps)

    expect(res.usedCheckpoint).toBe(true)
    expect(res.turnsIncluded).toBe(1)
    expect(res.prefix).toContain('<compaction_summary>')
    expect(res.prefix).toContain('Summary of old work in src/auth.ts.')
    expect(res.prefix).toContain('new question')
    expect(res.prefix).toContain('new answer')
    expect(res.prefix).not.toContain('old question')
    expect(res.prefix).not.toContain('old answer')
    expect(diagCalls[0]?.data.checkpointUsed).toBe(true)
  })

  it('uses a summary-bearing compaction-divider part as a floor when no DB checkpoint exists', async () => {
    const messages = [
      msg({ id: 'm1', role: 'user', content: 'earlier ask' }),
      msg({ id: 'm2', role: 'agent', content: 'earlier reply' }),
      msg({
        id: 'm3',
        role: 'system',
        content: 'Context compacted',
        parts: [{ type: 'compaction-divider', trigger: 'manual', summary: 'Divider summary text' }]
      }),
      msg({ id: 'm4', role: 'user', content: 'post-divider ask' }),
      msg({ id: 'm5', role: 'agent', content: 'post-divider reply' })
    ]
    const { deps } = makeDeps({ messages })
    const res = await buildHandoffContext('/repo', baseReq(), deps)

    expect(res.usedCheckpoint).toBe(true)
    expect(res.turnsIncluded).toBe(1)
    expect(res.prefix).toContain('<compaction_summary>')
    expect(res.prefix).toContain('Divider summary text')
    expect(res.prefix).toContain('post-divider ask')
    expect(res.prefix).not.toContain('earlier ask')
  })

  it('keeps post-divider parts when a summary-bearing compaction-divider sits inside an agent message', async () => {
    const messages = [
      msg({ id: 'm1', role: 'user', content: 'old prompt' }),
      msg({
        id: 'm2',
        role: 'agent',
        content: 'before divider\n\nafter divider',
        parts: [
          { type: 'text', text: 'before divider' },
          { type: 'compaction-divider', trigger: 'auto', summary: 'Mid-turn summary' },
          { type: 'text', text: 'after divider' }
        ]
      }),
      msg({ id: 'm3', role: 'user', content: 'follow-up' }),
      msg({ id: 'm4', role: 'agent', content: 'follow-up answer' })
    ]
    const { deps } = makeDeps({ messages })
    const res = await buildHandoffContext('/repo', baseReq(), deps)

    expect(res.usedCheckpoint).toBe(true)
    expect(res.prefix).toContain('Mid-turn summary')
    expect(res.prefix).toContain('after divider')
    expect(res.prefix).not.toContain('before divider')
    expect(res.prefix).not.toContain('old prompt')
  })
})

describe('chatHandoff delta slicing (sinceMessageId)', () => {
  const history = [
    msg({ id: 'm1', role: 'user', content: 'turn 1 ask' }),
    msg({
      id: 'm2',
      role: 'agent',
      content: 'turn 1 Claude reply',
      agentLabel: 'Claude Opus',
      agentBrand: 'claude'
    }),
    msg({ id: 'm3', role: 'user', content: 'turn 2 ask' }),
    msg({
      id: 'm4',
      role: 'agent',
      content: 'turn 2 Codex reply',
      agentLabel: 'Codex',
      agentBrand: 'openai'
    })
  ]

  it('returns empty prefix when zero intervening turns follow sinceMessageId', async () => {
    const { deps } = makeDeps({ messages: history })
    const res = await buildHandoffContext(
      '/repo',
      baseReq({ targetBrand: 'claude', targetAgentLabel: 'Claude Opus', sinceMessageId: 'm4' }),
      deps
    )
    expect(res.prefix).toBe('')
    expect(res.mode).toBe('delta')
    expect(res.turnsIncluded).toBe(0)
    expect(res.estimatedTokens).toBe(0)
    expect(res.usedCheckpoint).toBe(false)
  })

  it('slices strictly to intervening turns and wraps in <intervening_turns>', async () => {
    const { deps } = makeDeps({ messages: history })
    const res = await buildHandoffContext(
      '/repo',
      baseReq({ targetBrand: 'claude', targetAgentLabel: 'Claude Opus', sinceMessageId: 'm2' }),
      deps
    )
    expect(res.mode).toBe('delta')
    expect(res.turnsIncluded).toBe(1)
    expect(res.fromBrand).toBe('openai')
    expect(res.fromAgentLabel).toBe('Codex')
    expect(res.prefix).toContain('<intervening_turns agents="Codex" turns="1">')
    expect(res.prefix).toContain('turn 2 ask')
    expect(res.prefix).toContain('turn 2 Codex reply')
    expect(res.prefix).not.toContain('turn 1 ask')
    expect(res.prefix).not.toContain('turn 1 Claude reply')
  })

  it('falls back to full handoff when sinceMessageId is unknown', async () => {
    const { deps } = makeDeps({ messages: history })
    const res = await buildHandoffContext(
      '/repo',
      baseReq({ sinceMessageId: 'deleted-msg-id' }),
      deps
    )
    expect(res.mode).toBe('verbatim')
    expect(res.turnsIncluded).toBe(2)
    expect(res.prefix).toContain('<conversation_handoff')
    expect(res.prefix).toContain('turn 1 ask')
    expect(res.prefix).toContain('turn 2 Codex reply')
  })
})

describe('chatHandoff hybrid token budget, clamping, and degradation (§4.4, AH3, AH11)', () => {
  function makeLongConversation(
    turnCount: number,
    charsPerMessage: number
  ): PersistedChatMessage[] {
    const out: PersistedChatMessage[] = []
    for (let i = 1; i <= turnCount; i++) {
      out.push(
        msg({
          id: `u${i}`,
          role: 'user',
          content: `Turn ${i} user ask touching src/mod${i}.ts ${'u'.repeat(charsPerMessage)}`
        }),
        msg({
          id: `a${i}`,
          role: 'agent',
          content: `Turn ${i} agent answer ${'a'.repeat(charsPerMessage)}`
        })
      )
    }
    return out
  }

  it('delivers verbatim under the 40k token budget and auto-summarizes above 40k', async () => {
    // Under 40k tokens (~4k chars ≈ 1k tokens)
    const small = makeLongConversation(4, 400)
    const smallSetup = makeDeps({ messages: small })
    const smallRes = await buildHandoffContext('/repo', baseReq(), smallSetup.deps)
    expect(smallRes.mode).toBe('verbatim')
    expect(smallSetup.summarizeSpy).not.toHaveBeenCalled()

    // Over 40k tokens (6 turns * 2 msgs * 16_000 chars = 192_000 chars ≈ 48_000 tokens > 40_000)
    const huge = makeLongConversation(6, 16_000)
    const hugeSetup = makeDeps({ messages: huge })
    const hugeRes = await buildHandoffContext('/repo', baseReq(), hugeSetup.deps)
    expect(hugeRes.mode).toBe('summary')
    expect(hugeRes.degraded).toBeUndefined()
    expect(hugeSetup.summarizeSpy).toHaveBeenCalledOnce()
    expect(hugeRes.prefix).toContain('<handoff_summary>')
    expect(hugeRes.prefix).toContain('## Goal\nCondensed brief')
    // Older turns (1–2) condensed; last 4 turns (3–6) kept verbatim
    expect(hugeRes.prefix).not.toContain('Turn 1 user ask')
    expect(hugeRes.prefix).not.toContain('Turn 2 user ask')
    expect(hugeRes.prefix).toContain('Turn 3 user ask')
    expect(hugeRes.prefix).toContain('Turn 6 agent answer')
  })

  it('clamps effective budget to 60% of targetContextLimit when smaller than 40k', async () => {
    // 6 turns * 2 msgs * 1_000 chars = 12_000 chars ≈ 3_000 tokens (well under 40k,
    // but over 60% of a 4_000-token target window = 2_400 tokens).
    const messages = makeLongConversation(6, 1_000)
    const { deps, summarizeSpy } = makeDeps({ messages })
    const res = await buildHandoffContext('/repo', baseReq({ targetContextLimit: 4_000 }), deps)
    expect(res.mode).toBe('summary')
    expect(summarizeSpy).toHaveBeenCalledOnce()
    expect(res.prefix).toContain('<handoff_summary>')
  })

  it('trims oldest turns at 85% of targetContextLimit in forced verbatim mode', async () => {
    // 6 turns * 2 msgs * 1_000 chars ≈ 3_000 tokens; 85% of 2_000 = 1_700 tokens.
    const messages = makeLongConversation(6, 1_000)
    const { deps, summarizeSpy } = makeDeps({ messages })
    const res = await buildHandoffContext(
      '/repo',
      baseReq({ targetContextLimit: 2_000, modeOverride: 'verbatim' }),
      deps
    )
    expect(res.mode).toBe('verbatim')
    expect(summarizeSpy).not.toHaveBeenCalled()
    expect(res.turnsIncluded).toBeLessThan(6)
    expect(res.estimatedTokens).toBeLessThanOrEqual(Math.floor(2_000 * 0.85))
    expect(res.prefix).toMatch(/\[\.\.\. \d+ earlier turns? omitted to fit model context \.\.\.\]/)
    expect(res.prefix).toContain('Turn 6 agent answer')
    expect(res.prefix).not.toContain('Turn 1 user ask')
  })

  it.each([
    ['returns null', async () => null],
    [
      'throws an error',
      async () => {
        throw new Error('provider offline')
      }
    ]
  ])(
    'degrades to plainDigest with warning and warn diagnostic when summarize %s',
    async (_label, summarize) => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const messages = makeLongConversation(6, 1_000)
      const { deps, diagCalls } = makeDeps({ messages, summarize })
      const res = await buildHandoffContext('/repo', baseReq({ modeOverride: 'summary' }), deps)
      warnSpy.mockRestore()

      expect(res.mode).toBe('summary')
      expect(res.degraded).toBe(true)
      expect(res.warning).toBeTruthy()
      expect(res.prefix).toContain('<handoff_summary>')
      expect(res.prefix).toContain('## What was asked')
      expect(res.prefix).toContain('src/mod1.ts')
      expect(res.prefix).toContain('Turn 6 agent answer')
      expect(diagCalls[0]?.level).toBe('warn')
      expect(diagCalls[0]?.data).toMatchObject({
        conversationId: 'conv-1',
        fromBrand: 'claude',
        toBrand: 'openai',
        mode: 'summary',
        degraded: true
      })
    }
  )
})

describe('chatHandoff row filtering (unfinished, stop-markers, excludeFromMessageId)', () => {
  it('excludes unfinished rows, stop-marker system rows, and messages from excludeFromMessageId onward', async () => {
    const messages: PersistedChatMessage[] = [
      msg({ id: 'm1', role: 'user', content: 'first prompt' }),
      msg({ id: 'm2', role: 'agent', content: 'first reply' }),
      msg({ id: 'm3', role: 'system', content: STOP_MARKER_TOKEN.stopped }),
      msg({ id: 'm4', role: 'agent', content: 'partial crashed draft', unfinished: true }),
      msg({ id: 'm5', role: 'user', content: 'second prompt' }),
      msg({ id: 'm6', role: 'agent', content: 'second reply' }),
      msg({ id: 'm7', role: 'user', content: 'in-flight current prompt' }),
      msg({ id: 'm8', role: 'agent', content: 'streaming placeholder', unfinished: true })
    ]
    const { deps } = makeDeps({ messages })
    const res = await buildHandoffContext('/repo', baseReq({ excludeFromMessageId: 'm7' }), deps)

    expect(res.turnsIncluded).toBe(2)
    expect(res.prefix).toContain('first prompt')
    expect(res.prefix).toContain('first reply')
    expect(res.prefix).toContain('second prompt')
    expect(res.prefix).toContain('second reply')
    expect(res.prefix).not.toContain(STOP_MARKER_TOKEN.stopped)
    expect(res.prefix).not.toContain('partial crashed draft')
    expect(res.prefix).not.toContain('in-flight current prompt')
    expect(res.prefix).not.toContain('streaming placeholder')
  })
})
