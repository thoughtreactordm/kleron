import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { svgMask } from '../useSpacesStrip'

function toDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
}

function decodeMaskSvg(mask: string | null): string {
  expect(mask).toMatch(/^url\("data:image\/svg\+xml;utf8,/)
  const encoded = mask!.slice('url("data:image/svg+xml;utf8,'.length, -2)
  return decodeURIComponent(encoded)
}

describe('svgMask', () => {
  it('strips explicit [data-icon-plate] layers and filters from Kleron resources/icon.svg', () => {
    const iconSvg = readFileSync(resolve(process.cwd(), 'resources/icon.svg'), 'utf8')
    const masked = decodeMaskSvg(svgMask(toDataUrl(iconSvg)))

    expect(masked).not.toContain('data-icon-plate')
    expect(masked).not.toContain('filter="url(#mark-shadow)"')
    // Only the two hex mark paths remain outside <defs>
    const doc = new DOMParser().parseFromString(masked, 'image/svg+xml')
    for (const defs of doc.querySelectorAll('defs')) defs.remove()
    expect(doc.querySelectorAll('circle, ellipse, rect')).toHaveLength(0)
    expect(doc.querySelectorAll('path')).toHaveLength(2)
  })

  it('still strips a full-bleed first-shape plate on standard app icons', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="49" fill="#000"/><path d="M20 20h60v60H20z" fill="#fff"/></svg>'
    const masked = decodeMaskSvg(svgMask(toDataUrl(svg)))
    expect(masked).not.toContain('<circle')
    expect(masked).toContain('<path')
  })
})
