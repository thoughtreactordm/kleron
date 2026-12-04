import { describe, expect, it } from 'vitest'
import {
  CHECK_DEFAULTS,
  parseChecksFile,
  REPORT_DIR_TOKEN,
  suggestChecksFile,
  type ChecksFile
} from '../checks'

describe('parseChecksFile', () => {
  it('fills the schema defaults', () => {
    const result = parseChecksFile(
      JSON.stringify({ version: 1, checks: [{ name: 'lint', command: 'npm run lint' }] })
    )
    expect(result).toEqual({
      ok: true,
      checks: [{ name: 'lint', command: 'npm run lint', ...CHECK_DEFAULTS }]
    })
  })

  it('keeps explicit fields', () => {
    const result = parseChecksFile(
      JSON.stringify({
        version: 1,
        checks: [
          {
            name: 'typecheck',
            command: 'npm run typecheck',
            cwd: 'packages/app',
            timeoutSec: 300,
            parser: 'lines',
            match: '^(?<file>\\S+) line (?<line>\\d+): (?<message>.*)$',
            on: ['verify', 'gate', 'watch'],
            blocking: 'hard'
          }
        ]
      })
    )
    expect(result.ok && result.checks[0]).toEqual({
      name: 'typecheck',
      command: 'npm run typecheck',
      cwd: 'packages/app',
      timeoutSec: 300,
      parser: 'lines',
      match: '^(?<file>\\S+) line (?<line>\\d+): (?<message>.*)$',
      on: ['verify', 'gate', 'watch'],
      blocking: 'hard'
    })
  })

  it('reads the parser names earlier builds wrote as `lines`', () => {
    const result = parseChecksFile(
      JSON.stringify({
        version: 1,
        checks: [
          { name: 'a', command: 'x', parser: 'tsc' },
          { name: 'b', command: 'y', parser: 'eslint' }
        ]
      })
    )
    expect(result.ok && result.checks.map((c) => c.parser)).toEqual(['lines', 'lines'])
  })

  it('keeps a report path for report parsers', () => {
    const result = parseChecksFile(
      JSON.stringify({
        version: 1,
        checks: [
          { name: 'test', command: 'pytest --junitxml=r.xml', parser: 'junit', report: 'r.xml' }
        ]
      })
    )
    expect(result.ok && result.checks[0]).toMatchObject({ parser: 'junit', report: 'r.xml' })
  })

  it.each([
    ['{', /not valid JSON/],
    ['[]', /top level/],
    ['{"version":2,"checks":[]}', /"version" must be 1/],
    ['{"version":1}', /"checks" must be an array/],
    ['{"version":1,"checks":[{"command":"x"}]}', /checks\[0\] needs a "name"/],
    ['{"version":1,"checks":[{"name":"a"}]}', /check "a" needs a "command"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","parser":"mocha"}]}', /"parser"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","on":["nightly"]}]}', /"on"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","blocking":"soft"}]}', /"blocking"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","timeoutSec":0}]}', /"timeoutSec"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","report":"r.xml"}]}', /"report" needs/],
    [
      '{"version":1,"checks":[{"name":"a","command":"x","match":"(?<message>.*)"}]}',
      /needs parser "lines"/
    ],
    [
      '{"version":1,"checks":[{"name":"a","command":"x","parser":"lines","match":"("}]}',
      /not a valid regex/
    ],
    [
      '{"version":1,"checks":[{"name":"a","command":"x","parser":"lines","match":"(.*)"}]}',
      /message/
    ],
    [
      '{"version":1,"checks":[{"name":"a","command":"x"},{"name":"a","command":"y"}]}',
      /two checks are named "a"/
    ]
  ])('rejects %s', (text, error) => {
    const result = parseChecksFile(text)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(error)
  })
})

describe('suggestChecksFile', () => {
  const js = (scripts: Record<string, string>, files: string[] = []): ChecksFile | null =>
    suggestChecksFile({ scripts, files })
  const rows = (file: ChecksFile | null): string[][] | undefined =>
    file?.checks.map((c) => [c.name, c.command, c.parser ?? 'exit'])

  it('returns null when the project shows nothing to check', () => {
    expect(suggestChecksFile({ files: [] })).toBeNull()
    expect(js({ dev: 'vite' })).toBeNull()
    expect(js({ test: 'echo "Error: no test specified" && exit 1' })).toBeNull()
    expect(
      suggestChecksFile({
        files: ['README.md', 'pyproject.toml'],
        pythonConfig: '[project]\nname = "x"'
      })
    ).toBeNull()
  })

  it('builds typecheck, lint and test from package.json, with watch on fast checks', () => {
    expect(js({ typecheck: 'vue-tsc --noEmit', lint: 'eslint .', test: 'vitest' })).toEqual({
      version: 1,
      checks: [
        {
          name: 'typecheck',
          command: 'npm run typecheck',
          parser: 'lines',
          on: ['verify', 'gate', 'watch']
        },
        { name: 'lint', command: 'npm run lint', parser: 'lines', on: ['verify', 'gate', 'watch'] },
        {
          name: 'test',
          command: 'npm test -- --reporter=json',
          parser: 'vitest',
          on: ['verify', 'gate']
        }
      ]
    })
  })

  it('falls back to the tsc script, and reads any linter as lines', () => {
    expect(rows(js({ tsc: 'tsc -p .', lint: 'biome check', test: 'jest' }))).toEqual([
      ['typecheck', 'npm run tsc', 'lines'],
      ['lint', 'npm run lint', 'lines'],
      ['test', 'npm test -- --json', 'jest']
    ])
  })

  it.each([
    ['pnpm-lock.yaml', 'pnpm run lint', 'pnpm run test --reporter=json'],
    ['yarn.lock', 'yarn run lint', 'yarn run test --reporter=json'],
    ['bun.lock', 'bun run lint', 'bun run test --reporter=json']
  ])('runs scripts with the package manager of %s', (lockfile, lint, test) => {
    const file = js({ lint: 'eslint .', test: 'vitest run' }, ['package.json', lockfile])
    expect(file?.checks.map((c) => c.command)).toEqual([lint, test])
  })

  it('finds Python tools in pyproject and runs them through uv', () => {
    const file = suggestChecksFile({
      files: ['pyproject.toml', 'uv.lock'],
      pythonConfig:
        '[tool.ruff]\nline-length = 100\n[dependency-groups]\ndev = ["mypy>=1", "pytest>=8"]'
    })
    expect(rows(file)).toEqual([
      ['ruff', 'uv run ruff check --output-format concise', 'lines'],
      ['mypy', 'uv run mypy .', 'lines'],
      ['pytest', 'uv run pytest --junitxml="{reportDir}/pytest.xml"', 'junit']
    ])
    expect(file?.checks[2].report).toBe(`${REPORT_DIR_TOKEN}/pytest.xml`)
  })

  it('runs Python tools with the Python on PATH when nothing is locked', () => {
    const file = suggestChecksFile({
      files: ['requirements-dev.txt', 'conftest.py'],
      pythonConfig: 'pytest==8.3\n',
      python: 'python3'
    })
    expect(rows(file)).toEqual([
      ['pytest', 'python3 -m pytest --junitxml="{reportDir}/pytest.xml"', 'junit']
    ])
  })

  it('checks a Cargo project, with clippy when it lints with clippy', () => {
    expect(
      rows(suggestChecksFile({ files: ['Cargo.toml'], cargoToml: '[package]\nname = "x"' }))
    ).toEqual([
      ['cargo check', 'cargo check --all-targets', 'lines'],
      ['cargo test', 'cargo test', 'lines']
    ])
    const clippy = suggestChecksFile({
      files: ['Cargo.toml'],
      cargoToml: '[lints.clippy]\npedantic = "warn"'
    })
    expect(clippy?.checks[0].name).toBe('clippy')
  })

  it('checks a Go module, with golangci-lint when it is configured', () => {
    expect(rows(suggestChecksFile({ files: ['go.mod', '.golangci.yml'] }))).toEqual([
      ['go vet', 'go vet ./...', 'lines'],
      ['golangci-lint', 'golangci-lint run', 'lines'],
      ['go test', 'go test ./...', 'lines']
    ])
  })

  it('suggests every ecosystem a repo holds, under distinct names', () => {
    const file = suggestChecksFile({
      scripts: { lint: 'eslint .' },
      files: ['package.json', 'go.mod', 'pyproject.toml'],
      pythonConfig: '[tool.pytest.ini_options]',
      python: 'python3'
    })
    expect(file?.checks.map((c) => c.name)).toEqual(['lint', 'pytest', 'go vet', 'go test'])
    expect(parseChecksFile(JSON.stringify(file)).ok).toBe(true)
  })
})
