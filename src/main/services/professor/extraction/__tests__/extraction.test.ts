import { describe, it, expect } from 'vitest'
import type { PersistedChatMessage } from '../../../../../shared/chatDb'
import type { ChatMessagePart } from '../../../../../renderer/src/types/chat'
import { condenseTranscript } from '../condense'
import { buildExtractionMessages, EXTRACTION_SYSTEM_PROMPT } from '../prompt'
import { parseExtractionResponse } from '../parse'

let seq = 0
function msg(
  role: PersistedChatMessage['role'],
  content: string,
  parts: ChatMessagePart[] = []
): PersistedChatMessage {
  const order = seq++
  return {
    id: `m${order}`,
    conversationId: 'c1',
    role,
    content,
    displayContent: null,
    timestamp: '2026-07-02T00:00:00.000Z',
    terminalId: null,
    agentLabel: null,
    agentIcon: null,
    gagGif: null,
    sortOrder: order,
    parts
  }
}

describe('condenseTranscript', () => {
  it('keeps user intent, drops thinking, summarises tools, and caps patches', () => {
    const messages: PersistedChatMessage[] = [
      msg('user', 'Please refactor the auth flow'),
      msg('agent', 'ignored fallback', [
        { type: 'thinking', text: 'secret chain of thought' },
        { type: 'tool-use', toolName: 'Edit', summary: 'update login', filePath: 'src/auth.ts' },
        { type: 'text', text: 'Done — refactored the auth flow.' },
        {
          type: 'diff-card',
          baselineSha: 'abc',
          cwd: '/repo',
          files: [
            {
              filePath: 'src/auth.ts',
              patch: Array.from({ length: 100 }, (_, i) => `+line ${i}`).join('\n'),
              additions: 100,
              deletions: 2
            }
          ]
        }
      ])
    ]

    const { text, userMessageCount, hasAgentContent } = condenseTranscript(messages)

    expect(userMessageCount).toBe(1)
    expect(hasAgentContent).toBe(true)
    expect(text).toContain('## User')
    expect(text).toContain('Please refactor the auth flow')
    expect(text).toContain('Done — refactored the auth flow.')
    expect(text).toContain('[tool] Edit → src/auth.ts: update login')
    expect(text).toContain('src/auth.ts (+100/-2)')
    expect(text).toContain('patch truncated')
    // Thinking must never leak into the transcript.
    expect(text).not.toContain('secret chain of thought')
  })

  it('reports no agent content when only user messages exist', () => {
    const { hasAgentContent, userMessageCount } = condenseTranscript([
      msg('user', 'hi'),
      msg('user', 'anyone there?')
    ])
    expect(hasAgentContent).toBe(false)
    expect(userMessageCount).toBe(2)
  })
})

describe('buildExtractionMessages', () => {
  it('frames the system contract and injects titles + transcript', () => {
    const [system, user] = buildExtractionMessages('## User\nhello', ['Existing Lesson A'])
    expect(system.role).toBe('system')
    expect(system.content).toBe(EXTRACTION_SYSTEM_PROMPT)
    expect(user.role).toBe('user')
    expect(user.content).toContain('Existing Lesson A')
    expect(user.content).toContain('--- SESSION TRANSCRIPT ---')
    expect(user.content).toContain('## User\nhello')
  })

  it('notes when there are no existing titles', () => {
    const [, user] = buildExtractionMessages('x', [])
    expect(user.content).toContain('(none yet)')
  })
})

describe('parseExtractionResponse', () => {
  it('parses a clean JSON object', () => {
    const raw = JSON.stringify({
      lessons: [
        {
          type: 'skill',
          title: 'Use rg over grep',
          content: 'faster',
          priority: 'low',
          tags: ['cli'],
          scope: 'project'
        }
      ]
    })
    const out = parseExtractionResponse(raw)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ type: 'skill', title: 'Use rg over grep', scope: 'project' })
  })

  it('salvages JSON wrapped in prose / fences', () => {
    const raw =
      'Sure! Here you go:\n```json\n{"lessons":[{"type":"goal","title":"Ship 1.0"}]}\n```\nHope that helps.'
    const out = parseExtractionResponse(raw)
    expect(out).toHaveLength(1)
    expect(out[0].type).toBe('goal')
    // Missing content defaults to '', missing priority to 'medium', missing scope: goal → still project unless stated.
    expect(out[0].content).toBe('')
    expect(out[0].priority).toBe('medium')
  })

  it('drops malformed entries (bad type, empty title)', () => {
    const raw = JSON.stringify({
      lessons: [
        { type: 'nonsense', title: 'x' },
        { type: 'concept', title: '   ' },
        { type: 'concept', title: 'Kept' }
      ]
    })
    const out = parseExtractionResponse(raw)
    expect(out.map((c) => c.title)).toEqual(['Kept'])
  })

  it('dedups against existing titles (case-insensitive) and within the batch', () => {
    const raw = JSON.stringify({
      lessons: [
        { type: 'concept', title: 'Panels Over Routes' },
        { type: 'concept', title: 'panels over routes' },
        { type: 'concept', title: 'Fresh One' }
      ]
    })
    const out = parseExtractionResponse(raw, { existingTitles: ['PANELS OVER ROUTES'] })
    expect(out.map((c) => c.title)).toEqual(['Fresh One'])
  })

  it('caps the number of lessons', () => {
    const raw = JSON.stringify({
      lessons: Array.from({ length: 20 }, (_, i) => ({ type: 'skill', title: `Skill ${i}` }))
    })
    const out = parseExtractionResponse(raw, { maxLessons: 3 })
    expect(out).toHaveLength(3)
  })

  it('normalizes and caps tags', () => {
    const raw = JSON.stringify({
      lessons: [{ type: 'skill', title: 'T', tags: ['#Vue', 'vue', 'A', 'B', 'C', 'D', 'E', 'F'] }]
    })
    const [out] = parseExtractionResponse(raw)
    expect(out.tags).toEqual(['vue', 'a', 'b', 'c', 'd'])
  })

  it('returns [] on unparseable input', () => {
    expect(parseExtractionResponse('total garbage, no json here')).toEqual([])
    expect(parseExtractionResponse('')).toEqual([])
  })
})
