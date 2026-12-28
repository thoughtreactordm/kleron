import { describe, expect, it } from 'vitest'
import {
  appendWikiSection,
  distillPrompt,
  distillSlice,
  distillTranscript,
  parseDistillDraft,
  plainDistill,
  suggestWikiSlug,
  type DistillMessage
} from '../chatDistill'

const msgs: DistillMessage[] = [
  { id: 'u1', role: 'user', content: 'Move the parser to src/main/services/Parser.ts please' },
  { id: 'a1', role: 'agent', content: 'Done. I also touched `src/shared/chat.ts`.' },
  {
    id: 'd1',
    role: 'system',
    content: '',
    parts: [{ type: 'compaction-divider', trigger: 'auto', summary: 'We moved the parser.' }]
  },
  { id: 'u2', role: 'user', content: 'Now add tests\nwith detail' },
  { id: 'a2', role: 'agent', content: '' }
]

describe('distillSlice', () => {
  it('reads up to and including the divider', () => {
    expect(distillSlice(msgs, 'd1').map((m) => m.id)).toEqual(['u1', 'a1', 'd1'])
  })
  it('cuts a reply at the divider inside it', () => {
    const reply: DistillMessage = {
      id: 'a3',
      role: 'agent',
      content: 'before\n\nafter',
      parts: [
        { type: 'text', text: 'before' },
        { type: 'compaction-divider', id: 'c1', trigger: 'auto', summary: 'So far.' },
        { type: 'text', text: 'after' }
      ]
    }
    const chat = [...msgs, reply]
    const cut = distillSlice(chat, 'a3', 'c1')
    expect(cut).toHaveLength(6)
    expect(cut[5].content).toBe('before')
    expect(cut[5].parts?.at(-1)).toMatchObject({ summary: 'So far.' })
    expect(distillTranscript(cut)).toContain('So far.')
    expect(distillSlice(chat, 'a3', 'gone')[5].content).toBe('before\n\nafter')
    expect(reply.parts).toHaveLength(3)
  })
  it('reads the whole chat for no id or an unknown one', () => {
    expect(distillSlice(msgs)).toHaveLength(5)
    expect(distillSlice(msgs, 'gone')).toHaveLength(5)
  })
})

describe('distillTranscript', () => {
  it('keeps talk and compaction summaries, skips empty turns', () => {
    const t = distillTranscript(msgs)
    expect(t).toContain('User: Move the parser')
    expect(t).toContain('Agent: Done.')
    expect(t).toContain('We moved the parser.')
    expect(t.split('\n\n').filter((l) => l.startsWith('Agent:'))).toHaveLength(1)
  })
  it('keeps the newest lines when over budget', () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      id: String(i),
      role: 'user' as const,
      content: `${i} ${'x'.repeat(2_000)}`
    }))
    const t = distillTranscript(many)
    expect(t).toContain('User: 99 ')
    expect(t).not.toContain('User: 0 ')
    expect(t.length).toBeLessThanOrEqual(60_000)
  })
})

describe('distillPrompt', () => {
  it('carries the checkpoint summary, the hint and the existing doc', () => {
    const p = distillPrompt({
      transcript: 'User: hi',
      chatTitle: 'Parser work',
      checkpointSummary: 'SUMMARY',
      titleHint: 'Parser layout',
      existingDoc: { title: 'Architecture', body: 'EXISTING' }
    })
    expect(p).toContain('SUMMARY')
    expect(p).toContain('Parser layout')
    expect(p).toContain('"Architecture"')
    expect(p).toContain('EXISTING')
    expect(p).toContain('"Parser work"')
  })
})

describe('parseDistillDraft', () => {
  it('splits the title line off the body', () => {
    expect(parseDistillDraft('# Parser layout\n\n## Decisions\n- one', 'x')).toEqual({
      title: 'Parser layout',
      body: '## Decisions\n- one'
    })
  })
  it('unwraps a fenced page and falls back to the given title', () => {
    expect(parseDistillDraft('```markdown\n## Decisions\n- one\n```', 'Chat')).toEqual({
      title: 'Chat',
      body: '## Decisions\n- one'
    })
  })
})

describe('suggestWikiSlug', () => {
  it('slugs a title', () => {
    expect(suggestWikiSlug('Parser Layout: v2!')).toBe('parser-layout-v2')
    expect(suggestWikiSlug('!!!')).toBe('untitled')
  })
})

describe('appendWikiSection', () => {
  it('adds a section and nests the draft headings under it', () => {
    expect(appendWikiSection('# Doc\n\nIntro\n', 'Parser', '## Decisions\n- one')).toBe(
      '# Doc\n\nIntro\n\n## Parser\n\n### Decisions\n- one\n'
    )
  })
  it('handles an empty doc', () => {
    expect(appendWikiSection('', 'Parser', 'text')).toBe('## Parser\n\ntext\n')
  })
})

describe('plainDistill', () => {
  it('lists summaries, asks and mentioned files', () => {
    const d = plainDistill(msgs)
    expect(d).toContain('## Context\n\nWe moved the parser.')
    expect(d).toContain('- Move the parser to src/main/services/Parser.ts please')
    expect(d).toContain('- Now add tests')
    expect(d).not.toContain('with detail')
    expect(d).toContain('`src/main/services/Parser.ts`')
    expect(d).toContain('`src/shared/chat.ts`')
  })
  it('prefers the checkpoint summary it is given', () => {
    expect(plainDistill(msgs, 'CHECKPOINT')).toContain('## Context\n\nCHECKPOINT')
  })
  it('says so when there is nothing', () => {
    expect(plainDistill([])).toMatch(/Nothing in this chat/)
  })
})
