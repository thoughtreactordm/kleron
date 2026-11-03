import { describe, expect, it } from 'vitest'
import type { FamiliarAttachment } from '@shared/familiar/types'
import { attachmentContextCard, attachmentTitle } from '../familiarAttachmentCard'

describe('attachmentContextCard', () => {
  it('pins an artifact as a file card naming its version file', () => {
    const card = attachmentContextCard({
      kind: 'artifact',
      artifactId: '01abc-notes',
      artifactType: 'markdown',
      title: 'Notes',
      version: 2,
      path: '/projA/.kleron/artifacts/01abc-notes/v2.md'
    })
    expect(card).toMatchObject({
      type: 'file',
      title: 'Notes',
      summary: 'markdown artifact, v2',
      content: 'Notes (markdown artifact, v2): /projA/.kleron/artifacts/01abc-notes/v2.md',
      pinned: true,
      source: {
        panelId: 'familiar',
        metadata: {
          attachment: 'artifact',
          artifactId: '01abc-notes',
          filePath: '/projA/.kleron/artifacts/01abc-notes/v2.md'
        }
      }
    })
  })

  it('pins an image only once its data is loaded, keeping its local copy as the path', () => {
    const image: FamiliarAttachment = {
      kind: 'image',
      path: '/media/run_1/abc.png',
      caption: 'The chart'
    }
    expect(attachmentContextCard(image)).toBeNull()
    expect(attachmentContextCard(image, { dataUri: 'data:image/png;base64,AQID' })).toMatchObject({
      type: 'image',
      title: 'The chart',
      content: 'data:image/png;base64,AQID',
      source: { metadata: { filePath: '/media/run_1/abc.png' } }
    })
  })

  it('pins links, cards and docs as text the agent can act on', () => {
    expect(
      attachmentContextCard({
        kind: 'link',
        url: 'https://example.com',
        title: 'Example',
        note: 'Has the API'
      })
    ).toMatchObject({ type: 'pasted-text', content: 'Example\nhttps://example.com\nHas the API' })
    expect(attachmentContextCard({ kind: 'card', taskId: 'WS9-1', title: 'Cut' })?.content).toMatch(
      /^Kanban card WS9-1: "Cut"/
    )
    expect(attachmentContextCard({ kind: 'doc', name: 'spec', title: 'Spec' })?.content).toContain(
      '[[spec]]'
    )
    expect(attachmentContextCard({ kind: 'video' })).toBeNull()
  })
})

describe('attachmentTitle', () => {
  it('falls back to what it points at', () => {
    expect(attachmentTitle({ kind: 'link', url: 'https://x.dev' })).toBe('https://x.dev')
    expect(attachmentTitle({ kind: 'file', path: '/a/b/c.ts' })).toBe('c.ts')
    expect(attachmentTitle({ kind: 'image', path: '/m/r/abc.png' })).toBe('abc.png')
  })
})
