import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import {
  disposePrettierWorker,
  formatWithProjectPrettier,
  nearestPrettierConfig,
  projectPrettier
} from '../prettierProject'

const REPO_PRETTIER = path.resolve(__dirname, '../../../../node_modules/prettier')

const dirs: string[] = []
function project(files: Record<string, string>, withPrettier: boolean): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-prettier-')))
  dirs.push(root)
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), text)
  }
  if (withPrettier) {
    fs.mkdirSync(path.join(root, 'node_modules'))
    fs.symlinkSync(REPO_PRETTIER, path.join(root, 'node_modules', 'prettier'), 'junction')
  }
  return root
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})
afterAll(() => disposePrettierWorker())

describe("formatting with the project's own Prettier", () => {
  it('uses the config nearest the file, overrides included', async () => {
    const root = project(
      {
        '.prettierrc.yaml': [
          'semi: false',
          'singleQuote: true',
          'overrides:',
          '  - files: "legacy/**"',
          '    options:',
          '      semi: true'
        ].join('\n'),
        'src/a.ts': '',
        'legacy/b.ts': ''
      },
      true
    )
    const src = 'const a = "x";\n'
    expect(await formatWithProjectPrettier(src, path.join(root, 'src/a.ts'))).toEqual({
      ok: true,
      code: "const a = 'x'\n"
    })
    expect(await formatWithProjectPrettier(src, path.join(root, 'legacy/b.ts'))).toEqual({
      ok: true,
      code: "const a = 'x';\n"
    })
  })

  it('formats a .vue file with the vue parser', async () => {
    const root = project({ '.prettierrc': '{ "semi": false }', 'C.vue': '' }, true)
    const src = '<script setup lang="ts">\nconst a   =  1;\n</script>\n'
    const result = await formatWithProjectPrettier(src, path.join(root, 'C.vue'))
    expect(result).toEqual({ ok: true, code: '<script setup lang="ts">\nconst a = 1\n</script>\n' })
  })

  it('leaves a file its .prettierignore names as it is', async () => {
    const root = project({ '.prettierignore': 'gen/\n', 'gen/x.ts': '' }, true)
    const src = 'const a   =  "x"'
    expect(await formatWithProjectPrettier(src, path.join(root, 'gen/x.ts'))).toEqual({
      ok: true,
      code: src
    })
  })

  it('reports a parse error instead of mangling the file', async () => {
    const root = project({ 'a.ts': '' }, true)
    const result = await formatWithProjectPrettier('const = ;', path.join(root, 'a.ts'))
    expect(result).toMatchObject({ ok: false })
  })

  it('takes the project root from where the install sits, not where its symlink leads', () => {
    const root = project({ 'src/a.ts': '' }, true)
    expect(projectPrettier(path.join(root, 'src/a.ts'))?.root).toBe(root)
  })
})

describe('the fallback, with no Prettier installed', () => {
  it('hands back the nearest plain config, without overrides', async () => {
    const root = project(
      {
        'package.json': JSON.stringify({ prettier: { semi: false, overrides: [] } }),
        'src/a.ts': ''
      },
      false
    )
    expect(await formatWithProjectPrettier('x', path.join(root, 'src/a.ts'))).toEqual({
      fallback: true,
      config: { semi: false }
    })
  })

  it('reads .prettierrc as YAML or JSON, nearest first', () => {
    const root = project(
      { '.prettierrc': 'tabWidth: 4', 'pkg/.prettierrc': '{ "useTabs": true }', 'pkg/a.ts': '' },
      false
    )
    expect(nearestPrettierConfig(path.join(root, 'pkg/a.ts'))).toEqual({ useTabs: true })
    expect(nearestPrettierConfig(path.join(root, 'a.ts'))).toEqual({ tabWidth: 4 })
  })

  it("gives up on a config only Prettier can load, so Prettier's defaults apply", () => {
    const root = project({ 'prettier.config.js': 'export default {}', 'a.ts': '' }, false)
    expect(nearestPrettierConfig(path.join(root, 'a.ts'))).toBeNull()
  })
})
