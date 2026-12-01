// familiar/squad/handBacks.ts — the four things that wait for you
// (spec-familiar-squad §6.2, R14), caught on the same tool gate as the hard
// lines (`hardLines.ts`). Merging, posting as you, deleting and spending past
// the allowance are refused with a hand-back: the agent files it with
// `kleron_squad_ask` (a merge needs no ask: its PR is already in In Review),
// and the job carries on (R13). You do the thing with one click.
//
// Reads calls with `policy/git.ts`, `policy/shell.ts` (through `hardLines.ts`)
// and the connector table. Like the hard lines, it is best effort: a hook that
// times out lets a call through. Electron-free.

import os from 'os'
import path from 'path'
import type { AgentBrand } from '../../../shared/adapters/types'
import type { ToolGateCall, ToolGateVerdict } from '../../../shared/permissions'
import { API_BILLED_BRANDS } from '../../../shared/familiar/squad'
import { AGENT_TODO_STATUS } from '../../../shared/kanban'
import { isWithinProjectRoot } from '../../util/pathConfinement'
import { classifyConnector, connectorOf } from '../policy/connectors'
import { classifyGh, gitSubcommand } from '../policy/git'
import { clip } from '../policy/toolCall'
import type { HardLines } from './hardLines'

/** `~` and `$HOME` spelled out, so a path can be compared. */
export function expandHome(text: string, lines: Pick<HardLines, 'home'>): string {
  const home = lines.home ?? os.homedir()
  return text
    .replace(/^~(?=$|[/\\])/, home)
    .replace(/(^|[\s'"=:(])~(?=[/\\])/g, `$1${home}`)
    .replace(/\$\{HOME\}|\$HOME\b/g, home)
}

type AskKind = 'post' | 'delete' | 'spend'

/** What each ask carries besides its target. */
const ASK_FIELDS: Record<AskKind, string> = {
  post: 'your draft',
  delete: 'what would go',
  spend: 'why, and roughly how much'
}

const CARRY_ON = 'Then carry on with the rest of the job.'

/** A refusal that tells the agent to file `kind` with `kleron_squad_ask`, naming the target when known. */
export function handBack(kind: AskKind, why: string, target?: string): ToolGateVerdict {
  const where = kind === 'spend' ? '' : target ? `target "${target}", ` : 'its target, '
  const fields = `${where}${ASK_FIELDS[kind]}`
  return {
    allow: false,
    reason:
      `Handed back to the owner: ${why} Don't do it another way. Call kleron_squad_ask ` +
      `with kind "${kind}" and ${fields}; the owner does it with one click. ${CARRY_ON}`
  }
}

/** A merge is the owner's, and the PR already waits for it in In Review (R27), so no ask. */
export function mergeHandBack(why: string): ToolGateVerdict {
  return {
    allow: false,
    reason:
      `Handed back to the owner: ${why} Merging is the owner's. Push your branch and open a ` +
      `pull request: it goes to In Review for them, so no ask is needed. ${CARRY_ON}`
  }
}

/** Kleron tools that can put a card in a column. */
const KANBAN_WRITES = new Set([
  'kleron_kanban_create_card',
  'kleron_kanban_update_card',
  'kleron_kanban_move_card'
])

/** Programs that send email. */
const MAILERS = new Set([
  'mail',
  'mailx',
  's-nail',
  'sendmail',
  'mutt',
  'neomutt',
  'msmtp',
  'swaks'
])

/** Programs whose non-option arguments are paths they delete. */
const REMOVERS = new Set(['rm', 'rmdir', 'unlink', 'shred'])

/** The board's cards and the wiki's docs, inside a checkout. */
const PM_FILES = /(^|[/\\])\.kleron[/\\](board|wiki)([/\\]|$)/

/** `gh api` flags that make it write, and the paths where a write posts as you. */
const GH_API_WRITE = /^(-f|-F|--field|--raw-field|--input)(=|$)/
const GH_API_POSTS = /(^|\/)(comments|reviews|issues|discussions)(\/|$)/

/**
 * A Kleron or connector tool call that waits for you, as its refusal; null
 * when it doesn't. `kleron` is the Kleron tool the call names, if any.
 */
export function toolHandBack(
  call: ToolGateCall,
  kleron: string | null,
  lines: HardLines
): ToolGateVerdict | null {
  // A card for Agent To Do is a hand-off (R32): its tool records provenance and the depth (R33).
  if (KANBAN_WRITES.has(kleron ?? '') && field(call.input, 'status') === AGENT_TODO_STATUS) {
    return {
      allow: false,
      reason:
        'A card for Agent To Do is a hand-off: file it with kleron_squad_file_card (title and ' +
        'body), which records where it came from and routes it. Then carry on with the rest of the job.'
    }
  }
  if (kleron === 'kleron_kanban_delete_card') {
    const id = field(call.input, 'taskId')
    return handBack(
      'delete',
      "deleting a card is the owner's to do.",
      typeof id === 'string' ? `card ${id}` : undefined
    )
  }
  if (kleron === 'kleron_delegate' && !(lines.canSpend?.() ?? true)) {
    const model = field(call.input, 'model')
    if (mayBill(typeof model === 'string' ? model : undefined)) {
      return handBack(
        'spend',
        "this week's allowance is spent, and this delegate may run on a brand that bills per use. " +
          'A delegate on a subscription brand (pass its model) still runs.'
      )
    }
  }
  if (kleron) return null
  const connector = connectorOf(call.tool, call.mcp)
  if (connector && classifyConnector(connector.server, connector.tool) === 'send') {
    return handBack(
      'post',
      `${connector.tool} on ${connector.server} sends or changes things as the owner.`
    )
  }
  return null
}

/** A delegate with no model may be routed to a paid brand; a named one bills by its brand. */
function mayBill(model: string | undefined): boolean {
  if (!model) return true
  const brand = model.slice(0, Math.max(0, model.indexOf(':')))
  return !brand || API_BILLED_BRANDS.has(brand as AgentBrand)
}

/** The branch a later `git merge` in the same command lands on. */
export interface ShellWalk {
  branch: string | undefined
}

/**
 * One simple command that waits for you, as its refusal; null when it
 * doesn't. Runs after the hard lines have passed it. `dir` is where it runs.
 */
export function segmentHandBack(
  program: string,
  args: readonly string[],
  raw: string,
  dir: string,
  walk: ShellWalk,
  lines: HardLines
): ToolGateVerdict | null {
  if (program === 'git') return gitHandBack(args, dir, walk, lines)
  if (program === 'gh') return ghHandBack(args, raw)
  if (MAILERS.has(program)) return handBack('post', `\`${program}\` sends email as the owner.`)
  if (REMOVERS.has(program)) {
    for (const arg of args.filter((a) => !a.startsWith('-'))) {
      const verdict = removeHandBack(arg, dir, lines)
      if (verdict) return verdict
    }
  }
  if (program === 'find' && args.includes('-delete')) {
    const roots = args.slice(0, firstExpression(args))
    for (const root of roots.length ? roots : ['.']) {
      const verdict = removeHandBack(root, dir, lines)
      if (verdict) return verdict
    }
  }
  return null
}

/** A command the shell parser couldn't read that may post, merge or delete on GitHub. */
export function opaqueHandBack(command: string): ToolGateVerdict | null {
  const gh =
    /\bgh\b[\s\S]*\b(merge|comment|review|delete)\b/.test(command) ||
    /\bgh\b[\s\S]*\bissue\b[\s\S]*\bcreate\b/.test(command)
  return gh
    ? {
        allow: false,
        reason: `Refused: this gh command could not be read (${clip(command)}). Run gh with a plain command.`
      }
    : null
}

/**
 * A `git push` that deletes a remote branch, as its hand-back; null for any
 * other git call. It runs ahead of the hard line on pushes, which refuses
 * deletes outright.
 */
export function pushDeleteHandBack(args: readonly string[]): ToolGateVerdict | null {
  const { sub, rest } = gitSubcommand(args)
  if (sub !== 'push') return null
  const gone = pushDeletes(rest)
  if (gone === null) return null
  return handBack(
    'delete',
    `deleting the remote branch${gone ? ` ${gone}` : ''} is the owner's to do.`,
    gone ? `branch ${gone}` : undefined
  )
}

function gitHandBack(
  args: readonly string[],
  dir: string,
  walk: ShellWalk,
  lines: HardLines
): ToolGateVerdict | null {
  const { sub, rest, chdir } = gitSubcommand(args)
  const at = chdir ? path.resolve(dir, expandHome(chdir, lines)) : dir
  if (sub === 'checkout' || sub === 'switch') {
    const to = switchedTo(rest)
    if (to !== null) walk.branch = to
    return null
  }
  if (sub === 'merge') {
    if (rest.some((a) => a === '--abort' || a === '--quit' || a === '--continue')) return null
    if (!isWithinProjectRoot(lines.worktree, at)) {
      return mergeHandBack('this merges in a checkout outside your worktree.')
    }
    const into = walk.branch
    if (into !== undefined && !into.startsWith(`${lines.familiar}/`)) {
      return mergeHandBack(
        `this merges into ${into}, which isn't one of your ${lines.familiar}/* branches.`
      )
    }
    return null
  }
  if (sub === 'rm') {
    for (const arg of rest.filter((a) => !a.startsWith('-'))) {
      const abs = path.resolve(at, arg)
      if (PM_FILES.test(abs)) return pmDelete(abs)
    }
  }
  return null
}

function ghHandBack(args: readonly string[], raw: string): ToolGateVerdict | null {
  const [group, cmd] = args
  const verdict = classifyGh(args, {})
  if (verdict.class === 'merge') return mergeHandBack('`gh pr merge` merges a pull request.')
  if (verdict.class === 'comment') {
    const n = verdict.git?.target
    return handBack(
      'post',
      `\`gh ${group} ${cmd}\` posts as the owner.`,
      n && /^\d+$/.test(n) ? `${group} ${n}` : undefined
    )
  }
  if (group === 'issue' && cmd === 'create') {
    return handBack('post', '`gh issue create` posts as the owner.', 'new issue')
  }
  if (cmd === 'delete' || cmd === 'delete-asset') {
    return handBack('delete', `\`gh ${group} ${cmd}\` deletes on GitHub.`)
  }
  if (group === 'api') {
    const method = apiMethod(args.slice(1))
    if (method === 'DELETE') return handBack('delete', `\`${clip(raw)}\` deletes on GitHub.`)
    const writes =
      method !== 'GET' && (method !== undefined || args.some((a) => GH_API_WRITE.test(a)))
    const endpoint = apiEndpoint(args.slice(1))
    if (writes && endpoint && GH_API_POSTS.test(endpoint)) {
      return handBack('post', `\`${clip(raw)}\` posts on GitHub as the owner.`)
    }
  }
  return null
}

/** `gh api` flags that take a separate value. */
const GH_API_VALUE = new Set([
  '-X',
  '--method',
  '-f',
  '-F',
  '--field',
  '--raw-field',
  '-H',
  '--header',
  '--input',
  '-q',
  '--jq',
  '-t',
  '--template',
  '--hostname',
  '-p',
  '--preview',
  '--cache'
])

/** The endpoint `gh api` calls: its first argument that isn't a flag or a flag's value. */
function apiEndpoint(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (GH_API_VALUE.has(a)) i++
    else if (!a.startsWith('-')) return a
  }
  return undefined
}

/** `gh api`'s method flag, upper-cased; undefined when none is given. */
function apiMethod(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const m = /^(?:-X|--method)(?:=(.*))?$/.exec(a)
    if (m) return (m[1] ?? args[i + 1] ?? '').toUpperCase()
    if (/^-X./.test(a)) return a.slice(2).toUpperCase()
  }
  return undefined
}

/**
 * The remote branch a `git push` deletes: `--delete`/`-d`, or a `:branch`
 * refspec. `''` when it deletes but the name can't be read; null when it
 * doesn't delete.
 */
function pushDeletes(rest: readonly string[]): string | null {
  const positional = rest.filter((a) => !a.startsWith('-'))
  const flagged = rest.some((a) => a === '--delete' || /^-[A-Za-z]*d[A-Za-z]*$/.test(a))
  if (flagged) return branchOf(positional[1] ?? '')
  const empty = positional.slice(1).find((r) => /^\+?:/.test(r))
  return empty === undefined ? null : branchOf(empty.replace(/^\+?:/, ''))
}

const branchOf = (ref: string): string => ref.replace(/^refs\/heads\//, '')

/** The branch `git checkout`/`git switch` moves to; null when it only checks out files. */
function switchedTo(rest: readonly string[]): string | null {
  if (rest.includes('--')) return null
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (['-b', '-B', '-c', '-C', '--orphan', '--create', '--force-create'].includes(a)) {
      return rest[i + 1] ?? null
    }
  }
  return rest.find((a) => !a.startsWith('-') || a === '-') ?? null
}

/** Where a `find` expression starts, after its root paths. */
function firstExpression(args: readonly string[]): number {
  const i = args.findIndex((a) => a.startsWith('-') || a === '(' || a === '!')
  return i === -1 ? args.length : i
}

/** A delete of `target` from `dir` that waits for you; null for the job's own files and scratch. */
function removeHandBack(target: string, dir: string, lines: HardLines): ToolGateVerdict | null {
  const abs = path.resolve(dir, expandHome(target, lines))
  if (isWithinProjectRoot(lines.worktree, abs)) return PM_FILES.test(abs) ? pmDelete(abs) : null
  if (isWithinProjectRoot(lines.tmpDir ?? os.tmpdir(), abs)) return null
  return handBack(
    'delete',
    `${abs} is outside your worktree, and deleting there is the owner's to do.`,
    `file ${abs}`
  )
}

/** Removing a card or doc file: on merge it would delete them from the board or wiki. */
function pmDelete(abs: string): ToolGateVerdict {
  const card = /[/\\]\.kleron[/\\]board[/\\]/.test(abs)
  const name = path.basename(abs).replace(/\.md$/i, '')
  // A card's file starts with its taskId: `01M8…-the-title.md`.
  const id = /^[0-9A-Z]{26}(?=-|$)/i.exec(name)?.[0]
  return handBack(
    'delete',
    `${abs} is a ${card ? 'board card' : 'wiki doc'}, and deleting ${card ? 'cards' : 'docs'} is the owner's to do.`,
    card ? (id ? `card ${id}` : undefined) : `doc ${name}`
  )
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? (obj as Record<string, unknown>)[key] : undefined
}
