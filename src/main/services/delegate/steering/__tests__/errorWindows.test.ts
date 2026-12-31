// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fileReferences, findReworkFiles, sliceAround, windowsAround } from '../errorWindows'

const source = (lines: number): string =>
  Array.from({ length: lines }, (_, i) => `line ${i + 1}\n`).join('')

describe('fileReferences', () => {
  it.each([
    ['src/a.ts:120', 120],
    ['src/a.ts:120:5', 120],
    ['src/a.ts(120,5): error TS2322', 120],
    ['src\\a.ts:120', 120],
    ['./src/a.ts:7', 7],
    [' ❯ src/a.ts:12:5', 12],
    ['at run (/work/proj/src/a.ts:9:1)', 9],
    ['src/a.ts(42,10,42,15): error CS1002', 42],
    ['"src/a.ts":12', 12],
    ['File "src/a.ts", line 42, in <module>', 42],
    ['  File "/work/proj/src/a.ts", line 42', 42]
  ])('reads %s', (text, line) => {
    expect(fileReferences(text, '/work/proj')).toEqual([{ path: 'src/a.ts', lines: [line] }])
  })

  it.each([
    '../outside.ts:10',
    '/etc/hosts.conf:10',
    'https://example.com:443',
    'https://example.com/src/a.ts:10',
    'node_modules/vitest/dist/index.js:10:2',
    'src/a.ts:0',
    'started at 10:01, port localhost:3000'
  ])('finds nothing in %s', (text) => {
    expect(fileReferences(text, '/work/proj')).toEqual([])
  })

  it.each([
    ['  --> src/lib.rs:42:10', 'src/lib.rs'],
    ['src\\Program.cs(42,10): error CS1002: ; expected', 'src/Program.cs'],
    ['./main.go:42:2: undefined: x', 'main.go'],
    ['src/main.c:42:5: error: expected', 'src/main.c'],
    ['tests/test_app.py:42: AssertionError', 'tests/test_app.py']
  ])('reads other languages: %s', (text, path) => {
    expect(fileReferences(text, '/work/proj')).toEqual([{ path, lines: [42] }])
  })

  describe('with spaces in a path', () => {
    const WINDOWS = 'C:\\Users\\name\\Documents\\Software Dev\\repo'
    const has =
      (...files: string[]) =>
      (path: string): boolean =>
        files.includes(path)

    it.each([
      `${WINDOWS}\\src\\a.ts:42:5`,
      `at run (${WINDOWS}\\src\\a.ts:42:5)`,
      `${WINDOWS.toLowerCase()}\\src\\a.ts(42,5): error TS2322`,
      `C:/Users/name/Documents/Software Dev/repo/src/a.ts:42`,
      `Error in ${WINDOWS}\\src\\a.ts:42`,
      `File "${WINDOWS}\\src\\a.ts", line 42, in run`
    ])('finds the project in %s', (text) => {
      expect(fileReferences(text, WINDOWS)).toEqual([{ path: 'src/a.ts', lines: [42] }])
    })

    it('goes by the quotes', () => {
      const text = `"src/my file.ts":12 and File "src/my app.py", line 3`
      expect(fileReferences(text, '/work/proj')).toEqual([
        { path: 'src/my file.ts', lines: [12] },
        { path: 'src/my app.py', lines: [3] }
      ])
    })

    it.each([
      'src/my file.ts:12:5',
      '/work/proj/src/my file.ts(12,5): error',
      'in src/my file.ts:12'
    ])('goes by what exists without quotes: %s', (text) => {
      const found = fileReferences(text, '/work/proj', has('src/my file.ts'))
      expect(found).toEqual([{ path: 'src/my file.ts', lines: [12] }])
    })

    it('never joins words to a path that does not exist', () => {
      const text = 'see /work/proj/README and src/a.ts:12'
      expect(fileReferences(text, '/work/proj', has('src/a.ts'))).toEqual([
        { path: 'src/a.ts', lines: [12] }
      ])
    })

    it.each([
      '"/etc/my hosts.conf":10',
      '"../other repo/a.ts":10',
      'File "/usr/lib/python3.14/json/decoder.py", line 345',
      'File ".venv/lib/python3.14/site-packages/requests/api.py", line 59'
    ])('stays inside the project: %s', (text) => {
      expect(fileReferences(text, '/work/proj', () => true)).toEqual([])
    })
  })

  it('groups the lines of one file, each once', () => {
    const text = 'src/a.ts:3\nsrc/b.ts(9,1)\n./src/a.ts:3:8\nsrc/a.ts:40'
    expect(fileReferences(text)).toEqual([
      { path: 'src/a.ts', lines: [3, 40] },
      { path: 'src/b.ts', lines: [9] }
    ])
  })
})

describe('windowsAround', () => {
  it('joins windows that overlap or touch, and keeps the others apart', () => {
    expect(windowsAround([700, 115, 100], 900)).toEqual([
      [70, 145],
      [670, 730]
    ])
    expect(windowsAround([100, 161], 900)).toEqual([[70, 191]])
    expect(windowsAround([100, 162], 900)).toEqual([
      [70, 130],
      [132, 192]
    ])
  })

  it('stays inside the file', () => {
    expect(windowsAround([5, 899], 900)).toEqual([
      [1, 35],
      [869, 900]
    ])
    expect(windowsAround([901], 900)).toEqual([])
  })
})

describe('sliceAround', () => {
  it('sends a file of 400 lines whole', () => {
    expect(sliceAround(source(400), [10])).toEqual({ text: source(400), totalLines: 400 })
  })

  it('numbers the lines of a longer one and marks the gap', () => {
    const slice = sliceAround(source(900), [100, 115, 700])
    const rows = slice?.text.split('\n') ?? []
    expect(slice?.ranges).toEqual([
      [70, 145],
      [670, 730]
    ])
    expect([rows[0], rows[75], rows[76], rows[77]]).toEqual([
      ' 70| line 70',
      '145| line 145',
      '...',
      '670| line 670'
    ])
  })

  it('has nothing to show of a long file that no longer reaches the line', () => {
    expect(sliceAround(source(401), [500])).toBeNull()
  })
})

describe('findReworkFiles', () => {
  let dir = ''
  let outside = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rework-'))
    outside = mkdtempSync(join(tmpdir(), 'rework-out-'))
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'src/small.ts'), source(20))
    writeFileSync(join(dir, 'src/big.ts'), source(600))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  })

  it('cuts a long file and takes a short one whole', () => {
    const [small, big] = findReworkFiles('src/small.ts:3 and src/big.ts:300', dir)
    expect(small).toEqual({
      path: 'src/small.ts',
      lines: [3],
      totalLines: 20,
      bytes: source(20).length
    })
    expect(big).toMatchObject({ path: 'src/big.ts', totalLines: 600, ranges: [[270, 330]] })
    expect(big.bytes).toBeLessThan(1000)
  })

  it('reads files with spaces in their name or folder', () => {
    writeFileSync(join(dir, 'src/my file.py'), source(5))
    const text = `File "${join(dir, 'src/my file.py')}", line 2\nsrc/my file.py:4: AssertionError`
    expect(findReworkFiles(text, dir)).toMatchObject([{ path: 'src/my file.py', lines: [2, 4] }])
  })

  it('leaves a short file the caller listed alone, and replaces a long one', () => {
    const files = ['./src/small.ts', join(dir, 'src/big.ts')]
    const found = findReworkFiles('src/small.ts:3 src/big.ts:300', dir, files)
    expect(found.map((f) => f.path)).toEqual(['src/big.ts'])
  })

  it('skips what is missing, binary, a folder, or outside through a link', () => {
    writeFileSync(join(dir, 'src/blob.bin'), 'a\0b')
    mkdirSync(join(dir, 'src/folder.d'))
    writeFileSync(join(outside, 'secret.ts'), 'secret')
    symlinkSync(join(outside, 'secret.ts'), join(dir, 'src/link.ts'))
    const prompt = 'src/gone.ts:1 src/blob.bin:1 src/folder.d:1 src/link.ts:1'
    expect(findReworkFiles(prompt, dir)).toEqual([])
  })
})
