import { describe, expect, it } from 'vitest'
import type { ContextCard } from '@shared/contextCards'
import { contextCardToPart, FULL_TEXT_MAX_CHARS } from '../contextCardDisplay'

function card(partial: Partial<ContextCard>): ContextCard {
  return {
    id: 'c1',
    type: 'file',
    title: 'file.ts',
    summary: '',
    content: '',
    source: { panelId: 'test', metadata: {} },
    pinned: true,
    createdAt: 0,
    ...partial
  }
}

describe('contextCardToPart', () => {
  it('leaves kanban cards and images to their dedicated parts', async () => {
    expect(await contextCardToPart(card({ type: 'kanban-card' }))).toBeNull()
    expect(await contextCardToPart(card({ type: 'image' }))).toBeNull()
  })

  it('code selections keep path, line and a bounded excerpt', async () => {
    const text = Array.from({ length: 20 }, (_, i) => `  line ${i + 1}`).join('\n')
    const part = await contextCardToPart(
      card({
        type: 'code-selection',
        title: 'a.ts:3–22',
        summary: text.slice(0, 100),
        content: text,
        source: { panelId: 'editor', metadata: { filePath: 'src/a.ts', startLine: 3 } }
      })
    )
    expect(part).toMatchObject({ cardType: 'code-selection', filePath: 'src/a.ts', line: 3 })
    expect(part?.excerpt?.split('\n')).toHaveLength(8)
    expect(part?.excerpt?.startsWith('  line 1')).toBe(true)
    expect(part?.excerpt?.endsWith('…')).toBe(true)
    // The summary only restates the start of the excerpt.
    expect(part?.summary).toBeUndefined()
  })

  it('explorer pins show the path as summary, no excerpt; folders are not openable', async () => {
    const file = await contextCardToPart(
      card({
        summary: 'src/a.ts',
        content: 'src/a.ts',
        source: { panelId: 'file-explorer', metadata: { filePath: 'src/a.ts', type: 'file' } }
      })
    )
    expect(file).toMatchObject({ summary: 'src/a.ts', filePath: 'src/a.ts', excerpt: undefined })

    const dir = await contextCardToPart(
      card({
        title: 'src',
        summary: 'src',
        content: 'src',
        source: { panelId: 'file-explorer', metadata: { filePath: 'src', type: 'directory' } }
      })
    )
    expect(dir).toMatchObject({ isDirectory: true, filePath: undefined })
  })

  it('git diffs carry no excerpt', async () => {
    const part = await contextCardToPart(
      card({
        type: 'git-diff',
        title: 'abc1234 — fix things',
        summary: 'Commit abc1234',
        content: 'abc1234 fix things',
        source: { panelId: 'git', metadata: { commitHash: 'abc1234' } }
      })
    )
    expect(part).toMatchObject({ summary: 'Commit abc1234', excerpt: undefined })
  })

  it('prefers the card preview over raw content', async () => {
    const part = await contextCardToPart(
      card({
        type: 'insight',
        summary: 'TypeError in app.js',
        content: { big: 'object' },
        preview: 'TypeError: x is undefined'
      })
    )
    expect(part).toMatchObject({
      summary: 'TypeError in app.js',
      excerpt: 'TypeError: x is undefined',
      fullText: undefined
    })
  })

  it('preserves fullText on long pasted-text cards and omits it for short or code cards', async () => {
    const longText = Array.from({ length: 20 }, (_, i) => `pasted line ${i + 1}`).join('\n')
    const longPart = await contextCardToPart(
      card({
        type: 'pasted-text',
        title: 'Pasted note',
        summary: '20 lines',
        preview: 'pasted line 1\npasted line 2',
        content: longText
      })
    )
    expect(longPart?.excerpt).toBe('pasted line 1\npasted line 2')
    expect(longPart?.fullText).toBe(longText)

    const shortPart = await contextCardToPart(
      card({
        type: 'pasted-text',
        title: 'Short paste',
        content: 'just two lines\nsecond line'
      })
    )
    expect(shortPart?.excerpt).toBe('just two lines\nsecond line')
    expect(shortPart?.fullText).toBeUndefined()

    const codePart = await contextCardToPart(
      card({
        type: 'code-selection',
        title: 'a.ts:1-20',
        content: longText,
        source: { panelId: 'editor', metadata: { filePath: 'src/a.ts', startLine: 1 } }
      })
    )
    expect(codePart?.fullText).toBeUndefined()
  })

  it('caps fullText at FULL_TEXT_MAX_CHARS', async () => {
    const huge = 'a'.repeat(FULL_TEXT_MAX_CHARS + 500)
    const part = await contextCardToPart(
      card({
        type: 'pasted-text',
        title: 'Huge paste',
        content: huge
      })
    )
    expect(part?.fullText).toHaveLength(FULL_TEXT_MAX_CHARS + 1)
    expect(part?.fullText?.endsWith('…')).toBe(true)
  })
})
