import { describe, expect, it } from 'vitest'
import { resolveProjectFilePath } from './resolveProjectFilePath'

describe('resolveProjectFilePath', () => {
  it('resolves project-relative paths', () => {
    expect(resolveProjectFilePath('src/app.ts', '/work/project')).toBe('/work/project/src/app.ts')
    expect(resolveProjectFilePath('./src/app.ts', '/work/project/')).toBe(
      '/work/project/src/app.ts'
    )
  })

  it('preserves absolute paths', () => {
    expect(resolveProjectFilePath('/work/project/src/app.ts', '/work/project')).toBe(
      '/work/project/src/app.ts'
    )
    expect(resolveProjectFilePath('C:\\work\\project\\src\\app.ts', 'C:\\work\\project')).toBe(
      'C:\\work\\project\\src\\app.ts'
    )
  })

  it('uses the project platform separator for relative paths', () => {
    expect(resolveProjectFilePath('src/app.ts', 'C:\\work\\project')).toBe(
      'C:\\work\\project\\src\\app.ts'
    )
  })

  it('leaves relative paths unchanged without a project root', () => {
    expect(resolveProjectFilePath('src/app.ts')).toBe('src/app.ts')
  })
})
