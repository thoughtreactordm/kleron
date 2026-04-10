import { describe, it, expect } from 'vitest'
import picomatch from 'picomatch'
import { isExcluded, allurbaseSourceMapPlugin } from '../src/plugin'
import type { SourceMapAdapter, InjectionSite } from '../src/adapter'
import type { Plugin } from 'vite'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function dummyAdapter(ext = '.test-ext'): SourceMapAdapter {
  return {
    name: 'test-dummy',
    test: (cleanId) => cleanId.endsWith(ext),
    collectInjectionSites: (): InjectionSite[] => [{ offset: 0, line: 1, column: 0 }]
  }
}

function callTransform(
  plugin: Plugin,
  code: string,
  id: string
): { code: string; map: unknown } | null {
  const transform = (plugin as Record<string, unknown>).transform as (
    code: string,
    id: string
  ) => { code: string; map: unknown } | null
  return transform.call({}, code, id)
}

// ---------------------------------------------------------------------------
// isExcluded — unit tests
// ---------------------------------------------------------------------------

describe('isExcluded', () => {
  it('returns true for paths under node_modules (no includePackages)', () => {
    expect(isExcluded('/project/node_modules/foo/bar.vue', null)).toBe(true)
  })

  it('returns true for deeply nested node_modules paths', () => {
    expect(isExcluded('/project/node_modules/@scope/pkg/node_modules/inner/file.ts', null)).toBe(
      true
    )
  })

  it('returns false for paths NOT under node_modules', () => {
    expect(isExcluded('/project/src/App.vue', null)).toBe(false)
  })

  it('returns false when includePackages matcher matches the path', () => {
    const matcher = picomatch(['**/node_modules/@my-org/ui-kit/**'])
    expect(isExcluded('/project/node_modules/@my-org/ui-kit/Button.vue', matcher)).toBe(false)
  })

  it('returns true for node_modules paths that do NOT match includePackages', () => {
    const matcher = picomatch(['**/node_modules/@my-org/ui-kit/**'])
    expect(isExcluded('/project/node_modules/lodash/index.js', matcher)).toBe(true)
  })

  it('normalizes backslashes before matching', () => {
    const matcher = picomatch(['**/node_modules/@my-org/ui-kit/**'])
    expect(isExcluded('C:\\project\\node_modules\\@my-org\\ui-kit\\Button.vue', matcher)).toBe(
      false
    )
  })
})

// ---------------------------------------------------------------------------
// Plugin — apply: 'serve'
// ---------------------------------------------------------------------------

describe('plugin properties', () => {
  it('has apply set to "serve"', () => {
    const plugin = allurbaseSourceMapPlugin({ adapters: [] })
    expect((plugin as Record<string, unknown>).apply).toBe('serve')
  })

  it('has enforce set to "pre"', () => {
    const plugin = allurbaseSourceMapPlugin({ adapters: [] })
    expect((plugin as Record<string, unknown>).enforce).toBe('pre')
  })

  it('has the correct plugin name', () => {
    const plugin = allurbaseSourceMapPlugin({ adapters: [] })
    expect(plugin.name).toBe('allurbase:source-map')
  })
})

// ---------------------------------------------------------------------------
// Plugin transform — node_modules exclusion
// ---------------------------------------------------------------------------

describe('plugin transform — node_modules exclusion', () => {
  it('returns null for files under node_modules (default config)', () => {
    const plugin = allurbaseSourceMapPlugin({ adapters: [dummyAdapter('.vue')] })
    const result = callTransform(
      plugin,
      '<template><div>hello</div></template>',
      '/project/node_modules/some-lib/Comp.vue'
    )
    expect(result).toBeNull()
  })

  it('processes files under node_modules when includePackages matches', () => {
    const plugin = allurbaseSourceMapPlugin({
      adapters: [dummyAdapter('.vue')],
      includePackages: ['**/node_modules/@my-org/ui-kit/**']
    })
    const result = callTransform(
      plugin,
      '<template><div>hello</div></template>',
      '/project/node_modules/@my-org/ui-kit/Button.vue'
    )
    expect(result).not.toBeNull()
    expect(result!.code).toContain('data-allurbase-source')
  })

  it('still excludes non-matching node_modules even with includePackages', () => {
    const plugin = allurbaseSourceMapPlugin({
      adapters: [dummyAdapter('.vue')],
      includePackages: ['**/node_modules/@my-org/ui-kit/**']
    })
    const result = callTransform(
      plugin,
      '<template><div>hello</div></template>',
      '/project/node_modules/lodash/index.vue'
    )
    expect(result).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Plugin transform — non-node_modules files pass through
// ---------------------------------------------------------------------------

describe('plugin transform — non-node_modules files', () => {
  it('processes non-node_modules files that match an adapter', () => {
    const plugin = allurbaseSourceMapPlugin({ adapters: [dummyAdapter('.vue')] })
    const result = callTransform(
      plugin,
      '<template><div>hello</div></template>',
      '/project/src/App.vue'
    )
    expect(result).not.toBeNull()
    expect(result!.code).toContain('data-allurbase-source')
  })
})

// ---------------------------------------------------------------------------
// Negative-path fixtures — unmatched file types return null
// ---------------------------------------------------------------------------

describe('plugin transform — negative-path (no matching adapter)', () => {
  const plugin = allurbaseSourceMapPlugin({ adapters: [dummyAdapter('.vue')] })

  it('returns null for .jsx files (no matching adapter)', () => {
    const result = callTransform(
      plugin,
      'export default function App() { return <div>hi</div> }',
      '/project/src/App.jsx'
    )
    expect(result).toBeNull()
  })

  it('returns null for .tsx files (no matching adapter)', () => {
    const result = callTransform(
      plugin,
      'export default function App(): JSX.Element { return <div>hi</div> }',
      '/project/src/App.tsx'
    )
    expect(result).toBeNull()
  })

  it('returns null for .astro files (no matching adapter)', () => {
    const result = callTransform(
      plugin,
      '---\nconst title = "Hello"\n---\n<html><body>{title}</body></html>',
      '/project/src/pages/index.astro'
    )
    expect(result).toBeNull()
  })
})
