import fs from 'fs'
import path from 'path'
import { describe, it, expect } from 'vitest'
import { classifyPreviewability, type PackageJsonShape } from './previewSupportDetection'
import { resolvePreviewRootFrom } from '../../shared/preview/previewRoot'

const noFiles = (): boolean => false
const files =
  (...present: string[]) =>
  (rel: string): boolean =>
    present.includes(rel)

describe('classifyPreviewability', () => {
  it("classifies Kleron's own package.json as native", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')
    ) as PackageJsonShape
    // Kleron also has vite + vue: native has to win over web.
    const result = classifyPreviewability(pkg, files('electron.vite.config.ts'))
    expect(result.previewable).toBe('native')
    expect(result.reason).toMatch(/Electron/)
  })

  it('classifies a Nuxt site (kleron-site) as web', () => {
    const pkg: PackageJsonShape = {
      scripts: { dev: 'nuxt dev', build: 'nuxt build' },
      dependencies: { nuxt: '^4.0.0', '@nuxt/ui': '^4.0.0' }
    }
    expect(classifyPreviewability(pkg, noFiles)).toEqual({ previewable: 'web', reason: null })
  })

  it('classifies a CLI with a start script as unknown', () => {
    const pkg: PackageJsonShape = {
      scripts: { start: 'node dist/index.js' },
      dependencies: { commander: '^12.0.0' }
    }
    const result = classifyPreviewability(pkg, noFiles)
    expect(result.previewable).toBe('unknown')
    expect(result.reason).toContain('npm start')
  })

  it('classifies a folder with no package.json as none', () => {
    expect(classifyPreviewability(null, noFiles).previewable).toBe('none')
  })

  it('classifies a web project with no runnable script as none', () => {
    const pkg: PackageJsonShape = {
      scripts: { build: 'vite build' },
      devDependencies: { vite: '6' }
    }
    expect(classifyPreviewability(pkg, noFiles).previewable).toBe('none')
  })

  it('detects Tauri by dependency or by src-tauri/', () => {
    const viteApp: PackageJsonShape = { scripts: { dev: 'vite' }, devDependencies: { vite: '6' } }
    expect(classifyPreviewability(viteApp, files('src-tauri')).previewable).toBe('native')
    expect(
      classifyPreviewability({ ...viteApp, dependencies: { '@tauri-apps/api': '2' } }, noFiles)
        .previewable
    ).toBe('native')
  })

  it('treats a vite config or index.html as a web signal', () => {
    const pkg: PackageJsonShape = { scripts: { dev: 'some-server' } }
    expect(classifyPreviewability(pkg, files('vite.config.ts')).previewable).toBe('web')
    expect(classifyPreviewability(pkg, files('index.html')).previewable).toBe('web')
  })
})

describe('resolvePreviewRootFrom', () => {
  it('follows the active repo by default', () => {
    expect(resolvePreviewRootFrom('/pm', '/site', 'activeRepo')).toBe('/site')
  })

  it('pins the PM root when preview.defaultCwd is pmRoot', () => {
    expect(resolvePreviewRootFrom('/pm', '/site', 'pmRoot')).toBe('/pm')
  })

  it('falls back to the other scope, then null', () => {
    expect(resolvePreviewRootFrom(null, '/site', 'pmRoot')).toBe('/site')
    expect(resolvePreviewRootFrom('/pm', null, 'activeRepo')).toBe('/pm')
    expect(resolvePreviewRootFrom(null, null, 'activeRepo')).toBeNull()
  })
})
