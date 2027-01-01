import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { disposePrettierWorker } from '../../../formatter/prettierProject'
import { formatWritten, hasUncommittedChanges } from '../formatWrites'

const REPO_PRETTIER = resolve(__dirname, '../../../../../node_modules/prettier')
const CONFIG = { '.prettierrc': 'semi: false\nsingleQuote: true\n' }

const dirs: string[] = []
function project(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kleron-format-')))
  dirs.push(root)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
  mkdirSync(join(root, 'node_modules'))
  symlinkSync(REPO_PRETTIER, join(root, 'node_modules', 'prettier'), 'junction')
  return root
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
afterAll(() => disposePrettierWorker())

describe('formatWritten', () => {
  it('formats a new file, and one that was formatted before the job', async () => {
    const path = join(project(CONFIG), 'a.ts')
    const after = 'const a = "x";\n'
    const formatted = "const a = 'x'\n"
    expect(await formatWritten({ path, before: null, after })).toBe(formatted)
    expect(await formatWritten({ path, before: 'const b = 1\n', after })).toBe(formatted)
  })

  it('leaves a file alone that was not formatted before the job, or cannot be read', async () => {
    const path = join(project(CONFIG), 'a.ts')
    const after = 'const a = "x";\n'
    expect(await formatWritten({ path, before: 'const b = 1;\n', after })).toBeUndefined()
    expect(await formatWritten({ path, before: null, after: 'const = {' })).toBeUndefined()
  })

  it('needs the project to have chosen Prettier, not just to have it installed', async () => {
    const written = { before: null, after: "const a = 'x'\n" }
    const none = join(project({ 'package.json': '{}' }), 'a.ts')
    expect(await formatWritten({ path: none, ...written })).toBeUndefined()
    const dependency = project({ 'package.json': '{"devDependencies":{"prettier":"3"}}' })
    expect(await formatWritten({ path: join(dependency, 'src/a.ts'), ...written })).toBe(
      'const a = "x";\n'
    )
  })

  it('keeps CRLF line endings', async () => {
    const path = join(project(CONFIG), 'a.ts')
    const file = { path, before: 'const b = 1\r\n', after: 'const b = 1;\r\nconst c = 2\r\n' }
    expect(await formatWritten(file)).toBe('const b = 1\r\nconst c = 2\r\n')
  })
})

describe('hasUncommittedChanges', () => {
  it('compares with the last commit, and counts an untracked file as uncommitted', async () => {
    const root = project({ 'src/a.ts': 'one\n', 'new.ts': 'x\n' })
    const path = join(root, 'src/a.ts')
    expect(await hasUncommittedChanges(path, 'other\n')).toBe(false)

    const git = (...args: string[]): Buffer =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root })
    git('init', '-q')
    git('add', 'src/a.ts')
    git('commit', '-q', '-m', 'x')
    expect(await hasUncommittedChanges(path, 'one\r\n')).toBe(false)
    expect(await hasUncommittedChanges(path, 'one\ntwo\n')).toBe(true)
    expect(await hasUncommittedChanges(join(root, 'new.ts'), 'x\n')).toBe(true)
  })
})
