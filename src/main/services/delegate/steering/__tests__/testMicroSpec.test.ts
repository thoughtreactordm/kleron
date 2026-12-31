import { describe, expect, it } from 'vitest'
import { KLERON_TEST_MICRO_SPEC, mountPreloadFiles } from '../testMicroSpec'

describe('KLERON_TEST_MICRO_SPEC', () => {
  it('carries the load-bearing rules in one short text', () => {
    expect(KLERON_TEST_MICRO_SPEC).toContain('happy-dom')
    expect(KLERON_TEST_MICRO_SPEC).toContain('mountInApp')
    expect(KLERON_TEST_MICRO_SPEC).toContain('findComponent')
    expect(KLERON_TEST_MICRO_SPEC).toContain('vi.hoisted')
    expect(KLERON_TEST_MICRO_SPEC.length).toBeLessThan(1600)
  })
})

describe('mountPreloadFiles', () => {
  const domPrompt = 'Write src/widget.dom.test.ts covering the panel'

  it('appends mount.ts for a dom test target in a Kleron project', () => {
    expect(
      mountPreloadFiles({
        files: ['src/a.ts'],
        prompt: domPrompt,
        microSpec: 'kleron-tests',
        mountExists: true
      })
    ).toEqual(['src/a.ts', 'src/renderer/src/__tests__/mount.ts'])
  })

  it('leaves the list alone when mount.ts is already preloaded', () => {
    const files = ['./src/renderer/src/__tests__/mount.ts']
    expect(
      mountPreloadFiles({ files, prompt: domPrompt, microSpec: 'kleron-tests', mountExists: true })
    ).toBeUndefined()
  })

  it('recognises mount.ts under other spellings (backslashes, duplicate slashes)', () => {
    for (const files of [
      ['src\\renderer\\src\\__tests__\\mount.ts'],
      ['src//renderer/src/__tests__/mount.ts'],
      ['./src//renderer//src/__tests__/mount.ts']
    ]) {
      expect(
        mountPreloadFiles({
          files,
          prompt: domPrompt,
          microSpec: 'kleron-tests',
          mountExists: true
        })
      ).toBeUndefined()
    }
  })

  it('recognises mount.ts by its absolute path in the project', () => {
    for (const [root, file] of [
      ['/work/proj', '/work/proj/src/renderer/src/__tests__/mount.ts'],
      ['C:\\Work\\proj', 'c:\\work\\proj\\src\\renderer\\src\\__tests__\\mount.ts']
    ]) {
      const opts = { files: [file], prompt: domPrompt, microSpec: 'kleron-tests' }
      expect(mountPreloadFiles({ ...opts, mountExists: true, projectPath: root })).toBeUndefined()
      expect(
        mountPreloadFiles({ ...opts, mountExists: true, projectPath: '/elsewhere' })
      ).toHaveLength(2)
    }
  })

  it('does nothing without the micro-spec, the file, or a dom target', () => {
    expect(mountPreloadFiles({ files: [], prompt: domPrompt, mountExists: true })).toBeUndefined()
    expect(
      mountPreloadFiles({
        files: [],
        prompt: domPrompt,
        microSpec: 'kleron-tests',
        mountExists: false
      })
    ).toBeUndefined()
    expect(
      mountPreloadFiles({
        files: [],
        prompt: 'Write src/widget.test.ts covering the helper',
        microSpec: 'kleron-tests',
        mountExists: true
      })
    ).toBeUndefined()
  })
})
