import path from 'path'
import { pathToFileURL } from 'url'
import { describe, expect, it } from 'vitest'
import { shouldReloadAppAfterFailedLoad } from '../failedLoad'

const indexPath = path.resolve('out', 'renderer', 'index.html')
const indexUrl = pathToFileURL(indexPath).href
const NOT_FOUND = -6
const ABORTED = -3

describe('shouldReloadAppAfterFailedLoad', () => {
  it('recovers from a route left in a file URL (the Ctrl+R grey window)', () => {
    expect(shouldReloadAppAfterFailedLoad('file:///welcome', NOT_FOUND, true, indexPath)).toBe(true)
  })

  it('recovers from any other missing file', () => {
    const other = pathToFileURL(path.resolve('out', 'renderer', 'missing.html')).href
    expect(shouldReloadAppAfterFailedLoad(other, NOT_FOUND, true, indexPath)).toBe(true)
  })

  it('never reloads when index.html itself failed, so it cannot loop', () => {
    expect(shouldReloadAppAfterFailedLoad(indexUrl, NOT_FOUND, true, indexPath)).toBe(false)
    expect(shouldReloadAppAfterFailedLoad(`${indexUrl}#/welcome`, NOT_FOUND, true, indexPath)).toBe(
      false
    )
  })

  it('ignores cancelled navigations, subframes and non-file URLs', () => {
    expect(shouldReloadAppAfterFailedLoad('file:///welcome', ABORTED, true, indexPath)).toBe(false)
    expect(shouldReloadAppAfterFailedLoad('file:///welcome', NOT_FOUND, false, indexPath)).toBe(
      false
    )
    expect(
      shouldReloadAppAfterFailedLoad('http://localhost:5173/welcome', NOT_FOUND, true, indexPath)
    ).toBe(false)
  })
})
