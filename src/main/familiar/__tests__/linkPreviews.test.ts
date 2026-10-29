import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { webVideoOf } from '../../../shared/familiar/types'
import { createLinkPreviews, parseLinkPreview } from '../linkPreviews'

const dirs: string[] = []
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'familiar-links-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

describe('parseLinkPreview', () => {
  it('prefers Open Graph, decodes entities and resolves a relative image', () => {
    const html = `<html><head><title>Plain</title>
      <meta content="/img/cover.png" property="og:image">
      <meta property='og:title' content='Tom &amp; Jerry&#39;s &#x2014; page'>
      </head></html>`
    expect(parseLinkPreview(html, 'https://example.com/a/b')).toEqual({
      title: "Tom & Jerry's — page",
      imageUrl: 'https://example.com/img/cover.png'
    })
  })

  it('falls back to <title>, cuts a long title and drops a non-web image', () => {
    const html = `<title>${'x'.repeat(300)}</title><meta name="twitter:image" content="javascript:alert(1)">`
    const preview = parseLinkPreview(html, 'https://example.com')
    expect(preview.title).toHaveLength(200)
    expect(preview.imageUrl).toBeUndefined()
  })
})

describe('webVideoOf', () => {
  it('knows video hosts, and a YouTube video has its thumbnail', () => {
    const thumb = { thumbUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg' }
    expect(webVideoOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual(thumb)
    expect(webVideoOf('https://youtu.be/dQw4w9WgXcQ?t=3')).toEqual(thumb)
    expect(webVideoOf('https://youtube.com/shorts/dQw4w9WgXcQ')).toEqual(thumb)
    expect(webVideoOf('https://vimeo.com/123456')).toEqual({})
    expect(webVideoOf('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(webVideoOf('not a url')).toBeNull()
  })
})

describe('createLinkPreviews', () => {
  it('fetches nothing while the setting is off', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const readPage = vi.fn()
    const previews = createLinkPreviews({ mediaDir: tmp(), enabled: () => false, readPage })
    expect(await previews.preview('https://example.com')).toBeNull()
    expect(readPage).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('fetches once per URL and keeps the result on disk', async () => {
    const mediaDir = tmp()
    const readPage = vi.fn(
      async () =>
        '<meta property="og:title" content="Hello"><meta property="og:image" content="https://cdn/x.png">'
    )
    const fetchImage = vi.fn(async (dir: string) => {
      const file = path.join(dir, 'thumb.png')
      fs.writeFileSync(file, 'png')
      return file
    })
    const deps = { mediaDir, enabled: () => true, readPage, fetchImage }
    const previews = createLinkPreviews(deps)
    const want = { title: 'Hello', thumbPath: path.join(mediaDir, 'links', 'thumb.png') }
    expect(await previews.preview('https://example.com/p')).toEqual(want)
    expect(await previews.preview('https://example.com/p')).toEqual(want)
    expect(readPage).toHaveBeenCalledTimes(1)
    expect(fetchImage).toHaveBeenCalledWith(path.join(mediaDir, 'links'), 'https://cdn/x.png')

    // A restart reads the kept result instead of fetching again.
    expect(await createLinkPreviews(deps).preview('https://example.com/p')).toEqual(want)
    expect(readPage).toHaveBeenCalledTimes(1)
  })

  it("uses a YouTube video's own thumbnail, and a failure answers null quietly", async () => {
    const fetchImage = vi.fn(async () => '/media/links/yt.jpg')
    const previews = createLinkPreviews({
      mediaDir: tmp(),
      enabled: () => true,
      readPage: async () => {
        throw new Error('offline')
      },
      fetchImage
    })
    expect(await previews.preview('https://youtu.be/dQw4w9WgXcQ')).toEqual({
      thumbPath: '/media/links/yt.jpg'
    })
    expect(fetchImage).toHaveBeenCalledWith(
      expect.any(String),
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
    )
    expect(await previews.preview('https://example.com/down')).toBeNull()
    expect(await previews.preview('file:///etc/passwd')).toBeNull()
  })
})
