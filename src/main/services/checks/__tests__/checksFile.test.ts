import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  checksFilePath,
  projectSignals,
  readChecks,
  suggestChecks,
  writeSuggestedChecks
} from '../checksFile'
import { parseChecksFile } from '../../../../shared/checks'

describe('checksFile', () => {
  let root: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-checks-'))
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  const writePackage = (scripts: Record<string, string>): void =>
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts }))

  it('reads a missing file as missing', () => {
    expect(readChecks(root)).toEqual({ status: 'missing' })
  })

  it('reads edits on the next call', () => {
    fs.mkdirSync(path.dirname(checksFilePath(root)), { recursive: true })
    fs.writeFileSync(checksFilePath(root), '{"version":1,"checks":[]}')
    expect(readChecks(root)).toEqual({ status: 'ok', checks: [] })
    fs.writeFileSync(checksFilePath(root), '{"version":1,"checks":{}}')
    expect(readChecks(root)).toMatchObject({ status: 'invalid', error: expect.any(String) })
  })

  it('suggests nothing without package.json scripts', () => {
    expect(suggestChecks(root)).toBeNull()
    writePackage({ dev: 'vite' })
    expect(suggestChecks(root)).toBeNull()
    expect(() => writeSuggestedChecks(root)).toThrow(/no typecheck, lint or test setup/)
  })

  it('reads manifests beyond package.json', () => {
    fs.writeFileSync(path.join(root, 'pyproject.toml'), '[tool.ruff]\n[tool.pytest.ini_options]\n')
    fs.writeFileSync(path.join(root, 'uv.lock'), '')
    fs.writeFileSync(path.join(root, 'Cargo.toml'), '[package]\nname = "x"\n')
    expect(projectSignals(root)).toMatchObject({
      files: expect.arrayContaining(['pyproject.toml', 'uv.lock', 'Cargo.toml']),
      pythonConfig: expect.stringContaining('[tool.ruff]'),
      cargoToml: expect.stringContaining('[package]')
    })
    expect(suggestChecks(root)?.file.checks.map((c) => c.name)).toEqual([
      'ruff',
      'pytest',
      'cargo check',
      'cargo test'
    ])
  })

  it('writes the previewed suggestion, then stops suggesting', () => {
    writePackage({ lint: 'eslint .', typecheck: 'tsc --noEmit' })
    const suggestion = suggestChecks(root)
    expect(suggestion?.file.checks.map((c) => c.name)).toEqual(['typecheck', 'lint'])
    writeSuggestedChecks(root)
    const written = fs.readFileSync(checksFilePath(root), 'utf8')
    expect(written).toBe(suggestion?.text)
    expect(parseChecksFile(written).ok).toBe(true)
    expect(suggestChecks(root)).toBeNull()
    expect(() => writeSuggestedChecks(root)).toThrow(/already exists/)
  })
})
