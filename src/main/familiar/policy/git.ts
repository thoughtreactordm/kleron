// familiar/policy/git.ts — classify `git` and `gh` invocations (spec-familiar
// §6, D13). Remote-changing commands carry a `GitAction` so a one-shot grant
// can match them on action, branch or PR number, and remote — not on the exact
// command string, so a harmless extra flag still passes and a force flag never
// does.

import type { ActionClass, GitAction } from './types'

/** What a git/gh command is, before its location is known. */
export type GitVerdict =
  | { class: ActionClass; git?: GitAction }
  /** A local write: `worktree-write` inside the Familiar worktree, `merge` anywhere else. */
  | { class: 'local-write' }

export interface GitContext {
  /** Branch checked out in the worktree, for `HEAD` refspecs and `gh pr create` without `--head`. */
  worktreeBranch?: string
}

const GIT_READ = new Set([
  'status',
  'log',
  'diff',
  'show',
  'blame',
  'annotate',
  'rev-parse',
  'rev-list',
  'ls-files',
  'ls-tree',
  'ls-remote',
  'cat-file',
  'describe',
  'shortlog',
  'grep',
  'fetch',
  'merge-base',
  'name-rev',
  'for-each-ref',
  'check-ignore',
  'check-attr',
  'var',
  'help',
  'version',
  'whatchanged',
  'range-diff',
  'show-ref',
  'show-branch',
  'count-objects',
  'verify-commit',
  'verify-tag',
  'cherry'
])

/** Commands that only touch the checkout they run in. */
const GIT_LOCAL_WRITE = new Set([
  'add',
  'commit',
  'checkout',
  'switch',
  'restore',
  'reset',
  'rm',
  'mv',
  'merge',
  'rebase',
  'cherry-pick',
  'revert',
  'pull',
  'am',
  'apply',
  'clean',
  'init',
  'clone',
  'format-patch'
])

/**
 * Global options that take a separate value. `-C` and `-c` are handled
 * themselves; these are only skipped.
 */
const GIT_GLOBAL_VALUE = new Set(['--namespace', '--exec-path', '--super-prefix', '--config-env'])

/** `git push` flags no grant can cover (D13). */
const PUSH_FORBIDDEN = new Set([
  '-f',
  '--force',
  '--force-with-lease',
  '--force-if-includes',
  '-d',
  '--delete',
  '--mirror',
  '--all',
  '--branches',
  '--tags',
  '--follow-tags',
  '--prune',
  '--repo',
  '--receive-pack',
  '--exec'
])

/** `git push` flags that take a separate value. */
const PUSH_VALUE = new Set(['-o', '--push-option'])

/** Short push flags that are forbidden inside a cluster (`-uf`). */
const PUSH_FORBIDDEN_SHORT = new Set(['f', 'd'])

/**
 * `git <args>` split at its subcommand, past the global options. `chdir` is
 * where `-C` moved it, `relocated` that `--git-dir`/`--work-tree` pointed it
 * elsewhere, and `configOverride` that a `-c` set a config value.
 */
export function gitSubcommand(args: readonly string[]): {
  sub: string | undefined
  rest: string[]
  chdir?: string
  relocated: boolean
  configOverride: boolean
} {
  let i = 0
  let chdir: string | undefined
  let relocated = false
  let configOverride = false
  for (; i < args.length; i++) {
    const a = args[i]
    if (a === '-C') chdir = args[++i]
    else if (a === '-c') {
      configOverride = true
      i++
    } else if (a.startsWith('--git-dir') || a.startsWith('--work-tree')) {
      // The command no longer acts on the directory it runs in.
      relocated = true
      if (!a.includes('=')) i++
    } else if (GIT_GLOBAL_VALUE.has(a)) i++
    else if (!a.startsWith('-')) break
  }
  return { sub: args[i], rest: args.slice(i + 1), chdir, relocated, configOverride }
}

/**
 * Classify `git <args>`. `args` excludes `git` itself. Returns the verdict and
 * the directory `-C` moved it to, relative to the caller's cwd.
 */
export function classifyGit(
  args: readonly string[],
  ctx: GitContext
): GitVerdict & { chdir?: string; relocated?: boolean } {
  const { sub, rest, chdir, relocated, configOverride } = gitSubcommand(args)
  const where = { chdir, relocated }
  if (!sub) return { class: 'read', ...where }

  if (sub === 'push') {
    const git = parsePush(rest, ctx)
    if (configOverride && !git.forbidden) {
      git.forbidden = '-c (a config override can point the remote somewhere else)'
    }
    return { class: 'push', git, ...where }
  }
  if (GIT_READ.has(sub)) return { class: 'read', ...where }
  if (GIT_LOCAL_WRITE.has(sub)) return { class: 'local-write', ...where }
  return { class: classifySharedGit(sub, rest), ...where }
}

/**
 * Subcommands that read by default but change state shared by every worktree
 * of the repo (branches, tags, remotes, config, stash) with the right
 * arguments. A worktree's refs and config are the main checkout's too, so
 * those writes are `shell-other` rather than `worktree-write`.
 */
function classifySharedGit(sub: string, rest: readonly string[]): ActionClass | 'local-write' {
  const flags = rest.filter((a) => a.startsWith('-'))
  const positional = rest.filter((a) => !a.startsWith('-'))
  switch (sub) {
    case 'branch': {
      const listing = ['-a', '-r', '-v', '-vv', '-l', '--list', '--show-current', '--all']
      const mutating = flags.some((f) => !listing.includes(f) && !f.startsWith('--contains'))
      if (mutating) return 'shell-other'
      // `git branch name` creates a branch; with `-l` a positional is a pattern.
      return positional.length && !flags.some((f) => f === '-l' || f === '--list')
        ? 'shell-other'
        : 'read'
    }
    case 'tag':
      return positional.length && !flags.some((f) => f === '-l' || f === '--list')
        ? 'shell-other'
        : flags.some((f) => ['-d', '--delete', '-f', '--force'].includes(f))
          ? 'shell-other'
          : 'read'
    case 'remote':
      return !positional.length || ['show', 'get-url'].includes(positional[0])
        ? 'read'
        : 'shell-other'
    case 'config':
      return flags.some((f) =>
        ['--get', '--get-all', '--get-regexp', '--list', '-l'].includes(f)
      ) ||
        positional[0] === 'get' ||
        positional[0] === 'list' ||
        (positional.length === 1 && !flags.length)
        ? 'read'
        : 'shell-other'
    case 'stash':
      if (!positional.length || ['push', 'save', 'apply', 'create'].includes(positional[0])) {
        return 'local-write'
      }
      return ['list', 'show'].includes(positional[0]) ? 'read' : 'shell-other'
    case 'worktree':
      return positional[0] === 'list' ? 'read' : 'shell-other'
    case 'reflog':
      return !positional.length || positional[0] === 'show' ? 'read' : 'shell-other'
    case 'notes':
      return !positional.length || ['list', 'show'].includes(positional[0]) ? 'read' : 'shell-other'
    default:
      return 'shell-other'
  }
}

function parsePush(args: readonly string[], ctx: GitContext): GitAction {
  const positional: string[] = []
  let forbidden: string | undefined
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (!a.startsWith('-') || a === '-') {
      positional.push(a)
      continue
    }
    const name = a.split('=')[0]
    if (PUSH_FORBIDDEN.has(name)) forbidden ??= a
    else if (
      /^-[A-Za-z]{2,}$/.test(a) &&
      [...a.slice(1)].some((f) => PUSH_FORBIDDEN_SHORT.has(f))
    ) {
      forbidden ??= a
    } else if (PUSH_VALUE.has(a)) i++
  }
  const [remote, ...refspecs] = positional
  if (refspecs.length > 1) forbidden ??= `${refspecs.join(' ')} (push one branch per command)`
  let target: string | undefined
  const refspec = refspecs[0]
  if (refspec !== undefined) {
    if (refspec.startsWith('+')) forbidden ??= `${refspec} (a + refspec forces the push)`
    const colon = refspec.indexOf(':')
    const src = colon < 0 ? refspec : refspec.slice(0, colon)
    const dst = colon < 0 ? src : refspec.slice(colon + 1)
    if (colon >= 0 && !src) forbidden ??= `${refspec} (an empty source deletes the remote ref)`
    target = branchName(dst.replace(/^\+/, ''), ctx)
  }
  return { action: 'push', target, remote, forbidden }
}

/** `refs/heads/x` → `x`; `HEAD` → the worktree branch. */
function branchName(ref: string, ctx: GitContext): string | undefined {
  if (ref === 'HEAD' || ref === '@') return ctx.worktreeBranch
  return ref.replace(/^refs\/heads\//, '')
}

// ---------------------------------------------------------------------------
// gh

/** gh flags that take a separate value (across the subcommands classified here). */
const GH_VALUE = new Set([
  '-R',
  '--repo',
  '-b',
  '--body',
  '-F',
  '--body-file',
  '-t',
  '--title',
  '--subject',
  '-B',
  '--base',
  '-H',
  '--head',
  '-a',
  '--assignee',
  '-l',
  '--label',
  '-m',
  '--milestone',
  '-p',
  '--project',
  '-r',
  '--reviewer',
  '-T',
  '--template',
  '-A',
  '--author-email',
  '--match-head-commit',
  '-L',
  '--limit',
  '-s',
  '--state',
  '-q',
  '--jq',
  '--json'
])

const GH_READ: Readonly<Record<string, readonly string[]>> = {
  pr: ['view', 'list', 'diff', 'checks', 'status'],
  issue: ['view', 'list', 'status'],
  run: ['list', 'view', 'watch', 'download'],
  repo: ['view', 'list'],
  release: ['list', 'view'],
  workflow: ['list', 'view'],
  label: ['list'],
  cache: ['list'],
  gist: ['list', 'view'],
  auth: ['status'],
  search: ['code', 'commits', 'issues', 'prs', 'repos']
}

/** Flags that make `gh api` write (it switches to POST once a field is given). */
const GH_API_WRITE = /^(-X|--method|-f|-F|--field|--raw-field|--input)(=|$)/

function ghArgs(args: readonly string[]): {
  positional: string[]
  flags: Map<string, string | true>
} {
  const positional: string[] = []
  const flags = new Map<string, string | true>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (!a.startsWith('-') || a === '-') {
      positional.push(a)
      continue
    }
    const eq = a.indexOf('=')
    if (eq > 0) flags.set(a.slice(0, eq), a.slice(eq + 1))
    else if (GH_VALUE.has(a)) flags.set(a, args[++i] ?? '')
    else flags.set(a, true)
  }
  return { positional, flags }
}

function flagValue(flags: Map<string, string | true>, ...names: string[]): string | undefined {
  for (const name of names) {
    const v = flags.get(name)
    if (typeof v === 'string') return v
  }
  return undefined
}

/** `42`, `#42` or a PR URL → `42`; a branch name stays as it is. */
function prNumber(ref: string | undefined): string | undefined {
  if (ref === undefined) return undefined
  const url = /\/(?:pull|issues)\/(\d+)/.exec(ref)
  if (url) return url[1]
  return ref.replace(/^#/, '')
}

/** Classify `gh <args>`. `args` excludes `gh` itself. */
export function classifyGh(args: readonly string[], ctx: GitContext): GitVerdict {
  const [group, cmd, ...rest] = args
  if (group === 'api') {
    return args.slice(1).some((a) => GH_API_WRITE.test(a))
      ? { class: 'shell-other' }
      : { class: 'read' }
  }
  if (group && cmd && GH_READ[group]?.includes(cmd)) return { class: 'read' }
  if (group === 'status' || group === 'version' || group === 'help') return { class: 'read' }

  const { positional, flags } = ghArgs(rest)
  const remote = flagValue(flags, '-R', '--repo')
  if (group === 'pr' && cmd === 'create') {
    const target = flagValue(flags, '-H', '--head') ?? ctx.worktreeBranch
    return { class: 'open-pr', git: { action: 'open-pr', target, remote } }
  }
  if (group === 'pr' && cmd === 'merge') {
    const forbidden = flags.has('--admin') ? '--admin' : undefined
    return {
      class: 'merge',
      git: { action: 'merge', target: prNumber(positional[0]), remote, forbidden }
    }
  }
  if ((group === 'pr' || group === 'issue') && (cmd === 'comment' || cmd === 'review')) {
    return { class: 'comment', git: { action: 'comment', target: prNumber(positional[0]), remote } }
  }
  return { class: 'shell-other' }
}
