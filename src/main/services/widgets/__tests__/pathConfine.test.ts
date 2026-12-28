import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { confineToDir, confineRealPath } from '../pathConfine'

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

// Real directories: widgets/demo is the widget folder, `outside` is the rest of
// the disk a planted link would try to reach.
describe('confineRealPath (symlink-aware jail)', () => {
  let tmp: string
  let widget: string
  let outside: string

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-confine-')))
    widget = path.join(tmp, 'widgets', 'demo')
    outside = path.join(tmp, 'outside')
    fs.mkdirSync(path.join(widget, 'data'), { recursive: true })
    fs.mkdirSync(path.join(widget, 'assets'))
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, 'secret'), 'secret')
    fs.writeFileSync(path.join(widget, 'assets', 'app.js'), '')
  })

  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

  it('resolves ordinary files, including ones not written yet', () => {
    expect(confineRealPath(widget, '', 'assets/app.js')).toBe(path.join(widget, 'assets/app.js'))
    expect(confineRealPath(widget, 'data', 'new/notes.json')).toBe(
      path.join(widget, 'data', 'new', 'notes.json')
    )
  })

  it('still rejects lexical traversal', () => {
    expect(confineRealPath(widget, 'data', '../manifest.json')).toBeNull()
    expect(confineRealPath(widget, '', '../../outside/secret')).toBeNull()
  })

  it('rejects an asset symlinked to a file outside the widget', (ctx) => {
    try {
      fs.symlinkSync(path.join(outside, 'secret'), path.join(widget, 'assets', 'leak'), 'file')
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
      ctx.skip()
    }
    expect(confineRealPath(widget, '', 'assets/leak')).toBeNull()
  })

  it('rejects a data dir that is itself a link out of the widget', () => {
    fs.rmSync(path.join(widget, 'data'), { recursive: true })
    fs.symlinkSync(outside, path.join(widget, 'data'), 'junction')
    expect(confineRealPath(widget, 'data', 'secret')).toBeNull()
    expect(confineRealPath(widget, 'data', 'fresh.txt')).toBeNull()
  })

  it('rejects a data dir linked elsewhere inside the widget', () => {
    fs.rmSync(path.join(widget, 'data'), { recursive: true })
    fs.symlinkSync(widget, path.join(widget, 'data'), 'junction')
    expect(confineRealPath(widget, 'data', 'manifest.json')).toBeNull()
  })

  it('rejects a dangling link, which a write would follow', (ctx) => {
    try {
      fs.symlinkSync(path.join(outside, 'not-yet'), path.join(widget, 'data', 'trap'), 'file')
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
      ctx.skip()
    }
    expect(confineRealPath(widget, 'data', 'trap')).toBeNull()
  })

  it('allows links that stay inside the jail', (ctx) => {
    try {
      fs.symlinkSync(
        path.join(widget, 'assets', 'app.js'),
        path.join(widget, 'assets', 'alias.js'),
        'file'
      )
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
      ctx.skip()
    }
    expect(confineRealPath(widget, '', 'assets/alias.js')).toBe(path.join(widget, 'assets/app.js'))
  })

  it('trusts a widget folder that is itself a symlink (developed elsewhere)', () => {
    const linked = path.join(tmp, 'widgets', 'linked')
    fs.symlinkSync(widget, linked, 'junction')
    expect(confineRealPath(linked, '', 'assets/app.js')).toBe(path.join(widget, 'assets/app.js'))
  })

  it('passes through when the root does not exist yet', () => {
    const missing = path.join(tmp, 'widgets', 'missing')
    expect(confineRealPath(missing, 'data', 'a.txt')).toBe(path.join(missing, 'data', 'a.txt'))
  })
})
