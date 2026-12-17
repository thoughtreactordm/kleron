import { describe, expect, it } from 'vitest'
import {
  ATTACHMENT_PICKER_ACCEPT,
  classifyAttachment,
  classifyImageMime,
  verifyAttachmentBytes
} from '../attachments'

const bytes = (...parts: (number[] | string)[]): Uint8Array =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : p))
  )

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

describe('classifyAttachment', () => {
  it('classifies by extension, case-insensitively', () => {
    expect(classifyAttachment('main.TS')).toEqual({ category: 'text', mime: 'text/plain' })
    expect(classifyAttachment('shot.JPG')).toEqual({ category: 'image', mime: 'image/jpeg' })
    expect(classifyAttachment('spec.pdf')).toEqual({
      category: 'document',
      mime: 'application/pdf'
    })
  })

  it('takes well-known extensionless and dot-named text files', () => {
    for (const name of ['Dockerfile', 'Makefile', '.gitignore', '.env', '.env.local', 'LICENSE']) {
      expect(classifyAttachment(name)?.category, name).toBe('text')
    }
  })

  it('rejects unknown types and bare names', () => {
    expect(classifyAttachment('setup.exe')).toBeNull()
    expect(classifyAttachment('archive.zip')).toBeNull()
    expect(classifyAttachment('notes')).toBeNull()
    expect(classifyAttachment('.hidden')).toBeNull()
  })

  it('ignores the directory part of a path', () => {
    expect(classifyAttachment('C:\\repo.d\\Makefile')?.category).toBe('text')
  })

  it('lists every accepted extension for the picker', () => {
    expect(ATTACHMENT_PICKER_ACCEPT.split(',')).toEqual(
      expect.arrayContaining(['.md', '.png', '.svg', '.pdf'])
    )
  })
})

describe('classifyImageMime', () => {
  it('takes the image types the composer supports and nothing else', () => {
    expect(classifyImageMime('image/png')?.mime).toBe('image/png')
    expect(classifyImageMime('image/tiff')).toBeNull()
    expect(classifyImageMime('image/heic')).toBeNull()
  })
})

describe('verifyAttachmentBytes', () => {
  const png = classifyAttachment('a.png')!
  const pdf = classifyAttachment('a.pdf')!
  const text = classifyAttachment('a.txt')!
  const svg = classifyAttachment('a.svg')!

  it('accepts binaries whose magic number matches', () => {
    expect(verifyAttachmentBytes(png, bytes(PNG, [0, 0, 0, 13]))).toMatchObject({ ok: true })
    const webp = bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ')
    expect(verifyAttachmentBytes(classifyAttachment('a.webp')!, webp)).toMatchObject({ ok: true })
    expect(verifyAttachmentBytes(pdf, bytes('%PDF-1.7\n'))).toMatchObject({ ok: true })
  })

  it('allows leading junk before a PDF header', () => {
    expect(verifyAttachmentBytes(pdf, bytes([0xef, 0xbb, 0xbf], '\r\n%PDF-1.4'))).toMatchObject({
      ok: true
    })
  })

  it('rejects a file renamed to the wrong binary type', () => {
    const verdict = verifyAttachmentBytes(png, bytes([0xff, 0xd8, 0xff, 0xe0]))
    expect(verdict).toEqual({ ok: false, reason: 'Its contents are not a valid PNG file.' })
    expect(verifyAttachmentBytes(pdf, bytes('hello'))).toMatchObject({ ok: false })
  })

  it('accepts UTF-8 text, including a character cut off at the end of the head', () => {
    const head = bytes('café ', [0xe2, 0x82]) // '€' missing its last byte
    expect(verifyAttachmentBytes(text, head)).toEqual({ ok: true, kind: text, encoding: 'utf-8' })
  })

  it('rejects a binary renamed to .txt', () => {
    expect(verifyAttachmentBytes(text, bytes('MZ', [0x90, 0, 3, 0]))).toEqual({
      ok: false,
      reason: 'It contains binary data, not text.'
    })
    expect(verifyAttachmentBytes(text, bytes([0xc3, 0x28]))).toMatchObject({ ok: false })
  })

  it('accepts UTF-16 text by its byte order mark', () => {
    const le = bytes([0xff, 0xfe], [0x68, 0, 0x69, 0])
    expect(verifyAttachmentBytes(text, le)).toMatchObject({ ok: true, encoding: 'utf-16le' })
  })

  it('requires an <svg> element in an SVG', () => {
    const ok = bytes('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg">')
    expect(verifyAttachmentBytes(svg, ok)).toMatchObject({ ok: true })
    expect(verifyAttachmentBytes(svg, bytes('<html></html>'))).toEqual({
      ok: false,
      reason: 'It has no <svg> element.'
    })
    expect(verifyAttachmentBytes(svg, bytes(PNG))).toMatchObject({ ok: false })
  })
})
