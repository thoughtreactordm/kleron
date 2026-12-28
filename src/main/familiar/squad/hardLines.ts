// Hard lines for squad worktrees: never write under `~/.kleron/familiars/`, userData, the app or
// the worktree's git dir; never push outside the Familiar's branches, force, delete, or skip or
// rewire the pre-push hook. A timed-out gate lets calls through, so that hook is what holds main.

import path from 'path'
import type { AgentBrand } from '../../../shared/adapters/types'
import type { ToolGate, ToolGateCall, ToolGateVerdict } from '../../../shared/permissions'
import type { FamiliarId } from '../../../shared/familiar/squad'
import { isRealPathWithinRoot, isWithinProjectRoot } from '../../util/pathConfinement'
import { createToolGate, ledgerFor } from '../../services/toolGate'
import { parseShell } from '../policy/shell'
import { classifyGit } from '../policy/git'
import {
  ASSIGNMENT,
  FILE_WRITERS,
  PATH_FIELDS,
  READ_PROGRAMS,
  SHELL_TOOLS,
  SHELLS,
  WRITE_TOOLS,
  clip,
  kleronTool,
  patchFiles,
  programName,
  shellCommand,
  stripPrefixes
} from '../policy/toolCall'
import {
  expandHome,
  opaqueHandBack,
  pushDeleteHandBack,
  segmentHandBack,
  toolHandBack,
  type ShellWalk
} from './handBacks'

export interface HardLines {
  familiar: FamiliarId
  /** The worktree's top folder: where a relative path lands when the call names no cwd. */
  worktree: string
  /** Folders and files no write may land in. Absolute. */
  protectedPaths: readonly string[]
  /** Home folder, for `~` and `$HOME`. Defaults to the OS one. */
  home?: string
  /** The branch checked out in the worktree now, so a merge into another one is caught. */
  branch?: () => string | undefined
  /** Whether the job may make a paid call now: false once the allowance is spent. */
  canSpend?: () => boolean
  /** Scratch space outside the worktree a job may delete in. Defaults to the OS temp dir. */
  tmpDir?: string
}

const ALLOW: ToolGateVerdict = { allow: true, reason: '' }

const HAND_BACK =
  "Don't look for another way to do it. Carry on with the rest of the job, and say in your " +
  'result what you needed: the owner does it.'

function refuse(why: string): ToolGateVerdict {
  return { allow: false, reason: `Refused by a Kleron squad hard line: ${why} ${HAND_BACK}` }
}

/** Git settings that turn the squad worktree's pre-push hook off. */
const HOOK_SETTINGS = /hookspath|worktreeconfig/i

/** Kleron tools that change what Kleron itself runs on. */
const SELF_TOOLS = new Set(['kleron_change_settings'])

export function hardLineVerdict(call: ToolGateCall, lines: HardLines): ToolGateVerdict {
  const kleron = kleronTool(call)
  if (kleron && SELF_TOOLS.has(kleron)) {
    return refuse(`${kleron} changes Kleron's own settings, and a Familiar never modifies itself.`)
  }
  const back = toolHandBack(call, kleron, lines)
  if (back) return back
  if (kleron) return ALLOW
  const name = call.tool.toLowerCase()
  const cwd = call.cwd ?? lines.worktree
  if (SHELL_TOOLS.has(name)) {
    const command = shellCommand(call.input)
    if (command === undefined) return refuse('the shell command could not be read.')
    return shellVerdict(command, cwd, lines)
  }
  if (name === 'apply_patch') {
    for (const file of patchFiles(call.input)) {
      const hit = protectedHit(file, cwd, lines)
      if (hit) return selfWrite(file, hit)
    }
    return ALLOW
  }
  if (WRITE_TOOLS.has(name)) {
    for (const key of PATH_FIELDS) {
      const file = field(call.input, key)
      if (typeof file !== 'string' || !file) continue
      const hit = protectedHit(file, cwd, lines)
      if (hit) return selfWrite(file, hit)
    }
  }
  return ALLOW
}

/** A {@link ToolGate} holding the hard lines, with the brand's ledger. */
export function hardLinesGate(lines: HardLines, brand: AgentBrand): ToolGate {
  return createToolGate((call) => hardLineVerdict(call, lines), ledgerFor(brand), brand)
}

function selfWrite(target: string, root: string): ToolGateVerdict {
  return refuse(
    `${target} is under ${root}, which holds Kleron and its Familiars, and a Familiar never modifies itself.`
  )
}

/** How deep `sh -c '…'` is read before the command counts as unreadable. */
const MAX_NESTING = 8

function shellVerdict(
  command: string,
  cwd: string,
  lines: HardLines,
  walk: ShellWalk = { branch: lines.branch?.() },
  depth = 0
): ToolGateVerdict {
  const parsed = parseShell(command)
  if (parsed.opaque || depth > MAX_NESTING) {
    // Unreadable: refuse only what it could be hiding.
    const text = expandHome(command, lines)
    const root = lines.protectedPaths.find((p) => text.includes(p))
    if (root) return selfWrite(clip(command), root)
    if (/\bgit\b[\s\S]*\bpush\b/.test(command)) {
      const why = parsed.opaque ?? 'nested too deep'
      return refuse(`this push could not be read (${why}). Push with a plain command.`)
    }
    return opaqueHandBack(command) ?? ALLOW
  }
  let dir = cwd
  let previous = cwd
  for (const seg of parsed.segments) {
    // Git's environment can point the hook path elsewhere, in a prefix or an export.
    if (seg.words.some((w) => ASSIGNMENT.test(w) && /^GIT_(CONFIG|DIR|WORK_TREE)/.test(w))) {
      return refuse(
        `\`${clip(seg.raw)}\` sets git's environment, which can skip the pre-push hook.`
      )
    }
    for (const target of seg.redirects) {
      const hit = protectedHit(target, dir, lines)
      if (hit) return selfWrite(target, hit)
    }
    const words = stripPrefixes(seg.words)
    if (!words.length) continue
    const program = programName(words[0])
    const args = words.slice(1)
    if (program === 'cd' || program === 'pushd') {
      const target = args.find((a) => !a.startsWith('-'))
      const from = dir
      if (target) dir = moveTo(dir, target, lines)
      else if (args.includes('-')) dir = previous
      else if (program === 'cd') dir = expandHome('~', lines)
      previous = from
      continue
    }
    if (program === 'popd') {
      ;[dir, previous] = [previous, dir]
      continue
    }
    // `bash -c '…'` runs a command line of its own: read it the same way.
    if (SHELLS.has(program)) {
      const at = args.findIndex((a) => /^-\w*c$/.test(a))
      if (at !== -1 && args[at + 1] !== undefined) {
        const inner = shellVerdict(args[at + 1], dir, lines, walk, depth + 1)
        if (!inner.allow) return inner
      }
    }
    if (program === 'git') {
      // Deleting a remote branch waits for you: a hand-back, ahead of the push line.
      const verdict = pushDeleteHandBack(args) ?? gitVerdict(args, seg.raw, dir, lines)
      if (verdict) return verdict
    }
    if (isReader(program, args)) continue
    if (FILE_WRITERS.has(program) || program === 'sed' || program === 'find') {
      for (const arg of args.filter((a) => !a.startsWith('-'))) {
        const hit = protectedHit(arg, dir, lines)
        if (hit) return selfWrite(arg, hit)
      }
    }
    // Any other program that names a protected path may write it (`node -e …`,
    // `python script.py ~/.kleron/familiars/pip.md`), and so might any program
    // started inside one.
    const inside = protectedHit('.', dir, lines)
    if (inside) return selfWrite(dir, inside)
    for (const word of args) {
      const text = expandHome(word, lines)
      const root = lines.protectedPaths.find((p) => text.includes(p))
      if (root) return selfWrite(clip(word), root)
    }
    // Past the hard lines: what waits for you.
    const back = segmentHandBack(program, args, seg.raw, dir, walk, lines)
    if (back) return back
  }
  return ALLOW
}

/** Stands for a folder named by a variable or a substitution, which this can't resolve. */
const UNREADABLE_DIR = '$'

const isUnreadable = (dir: string): boolean => path.basename(dir) === UNREADABLE_DIR

/** Where `cd target` leads from `dir`. An unreadable folder stays one until an absolute path. */
function moveTo(dir: string, target: string, lines: HardLines): string {
  const to = expandHome(target, lines)
  if (to.includes('$')) return path.join(dir, UNREADABLE_DIR)
  if (isUnreadable(dir) && !path.isAbsolute(to)) return dir
  return path.resolve(dir, to)
}

/** A git call that crosses the push line, as a refusal; null when it doesn't. */
function gitVerdict(
  args: readonly string[],
  raw: string,
  dir: string,
  lines: HardLines
): ToolGateVerdict | null {
  const { familiar } = lines
  const verdict = classifyGit(args, {})
  if (verdict.class !== 'push') {
    return args.some((a) => HOOK_SETTINGS.test(a))
      ? refuse(`\`${clip(raw)}\` changes the git settings that run the squad's pre-push hook.`)
      : null
  }
  if (args.includes('--no-verify')) {
    return refuse('`git push --no-verify` skips the pre-push hook that guards main.')
  }
  const at = moveTo(dir, verdict.chdir ?? '.', lines)
  // The hook is set for the job's worktree only.
  if (verdict.relocated || isUnreadable(at) || !isRealPathWithinRoot(lines.worktree, at)) {
    return refuse(
      `\`${clip(raw)}\` pushes from outside the job's worktree, where the pre-push hook doesn't run.`
    )
  }
  const push = verdict.git
  if (push?.forbidden)
    return refuse(`a Familiar never force-pushes or deletes (${push.forbidden}).`)
  const target = push?.target
  // No refspec, or `HEAD`: the current branch, which the pre-push hook checks.
  if (target && !target.startsWith(`${familiar}/`)) {
    return refuse(`a Familiar only pushes its own ${familiar}/* branches, never ${target}.`)
  }
  return null
}

/** Programs that only read, whatever path they name. `sed -i` and `find -exec` write. */
export function isReader(program: string, args: readonly string[]): boolean {
  if (program === 'sed') return !args.some((a) => /^(-[a-zA-Z]*i|--in-place)/.test(a))
  if (program === 'find') {
    return !args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint0?|fprintf|fls)$/.test(a))
  }
  return READ_PROGRAMS.has(program)
}

/** The protected path `target` lands in, from `cwd`; null when none. Follows links. */
function protectedHit(target: string, cwd: string, lines: HardLines): string | null {
  const abs = path.resolve(cwd, expandHome(target, lines))
  return (
    lines.protectedPaths.find(
      (root) => isWithinProjectRoot(root, abs) || isRealPathWithinRoot(root, abs)
    ) ?? null
  )
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? (obj as Record<string, unknown>)[key] : undefined
}
