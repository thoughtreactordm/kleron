// familiar/upkeep/templates/dependencies.ts — the dependency/CVE upkeep template
// (WS31-21, `collect`, no agent). It detects each ecosystem from the project's
// lockfiles and manifests, runs that ecosystem's read-only audit and outdated
// commands with JSON output, and parses vulnerabilities (`pkg@advisory`) and
// packages a major version or more behind (`pkg@major`). A tool that isn't
// installed is a brief note, not a finding. It never runs install, update or
// fix commands. Grouped: a project's audit can list a hundred advisories, so
// they share one triage card.

import { isWindows } from '@shared/platform'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { UpkeepFinding } from '../../../../shared/familiar/types'
import { runCommand, type CommandRunner } from '../exec'
import type { UpkeepContext, UpkeepTemplate } from '../types'
import {
  parseCargoAudit,
  parseGovulncheck,
  parseNpmAudit,
  parseNpmOutdated,
  parsePipAudit,
  parsePipOutdated,
  parsePnpmAudit,
  parseYarnAudit,
  type Ecosystem
} from './dependencyParse'

export const DEPENDENCIES_ID = 'dependencies'

/** Every ecosystem the scan supports. */
export const SUPPORTED_ECOSYSTEMS: readonly Ecosystem[] = [
  'npm',
  'pnpm',
  'yarn',
  'pip',
  'uv',
  'poetry',
  'cargo',
  'go'
]

/**
 * The ecosystems a project uses, from the file names at its root. One per
 * language: a lockfile beats a bare manifest.
 */
export function detectEcosystems(files: ReadonlySet<string>): Ecosystem[] {
  const out: Ecosystem[] = []
  if (files.has('pnpm-lock.yaml')) out.push('pnpm')
  else if (files.has('yarn.lock')) out.push('yarn')
  else if (files.has('package-lock.json') || files.has('package.json')) out.push('npm')
  if (files.has('uv.lock')) out.push('uv')
  else if (files.has('poetry.lock')) out.push('poetry')
  else if (files.has('requirements.txt')) out.push('pip')
  if (files.has('Cargo.lock') || files.has('Cargo.toml')) out.push('cargo')
  if (files.has('go.mod')) out.push('go')
  return out
}

/** One read-only command and how to read its output. */
interface Step {
  /** The name a "not installed" note uses (`cargo-audit`). */
  tool: string
  command: string
  args: string[]
  parse(stdout: string): UpkeepFinding[]
  /** Written to a temp file passed as `{requirements}` in `args`. */
  requirements?: Step
}

const looksLikeJson = (text: string): boolean => /^\s*[[{]/.test(text)

/** The project's virtualenv Python, when it has one at `.venv`. */
function venvPython(root: string): string | null {
  const candidates = isWindows()
    ? [path.join(root, '.venv', 'Scripts', 'python.exe')]
    : [path.join(root, '.venv', 'bin', 'python')]
  return candidates.find((p) => fs.existsSync(p)) ?? null
}

/** pip-audit over a pinned requirements list, resolving nothing and installing nothing. */
function pipAudit(eco: Ecosystem, requirements: string): Step {
  return {
    tool: 'pip-audit',
    command: 'pip-audit',
    args: ['-r', requirements, '--no-deps', '--disable-pip', '-f', 'json'],
    parse: (out) => parsePipAudit(out, eco)
  }
}

function venvOutdated(eco: Ecosystem, root: string): Step[] {
  const python = venvPython(root)
  if (!python) return []
  return [
    {
      tool: 'pip',
      command: python,
      args: ['-m', 'pip', 'list', '--outdated', '--format=json'],
      parse: (out) => parsePipOutdated(out, eco)
    }
  ]
}

/** The commands for one ecosystem, in order. */
export function stepsFor(eco: Ecosystem, root: string): Step[] {
  switch (eco) {
    case 'npm':
      return [
        { tool: 'npm', command: 'npm', args: ['audit', '--json'], parse: (o) => parseNpmAudit(o) },
        {
          tool: 'npm',
          command: 'npm',
          args: ['outdated', '--json'],
          parse: (o) => parseNpmOutdated(o)
        }
      ]
    case 'pnpm':
      return [
        { tool: 'pnpm', command: 'pnpm', args: ['audit', '--json'], parse: parsePnpmAudit },
        {
          tool: 'pnpm',
          command: 'pnpm',
          args: ['outdated', '--format', 'json'],
          parse: (o) => parseNpmOutdated(o, 'pnpm')
        }
      ]
    case 'yarn':
      // Yarn classic's NDJSON audit; Yarn 2+ answers with a usage error, which becomes a note.
      return [{ tool: 'yarn', command: 'yarn', args: ['audit', '--json'], parse: parseYarnAudit }]
    case 'pip':
      return [pipAudit('pip', 'requirements.txt'), ...venvOutdated('pip', root)]
    case 'uv':
      return [
        {
          ...pipAudit('uv', '{requirements}'),
          requirements: {
            tool: 'uv',
            command: 'uv',
            args: [
              'export',
              '--format',
              'requirements-txt',
              '--no-hashes',
              '--frozen',
              '--no-header'
            ],
            parse: () => []
          }
        },
        {
          tool: 'uv',
          command: 'uv',
          args: ['pip', 'list', '--outdated', '--format', 'json'],
          parse: (o) => parsePipOutdated(o, 'uv')
        }
      ]
    case 'poetry':
      return [
        {
          ...pipAudit('poetry', '{requirements}'),
          requirements: {
            tool: 'poetry',
            command: 'poetry',
            args: ['export', '-f', 'requirements.txt', '--without-hashes'],
            parse: () => []
          }
        },
        ...venvOutdated('poetry', root)
      ]
    case 'cargo':
      return [
        { tool: 'cargo-audit', command: 'cargo', args: ['audit', '--json'], parse: parseCargoAudit }
      ]
    case 'go':
      return [
        {
          tool: 'govulncheck',
          command: 'govulncheck',
          args: ['-json', './...'],
          parse: parseGovulncheck
        }
      ]
  }
}

function firstLine(text: string): string {
  return (text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 200)
}

/** Run one step, noting rather than throwing when it can't. */
async function runStep(
  step: Step,
  ctx: Pick<UpkeepContext, 'projectRoot' | 'note' | 'signal'>,
  run: CommandRunner
): Promise<UpkeepFinding[]> {
  const opts = { cwd: ctx.projectRoot, ...(ctx.signal && { signal: ctx.signal }) }
  let args = step.args
  let tmp: string | null = null
  try {
    if (step.requirements) {
      const exported = await run(step.requirements.command, step.requirements.args, opts)
      if (exported.missing) {
        ctx.note(`${step.requirements.tool} not installed, so its dependencies weren't audited.`)
        return []
      }
      if (exported.code !== 0) {
        ctx.note(
          `${step.requirements.tool} couldn't export requirements: ${firstLine(exported.stderr || exported.error || '')}`
        )
        return []
      }
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-upkeep-'))
      const file = path.join(tmp, 'requirements.txt')
      fs.writeFileSync(file, exported.stdout)
      args = args.map((a) => (a === '{requirements}' ? file : a))
    }
    const result = await run(step.command, args, opts)
    // `cargo audit` without the plugin: cargo is there, the subcommand isn't.
    if (result.missing || /no such (sub)?command/i.test(result.stderr)) {
      ctx.note(`${step.tool} not installed.`)
      return []
    }
    const findings = step.parse(result.stdout)
    if (!findings.length && result.code !== 0 && !looksLikeJson(result.stdout)) {
      const why = firstLine(result.stderr) || result.error || `exit ${result.code}`
      ctx.note(`\`${step.command} ${step.args[0]}\` failed: ${why}`)
    }
    return findings
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
  }
}

export function dependenciesTemplate(deps: { run?: CommandRunner } = {}): UpkeepTemplate {
  const run = deps.run ?? runCommand
  return {
    id: DEPENDENCIES_ID,
    title: 'Dependency scan',
    description:
      'Runs read-only audit and outdated checks for npm, pnpm, yarn, pip, uv, poetry, cargo ' +
      'and go, and reports known vulnerabilities and packages a major version behind. Never ' +
      'installs or updates anything.',
    defaultCadence: { weekdays: [1], times: ['09:00'] },
    options: [],
    grouped: true,
    async collect(ctx) {
      const files = new Set(fs.readdirSync(ctx.projectRoot))
      const ecosystems = detectEcosystems(files)
      if (!ecosystems.length) {
        ctx.note(`No ${SUPPORTED_ECOSYSTEMS.join(', ')} project files at the root.`)
        return []
      }
      const found: UpkeepFinding[] = []
      // One at a time: package managers share caches and lockfiles.
      for (const eco of ecosystems) {
        for (const step of stepsFor(eco, ctx.projectRoot)) {
          if (ctx.signal?.aborted) return found
          found.push(...(await runStep(step, ctx, run)))
        }
      }
      return found
    }
  }
}
