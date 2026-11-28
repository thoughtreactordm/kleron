import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { findSpaceIcon } from './spaceIcon'

const dirs: string[] = []
function project(files: Record<string, string | Buffer>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'space-icon-'))
  dirs.push(dir)
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), content)
  }
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('findSpaceIcon', () => {
  it('returns null when the folder has no icon', async () => {
    expect(await findSpaceIcon(project({ 'README.md': '#' }))).toBeNull()
  })

  it('prefers an app icon over a favicon', async () => {
    const dir = project({
      'public/favicon.svg': '<svg id="fav"/>',
      'resources/icon.svg': '<svg id="app"/>'
    })
    const url = await findSpaceIcon(dir)
    expect(url).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(Buffer.from(url!.split(',')[1], 'base64').toString()).toBe('<svg id="app"/>')
  })

  it('types raster icons by extension', async () => {
    expect(await findSpaceIcon(project({ 'build/icon.png': Buffer.from([1, 2, 3]) }))).toMatch(
      /^data:image\/png;base64,/
    )
  })

  it('skips empty and oversized files', async () => {
    const dir = project({
      'resources/icon.svg': '',
      'build/icon.png': Buffer.alloc(600 * 1024),
      'favicon.svg': '<svg/>'
    })
    expect(Buffer.from((await findSpaceIcon(dir))!.split(',')[1], 'base64').toString()).toBe(
      '<svg/>'
    )
  })

  it('rejects relative paths', async () => {
    expect(await findSpaceIcon('relative/dir')).toBeNull()
  })
})
