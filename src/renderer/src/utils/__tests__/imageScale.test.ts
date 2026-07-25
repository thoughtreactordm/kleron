import { describe, expect, it } from 'vitest'
import { dataUriMediaType, imageCardToPart } from '../imageScale'
import type { ContextCard } from '@shared/contextCards'

// ---------------------------------------------------------------------------
// imageScale pure helpers (WS10-3). The canvas-based downscale is exercised in
// the app (jsdom has no real canvas); these cover the parse + card→part mapping
// that build the persisted/inline image message part.
// ---------------------------------------------------------------------------

function imageCard(overrides: Partial<ContextCard> = {}): ContextCard {
  return {
    id: 'img-1',
    type: 'image',
    title: 'shot.png',
    summary: 'image',
    content: 'data:image/webp;base64,AAAA',
    source: { panelId: 'clipboard-paste', metadata: {} },
    pinned: true,
    createdAt: 0,
    ...overrides
  }
}

describe('dataUriMediaType', () => {
  it('extracts the media type from an image data URI', () => {
    expect(dataUriMediaType('data:image/webp;base64,AAAA')).toBe('image/webp')
    expect(dataUriMediaType('data:image/png;base64,AAAA')).toBe('image/png')
    expect(dataUriMediaType('data:image/svg+xml;base64,AAAA')).toBe('image/svg+xml')
  })

  it('returns null for non-image / non-base64 URIs', () => {
    expect(dataUriMediaType('data:text/plain;base64,AAAA')).toBeNull()
    expect(dataUriMediaType('https://example.com/x.png')).toBeNull()
    expect(dataUriMediaType('data:image/png,not-base64')).toBeNull()
  })
})

describe('imageCardToPart', () => {
  it('maps an image card to an image message part', () => {
    const part = imageCardToPart(imageCard())
    expect(part).toEqual({
      type: 'image',
      dataUri: 'data:image/webp;base64,AAAA',
      filename: 'shot.png',
      mediaType: 'image/webp'
    })
  })

  it('returns null when the card content is not an image data URI', () => {
    expect(imageCardToPart(imageCard({ content: 'hello' }))).toBeNull()
    expect(imageCardToPart(imageCard({ content: undefined as unknown as string }))).toBeNull()
  })
})
