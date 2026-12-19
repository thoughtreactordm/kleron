import { describe, expect, it } from 'vitest'
import { codexNativeImages, inlineImageBlocks, dataUriToImageBlock } from '../agentImages'

describe('dataUriToImageBlock', () => {
  it('parses a png data URI into a base64 image block', () => {
    const block = dataUriToImageBlock('data:image/png;base64,AAAABBBB')
    expect(block).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AAAABBBB' }
    })
  })

  it('preserves the exact media type (jpeg, svg+xml, …)', () => {
    expect(dataUriToImageBlock('data:image/jpeg;base64,ZZ')?.source.media_type).toBe('image/jpeg')
    expect(dataUriToImageBlock('data:image/svg+xml;base64,ZZ')?.source.media_type).toBe(
      'image/svg+xml'
    )
  })

  it('returns null for non-image data URIs', () => {
    expect(dataUriToImageBlock('data:text/plain;base64,ZZ')).toBeNull()
  })

  it('returns null for non-base64 / non-data-URI strings', () => {
    expect(dataUriToImageBlock('https://example.com/x.png')).toBeNull()
    expect(dataUriToImageBlock('data:image/png,rawtext')).toBeNull()
    expect(dataUriToImageBlock('')).toBeNull()
  })

  it('returns null for non-string input', () => {
    expect(dataUriToImageBlock(undefined)).toBeNull()
    expect(dataUriToImageBlock(null)).toBeNull()
    expect(dataUriToImageBlock(42)).toBeNull()
  })
})

it('requires both app-server and a known vision model', () => {
  expect(codexNativeImages('gpt-5.5', 'exec')).toBe(false)
  expect(codexNativeImages('gpt-5.5', 'app-server')).toBe(true)
  expect(codexNativeImages('gpt-5.3-codex', 'app-server')).toBe(false)
  expect(codexNativeImages(undefined, 'app-server')).toBe(false)
})

it('rejects a missing image instead of sending a partial turn', () => {
  expect(() => inlineImageBlocks(['data:image/png;base64,YQ==', '/missing.png'])).toThrow(
    'pin it again'
  )
})
