import { describe, it, expect } from 'vitest'
import * as path from 'path'
import { confineToDir } from '../pathConfine'

const BASE = path.resolve('/home/u/.kleron/widgets/demo')

describe('confineToDir (the fs jail)', () => {
  it('resolves nested paths inside the base', () => {
    expect(confineToDir(BASE, 'index.html')).toBe(path.join(BASE, 'index.html'))
    expect(confineToDir(BASE, 'assets/app.js')).toBe(path.join(BASE, 'assets/app.js'))
  })

  it('allows the base directory itself', () => {
    expect(confineToDir(BASE, '.')).toBe(BASE)
  })

  it('rejects traversal out of the base', () => {
    expect(confineToDir(BASE, '../evil')).toBeNull()
    expect(confineToDir(BASE, 'a/../../evil')).toBeNull()
    expect(confineToDir(BASE, '../../../../etc/passwd')).toBeNull()
  })

  it('rejects an absolute path that escapes the base', () => {
    expect(confineToDir(BASE, '/etc/passwd')).toBeNull()
  })

  it('does not treat a sibling with a shared prefix as inside', () => {
    // /home/u/.kleron/widgets/demo-evil must not count as inside /demo.
    expect(confineToDir(BASE, '../demo-evil/x')).toBeNull()
  })

  it('rejects an empty relative path', () => {
    expect(confineToDir(BASE, '')).toBeNull()
  })
})
