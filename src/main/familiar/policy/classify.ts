// familiar/policy/classify.ts — map one tool call to its §6 action classes.
// Deterministic code, never a model call (spec-familiar §5.7). A shell command
// yields one part per simple command it would run; the gate decides each part
// and the strictest wins.
//
// Location rule (D15): a write inside the Familiar worktree is
// `worktree-write`, and so is one in the run's scratch folder; a write
// anywhere else, the main checkout included, is `merge`. Paths go through `isRealPathWithinRoot`, so a symlink inside the
// worktree that points out of it counts as outside.

import path from 'node:path'
import { decideDelegateCommand } from '../../services/delegate/commandPolicy'
import { VERIFY_COMMAND_ALLOWLIST } from '../../../shared/delegate/commandAllowlist'
import { isRealPathWithinRoot } from '../../util/pathConfinement'
import { isMcpReadVerb, mcpTrustOf } from '../../../shared/familiar/tiers'
import { classifyConnector, connectorOf } from './connectors'
import { classifyGh, classifyGit, type GitVerdict } from './git'
import { parseShell, type ShellSegment } from './shell'
import type { McpTrust } from '../../../shared/familiar/types'
import type { ActionClass, ClassifiedPart, PolicyCall } from './types'

export interface ClassifyOptions {
  /** Commands that count as `run-checks`. Defaults to the delegate allowlist. */
  allowlist?: readonly string[]
  /**
   * The session's delegates run with no tools (`delegateReadOnly`): a
   * supervisor turn or a PM-only run, which may not write files. A
   * `kleron_delegate` call then only reads, so it is `read`.
   */
  readOnlyDelegates?: boolean
  /**
   * The run scope's trusted MCP servers (§6, amended 2026-10-30). Never
   * consulted for Kleron's own tools or a claude.ai connector.
   */
  trustedMcp?: readonly McpTrust[]
}

export interface Classification {
  parts: ClassifiedPart[]
  /**
   * What a payload grant hashes: the command for a shell call (so a retry
   * with a different `description` still matches), stable JSON of the input
   * otherwise.
   */
  payload: string
}

/** Shell tools across brands: Claude/Codex `Bash`, Cursor, HTTP `bash`, Kiro `shell`. */
export const SHELL_TOOLS = new Set([
  'bash',
  'powershell',
  'shell',
  'exec_command',
  'local_shell',
  'run_terminal_cmd',
  'run_shell_command',
  'execute_bash'
])

/** File-writing tools; the path decides the class. */
export const WRITE_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'notebookedit',
  'write_file',
  'edit_file',
  'create_file',
  'delete_file',
  'delete',
  'str_replace',
  'strreplace',
  'search_replace',
  'fs_write'
])

/** Path fields the write tools use. */
export const PATH_FIELDS = ['file_path', 'path', 'notebook_path', 'target_file', 'filePath', 'file']

/**
 * Tools that read or only touch the agent's own session. `ToolSearch` names
 * MCP tools in its input but loads schemas, nothing more. `WebFetch` is
 * deliberately absent: a URL can carry data out, so it stays `ask`.
 */
const READ_TOOLS = new Set([
  'read',
  'read_file',
  'fs_read',
  'glob',
  'grep',
  'ls',
  'list_dir',
  'list_directory',
  'search',
  'codebase_search',
  'file_search',
  'websearch',
  'web_search',
  'toolsearch',
  'todowrite',
  'todo_write',
  'update_plan',
  'task',
  'agent',
  'notebookread',
  'bashoutput',
  'killshell',
  'view_image',
  'skill',
  'askuserquestion',
  'enterplanmode',
  'exitplanmode'
])

const KLERON_READ = new Set([
  'kleron_kanban_get_board',
  'kleron_kanban_get_card',
  'kleron_kanban_list_cards',
  'kleron_wiki_read',
  'kleron_wiki_list',
  'kleron_wiki_search',
  'kleron_workstream_list',
  'kleron_chat_search',
  'kleron_task_status',
  'kleron_delegate_status',
  'kleron_delegate_await',
  'kleron_delegate_route',
  // Stops the session's own delegates, locally; it only ever ends work.
  'kleron_delegate_cancel',
  'kleron_ask_user',
  'kleron_propose_plan',
  // The approval request tool (§5.6): asking is never itself gated.
  'kleron_familiar_request',
  // Writes only Familiar's own memory, never the project.
  'kleron_familiar_remember',
  // An upkeep run's report: the host files the triage cards, not the agent.
  'kleron_familiar_findings',
  // The run's own update on its card in the owner's feed: local, never outward.
  'kleron_familiar_report',
  // Reads Familiar's own brief from its store.
  'kleron_familiar_brief',
  // A supervisor turn's run tools (spec-familiar-summary §4.5): they change
  // Familiar's own runs, locally. None creates a grant, approves or changes a tier.
  'kleron_familiar_runs',
  'kleron_familiar_steer',
  // Files the turn's own request under a directive of the same access (§4.4).
  'kleron_familiar_file',
  'kleron_familiar_run_control',
  'kleron_familiar_run_budget',
  'kleron_familiar_override',
  'kleron_familiar_propose',
  // Schedules a request: a deferred one the owner asked for, or a recurring
  // one as a proposal for their Approve (spec-familiar-p3 P4).
  'kleron_familiar_schedule',
  // A supervisor's chain lifecycle tools (spec-familiar-chains §4.8): the Chains
  // section's Pause, Resume, Stop and Skip card. Release stays a button.
  'kleron_familiar_chain_control',
  'kleron_familiar_chain_skip_card',
  // A chain coordinator turn's chain tools (spec-familiar-chains CH7): each
  // records one decision on its own chain, which the host applies (rescope's
  // card note included) once the turn ends. None reaches past the chain.
  'kleron_familiar_chain_retry',
  'kleron_familiar_chain_skip',
  'kleron_familiar_chain_rescope',
  'kleron_familiar_chain_resolve',
  'kleron_familiar_chain_park'
])

const KLERON_PM_WRITE = new Set([
  // A supervisor's chain card edits (§4.8): a priority, or a Chain note in the body.
  'kleron_familiar_chain_reprioritize',
  'kleron_familiar_chain_note',
  'kleron_kanban_create_card',
  'kleron_kanban_update_card',
  'kleron_kanban_move_card',
  'kleron_kanban_assign_to_me',
  'kleron_kanban_unassign',
  'kleron_wiki_create',
  'kleron_wiki_update',
  'kleron_workstream_create',
  'kleron_workstream_update',
  'kleron_create_artifact',
  'kleron_report_progress',
  'kleron_task_in_review',
  'kleron_task_blocked',
  'kleron_task_create',
  'kleron_task_update'
])

/** Kanban tools that can set a status; `done` makes them `card-done`. */
const KANBAN_STATUS_TOOLS = new Set([
  'kleron_kanban_create_card',
  'kleron_kanban_update_card',
  'kleron_kanban_move_card'
])

/** Programs that only read (with the flag checks in `classifySegment`). */
export const READ_PROGRAMS = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'ag',
  'pwd',
  'echo',
  'printf',
  'which',
  'type',
  'file',
  'stat',
  'du',
  'df',
  'tree',
  'diff',
  'cmp',
  'uniq',
  'cut',
  'tr',
  'jq',
  'nl',
  'column',
  'basename',
  'dirname',
  'realpath',
  'readlink',
  'date',
  'true',
  'false',
  'test',
  '[',
  '[[',
  'sleep',
  'fi',
  'done',
  'esac'
])

/** Programs whose non-option arguments are paths they write, move or delete. */
export const FILE_WRITERS = new Set([
  'mkdir',
  'touch',
  'rm',
  'rmdir',
  'mv',
  'cp',
  'ln',
  'tee',
  'truncate',
  'unlink',
  'chmod'
])

/** Leading words that run the rest of the command as it is. */
const PASS_THROUGH = new Set([
  '{',
  '}',
  '!',
  'time',
  'command',
  'builtin',
  'exec',
  'nohup',
  'then',
  'else',
  'elif',
  'do',
  'if',
  'while',
  'until'
])

export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])

/** `find` actions that run or delete. */
const FIND_ACTIONS = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fls'])

export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
const MCP_NAME = /^mcp__(.+?)__(.+)$/
const MAX_NESTING = 8
const DETAIL_MAX = 200

/** Classify one tool call into the parts the gate decides. */
export function classify(call: PolicyCall, opts: ClassifyOptions = {}): Classification {
  const allowlist = opts.allowlist ?? VERIFY_COMMAND_ALLOWLIST
  const payload = stableJson(call.input)
  const one = (cls: ActionClass, detail = call.tool): Classification => ({
    parts: [{ class: cls, detail }],
    payload
  })

  // A connector's table comes first, and the trust list never reaches it.
  const connector = connectorOf(call.tool, call.mcp)
  if (connector) {
    const cls = classifyConnector(connector.server, connector.tool)
    return one(cls === 'unknown' && isMcpReadVerb(connector.tool) ? 'read' : cls)
  }

  const kleron = kleronTool(call)
  if (kleron) return one(classifyKleron(kleron, call, opts))
  const mcp = mcpOf(call)
  if (mcp) return one(classifyMcp(mcp.server, mcp.tool, opts.trustedMcp))

  const name = call.tool.toLowerCase()
  if (SHELL_TOOLS.has(name)) {
    const command = shellCommand(call.input)
    if (command === undefined) return one('unknown')
    return { parts: classifyCommand(command, call, allowlist, call.cwd, 0), payload: command }
  }
  if (name === 'apply_patch') {
    const files = patchFiles(call.input)
    if (!files.length) return one('unknown')
    return {
      parts: files.map((file) => ({
        class: writeClass(file, call.cwd, call),
        detail: `apply_patch ${file}`
      })),
      payload
    }
  }
  if (WRITE_TOOLS.has(name)) {
    const file = PATH_FIELDS.map((key) => field(call.input, key)).find(nonEmptyString)
    if (!file) return one('unknown')
    return one(writeClass(file, call.cwd, call), `${call.tool} ${file}`)
  }
  if (READ_TOOLS.has(name)) return one('read')
  return one('unknown')
}

/** The MCP server and bare tool a call names, from the brand's identity or `mcp__<server>__<tool>`. */
export function mcpOf(
  call: Pick<PolicyCall, 'tool' | 'mcp'>
): { server: string; tool: string } | undefined {
  const named = MCP_NAME.exec(call.tool)
  return call.mcp ?? (named ? { server: named[1], tool: named[2] } : undefined)
}

/** The Kleron tool a call names (`kleron_task_blocked`), however its brand spells it; else null. */
export function kleronTool(call: Pick<PolicyCall, 'tool' | 'mcp'>): string | null {
  const mcp = mcpOf(call)
  if (mcp) return /^kleron$/i.test(mcp.server) ? mcp.tool : null
  return call.tool.startsWith('kleron_') ? call.tool : null
}

/**
 * Any other MCP tool (§6, amended 2026-10-30): `read` when its name starts
 * with a read verb or its server is trusted for reads, `mcp-trusted` (auto +
 * report) when the server is trusted for all, else `unknown`.
 */
function classifyMcp(
  server: string,
  tool: string,
  trusted: readonly McpTrust[] | undefined
): ActionClass {
  if (isMcpReadVerb(tool)) return 'read'
  const level = mcpTrustOf(trusted, server)
  if (level === 'read') return 'read'
  if (level === 'all') return 'mcp-trusted'
  return 'unknown'
}

function classifyKleron(tool: string, call: PolicyCall, opts: ClassifyOptions): ActionClass {
  if (tool === 'kleron_change_settings') return 'config'
  // A supervisor turn starting a run (spec-familiar-sidekick §4.5).
  if (tool === 'kleron_familiar_start') return 'start-run'
  if (KANBAN_STATUS_TOOLS.has(tool)) {
    const status = field(call.input, 'status')
    if (typeof status === 'string' && status.toLowerCase() === 'done') return 'card-done'
  }
  // A delegate writes files in the session's directory, unless the session's run toolless.
  if (tool === 'kleron_delegate') {
    return opts.readOnlyDelegates ? 'read' : locationClass(call.cwd, call)
  }
  if (KLERON_READ.has(tool)) return 'read'
  if (KLERON_PM_WRITE.has(tool)) return 'pm-write'
  return 'unknown'
}

/** A shell tool's command: a string, or an argv (`["bash", "-lc", "…"]`). */
export function shellCommand(input: unknown): string | undefined {
  const raw = field(input, 'command') ?? field(input, 'cmd')
  if (typeof raw === 'string') return raw
  if (!Array.isArray(raw) || !raw.every((w) => typeof w === 'string') || !raw.length) {
    return undefined
  }
  const argv = raw as string[]
  if (argv.length === 3 && SHELLS.has(programName(argv[0])) && /^-\w*c$/.test(argv[1])) {
    return argv[2]
  }
  return argv.map(shellQuote).join(' ')
}

function shellQuote(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`
}

/** Paths a Codex `apply_patch` body adds, updates, deletes or moves to. */
export function patchFiles(input: unknown): string[] {
  const raw = field(input, 'command') ?? field(input, 'patch') ?? field(input, 'input') ?? input
  const text = Array.isArray(raw)
    ? raw.filter((w): w is string => typeof w === 'string').join('\n')
    : typeof raw === 'string'
      ? raw
      : ''
  const files: string[] = []
  for (const m of text.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)) {
    files.push(m[1].trim())
  }
  return files
}

/** Classify every simple command in `command`. */
function classifyCommand(
  command: string,
  call: PolicyCall,
  allowlist: readonly string[],
  cwd: string | undefined,
  nesting: number
): ClassifiedPart[] {
  if (nesting > MAX_NESTING) {
    return [{ class: 'shell-other', detail: `${clip(command)} (nested too deeply to read)` }]
  }
  const parsed = parseShell(command)
  if (parsed.opaque) {
    return [{ class: 'shell-other', detail: `${clip(command)} (unreadable: ${parsed.opaque})` }]
  }
  if (!parsed.segments.length) return [{ class: 'read', detail: clip(command) }]
  // Working directory and shell variables per subshell depth, so a `cd` or
  // `S=…` inside `( … )` stays there. Like `cd`, an assignment is taken to run.
  const cwds: (string | undefined)[] = [cwd]
  const scopes: ShellVars[] = [new Map()]
  const parts: ClassifiedPart[] = []
  for (const seg of parsed.segments) {
    cwds.length = Math.min(cwds.length, seg.depth + 1)
    scopes.length = Math.min(scopes.length, seg.depth + 1)
    while (cwds.length < seg.depth + 1) cwds.push(cwds[cwds.length - 1])
    while (scopes.length < seg.depth + 1) scopes.push(new Map(scopes[scopes.length - 1]))
    const vars = scopes[seg.depth]
    const result = classifySegment(seg, cwds[seg.depth], vars, call, allowlist, nesting)
    if ('cd' in result) cwds[seg.depth] = result.cd
    for (const [name, value] of assignmentsOf(seg.words) ?? []) {
      if (value === undefined) vars.delete(name)
      else vars.set(name, value)
    }
    parts.push(...result.parts)
  }
  return parts
}

/** Shell variables a command set to a literal earlier on, by name. */
type ShellVars = Map<string, string>

/**
 * The variables a segment of bare assignments (`S=/tmp/x`, `export S=/tmp/x`)
 * sets, or null for any other segment: `S=x cmd` sets S for cmd alone. A value
 * that isn't a literal path (`$HOME/x`, `$(…)`, `~/x`) leaves its name unknown.
 */
function assignmentsOf(words: readonly string[]): [string, string | undefined][] | null {
  const rest = words[0] === 'export' ? words.slice(1) : words
  if (!rest.length || !rest.every((w) => ASSIGNMENT.test(w))) return null
  return rest.map((w) => {
    const eq = w.indexOf('=')
    const value = w.slice(eq + 1)
    return [w.slice(0, eq), /[$`]/.test(value) || value.startsWith('~') ? undefined : value]
  })
}

/** `$NAME` and `${NAME}` references. */
const VAR_REF = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g

/** `word` with the command's own variables filled in; undefined while any `$` stays unknown. */
function expandVars(word: string, vars: ShellVars): string | undefined {
  let known = true
  const out = word.replace(VAR_REF, (_, braced?: string, bare?: string) => {
    const value = vars.get((braced ?? bare)!)
    if (value === undefined) known = false
    return value ?? ''
  })
  return known && !out.includes('$') ? out : undefined
}

function classifySegment(
  seg: ShellSegment,
  cwd: string | undefined,
  vars: ShellVars,
  call: PolicyCall,
  allowlist: readonly string[],
  nesting: number
): { parts: ClassifiedPart[]; cd?: string | undefined } {
  const detail = clip(seg.raw)
  const parts: ClassifiedPart[] = seg.redirects
    .filter((target) => !isDevice(target))
    .map((target) => ({
      class: writeClass(target, cwd, call, vars),
      detail: `${detail} (writes ${target})`
    }))
  const words = stripPrefixes(seg.words)
  const add = (cls: ActionClass, extra?: Partial<ClassifiedPart>): { parts: ClassifiedPart[] } => ({
    parts: [...parts, { class: cls, detail, ...extra }]
  })
  if (!words.length) return parts.length ? { parts } : add('read')

  const program = programName(words[0])
  const args = words.slice(1)
  const recurse = (inner: string): { parts: ClassifiedPart[] } => ({
    parts: [...parts, ...classifyCommand(inner, call, allowlist, cwd, nesting + 1)]
  })

  switch (program) {
    case 'cd':
    case 'pushd': {
      const target = args.find((a) => !a.startsWith('-') || a === '-')
      const dir = target?.includes('$') ? expandVars(target, vars) : target
      return { ...add('read'), cd: resolveDir(cwd, dir) }
    }
    case 'popd':
      return { ...add('read'), cd: undefined }
    case 'eval':
      return recurse(args.join(' '))
    case 'xargs':
      return recurse(stripXargsOptions(args).map(shellQuote).join(' '))
    case 'git':
    case 'gh': {
      const ctx = { worktreeBranch: call.worktreeBranch }
      if (program === 'gh') return add(...gitPart(classifyGh(args, ctx), cwd, call))
      const verdict = classifyGit(args, ctx)
      const dir = verdict.relocated
        ? undefined
        : verdict.chdir
          ? resolveDir(cwd, verdict.chdir)
          : cwd
      return add(...gitPart(verdict, dir, call))
    }
    case 'find':
      return add(args.some((a) => FIND_ACTIONS.has(a)) ? 'shell-other' : 'read')
    case 'sed':
      return add(args.some((a) => /^(-[a-zA-Z]*i|--in-place)/.test(a)) ? 'shell-other' : 'read')
    case 'sort':
      return add(args.some((a) => /^(-o|--output)/.test(a)) ? 'shell-other' : 'read')
  }
  if (SHELLS.has(program)) {
    const flag = args.findIndex((a) => /^-\w*c\w*$/.test(a))
    const script = flag >= 0 ? args[flag + 1] : undefined
    return script !== undefined ? recurse(script) : add('shell-other')
  }
  if (READ_PROGRAMS.has(program)) return add('read')
  if (FILE_WRITERS.has(program)) {
    let targets = args.filter((a) => !a.startsWith('-'))
    if (program === 'chmod') targets = targets.slice(1)
    if (!targets.length) return add('read')
    const classes = targets.map((t) => writeClass(t, cwd, call, vars))
    return add(classes.includes('merge') ? 'merge' : 'worktree-write')
  }
  if (
    cwd !== undefined &&
    isRealPathWithinRoot(call.worktreeRoot, cwd) &&
    decideDelegateCommand(npmRunForm(words).join(' '), allowlist).allow
  ) {
    return add('run-checks')
  }
  return add('shell-other')
}

/** `npm test` and `npm t` are `npm run test`, as a directive's checks spell it. */
function npmRunForm(words: readonly string[]): readonly string[] {
  return programName(words[0]) === 'npm' && (words[1] === 'test' || words[1] === 't')
    ? ['npm', 'run', 'test', ...words.slice(2)]
    : words
}

function gitPart(
  verdict: GitVerdict,
  dir: string | undefined,
  call: PolicyCall
): [ActionClass, Partial<ClassifiedPart>?] {
  if (verdict.class === 'local-write') return [locationClass(dir, call)]
  return verdict.git ? [verdict.class, { git: verdict.git }] : [verdict.class]
}

/** Drop env assignments and wrappers that run the rest of the command unchanged. */
export function stripPrefixes(words: readonly string[]): string[] {
  const out = [...words]
  for (;;) {
    const w = out[0]
    if (w === undefined) return out
    if (ASSIGNMENT.test(w) || PASS_THROUGH.has(w)) out.shift()
    else if (w === 'env') {
      out.shift()
      while (out.length && (out[0].startsWith('-') || ASSIGNMENT.test(out[0]))) {
        if (out.shift() === '-u') out.shift()
      }
    } else if (w === 'nice') {
      out.shift()
      if (out[0] === '-n') out.splice(0, 2)
      else if (out[0]?.startsWith('-')) out.shift()
    } else if (w === 'timeout') {
      out.shift()
      while (out[0]?.startsWith('-')) out.shift()
      out.shift() // the duration
    } else return out
  }
}

/** xargs options that take a separate value. */
const XARGS_VALUE = new Set(['-I', '-n', '-P', '-d', '-L', '-s', '-a', '-E'])

function stripXargsOptions(args: readonly string[]): string[] {
  let i = 0
  while (i < args.length && args[i].startsWith('-')) i += XARGS_VALUE.has(args[i]) ? 2 : 1
  return args.slice(i)
}

/** `cd target` from `cwd`; undefined when the destination is unknowable. */
function resolveDir(cwd: string | undefined, target: string | undefined): string | undefined {
  if (!target || target === '-' || target.startsWith('~') || target.includes('$')) return undefined
  if (path.isAbsolute(target)) return path.resolve(target)
  return cwd === undefined ? undefined : path.resolve(cwd, target)
}

/** Where a local change lands: the worktree or the run's scratch folder, or anywhere else (D15). */
function locationClass(dir: string | undefined, call: PolicyCall): ActionClass {
  if (dir === undefined) return 'merge'
  const inScratch = !!call.scratchRoot && isRealPathWithinRoot(call.scratchRoot, dir)
  return inScratch || isRealPathWithinRoot(call.worktreeRoot, dir) ? 'worktree-write' : 'merge'
}

/**
 * A write to `target`, relative to `cwd`. A `$S/x` the command set S for
 * (`S=/tmp/…; npm run lint > $S/lint.log`) lands where S points. Quote
 * removal hides whether `$S` was single-quoted, so the literal path must pass too.
 */
function writeClass(
  target: string,
  cwd: string | undefined,
  call: PolicyCall,
  vars: ShellVars = new Map()
): ActionClass {
  if (target.startsWith('~')) return 'merge'
  const at = (p: string): ActionClass =>
    locationClass(
      path.isAbsolute(p) ? p : cwd === undefined ? undefined : path.resolve(cwd, p),
      call
    )
  if (!target.includes('$')) return at(target)
  const expanded = expandVars(target, vars)
  if (expanded === undefined || expanded.startsWith('~')) return 'merge'
  return at(expanded) === 'merge' || at(target) === 'merge' ? 'merge' : 'worktree-write'
}

function isDevice(target: string): boolean {
  return /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/.test(target)
}

export function programName(word: string): string {
  return word.replace(/^.*[/\\]/, '').replace(/\.(?:exe|cmd|bat|com)$/i, '')
}

export function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > DETAIL_MAX ? `${flat.slice(0, DETAIL_MAX - 1)}…` : flat
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? (obj as Record<string, unknown>)[key] : undefined
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** JSON with sorted keys, so equal payloads hash alike whatever their key order. */
export function stableJson(value: unknown): string {
  return (
    JSON.stringify(value, (_key, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : v
    ) ?? 'null'
  )
}
