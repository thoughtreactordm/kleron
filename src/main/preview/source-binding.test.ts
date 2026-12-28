import { describe, expect, it } from 'vitest'
import {
  normalizeSourcePath,
  parseAndNormalizeSourceBinding,
  parseSourceBinding
} from './source-binding'

describe('source-binding helpers', () => {
  it('parses POSIX bindings with and without componentName', () => {
    expect(parseSourceBinding('1:/repo/src/Button.vue:12:4')).toEqual({
      file: '/repo/src/Button.vue',
      line: 12,
      column: 4
    })
    expect(parseSourceBinding('1:/repo/src/Button.vue:12:4:PrimaryButton')).toEqual({
      file: '/repo/src/Button.vue',
      line: 12,
      column: 4,
      componentName: 'PrimaryButton'
    })
  })

  it('preserves Windows drive letters in paths', () => {
    expect(parseSourceBinding('1:C:\\repo\\src\\App.vue:8:2:App')).toEqual({
      file: 'C:\\repo\\src\\App.vue',
      line: 8,
      column: 2,
      componentName: 'App'
    })
  })

  it('returns null for invalid or mismatched versions', () => {
    expect(parseSourceBinding(null)).toBeNull()
    expect(parseSourceBinding('')).toBeNull()
    expect(parseSourceBinding('2:/repo/src/App.vue:1:1')).toBeNull()
    expect(parseSourceBinding('1:/repo/src/App.vue:abc:1')).toBeNull()
    expect(parseSourceBinding('1:onlytwo')).toBeNull()
  })

  it('normalizes paths inside projectRoot to workspace-relative POSIX paths', () => {
    expect(normalizeSourcePath('/repo/src/components/Card.vue', '/repo')).toBe(
      'src/components/Card.vue'
    )
    expect(normalizeSourcePath('/other/lib/Widget.vue', '/repo')).toBe('/other/lib/Widget.vue')
    expect(normalizeSourcePath('/repo/src/Card.vue', null)).toBe('/repo/src/Card.vue')
  })

  it('parses and normalizes bindings together', () => {
    expect(parseAndNormalizeSourceBinding('1:/repo/src/Header.vue:42:7:Header', '/repo')).toEqual({
      file: 'src/Header.vue',
      line: 42,
      column: 7,
      componentName: 'Header'
    })
    expect(parseAndNormalizeSourceBinding('invalid', '/repo')).toBeNull()
  })
})
