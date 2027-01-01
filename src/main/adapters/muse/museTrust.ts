/**
 * Whether Muse will use Kleron's MCP server in a chat folder. From 1.5.4 it only does in folders
 * its `trust.json` trusts, or for one process started with `--trust-workspace`. Unknown means no.
 */
import { readFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join, normalize, resolve } from 'path'
import { promisify } from 'util'
import { execFile } from '../../platform/process'
import { compareVersions } from '../../services/CapabilityService'

const execFileAsync = promisify(execFile)

export const MUSE_MCP_MIN_VERSION = '1.5.4'

export function museVersionSupportsMcp(version: string | undefined | null): boolean {
  return !!version && compareVersions(version, MUSE_MCP_MIN_VERSION) >= 0
}

/** Strips extended-length prefixes and trailing slashes while keeping native case and separators. */
export function cleanMuseFolderPath(p: string): string {
  let s = p.trim()
  if (s.startsWith('\\\\?\\UNC\\')) s = `\\\\${s.slice(8)}`
  else if (s.startsWith('//?/UNC/')) s = `//${s.slice(8)}`
  else if (s.startsWith('\\\\?\\')) s = s.slice(4)
  else if (s.startsWith('//?/')) s = s.slice(4)
  while (s.length > 1 && (s.endsWith('/') || s.endsWith('\\')) && !/^[a-zA-Z]:[\\/]$/.test(s)) {
    s = s.slice(0, -1)
  }
  return s
}

export function normalizeMuseTrustPath(p: string, platform: string = process.platform): string {
  let s = cleanMuseFolderPath(p).replace(/\\/g, '/')
  while (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1)
  return platform === 'win32' ? s.toLowerCase() : s
}

export function museTrustFilePath(
  env: Record<string, string | undefined> = process.env,
  homeDir: string = homedir()
): string {
  const configHome = env.XDG_CONFIG_HOME?.trim() || join(homeDir, '.config')
  return join(configHome, 'muse', 'trust.json')
}

/** What the user told Muse about each folder, by normalized path. */
export type MuseTrustDecisions = ReadonlyMap<string, 'trusted' | 'refused'>

export function parseTrustDecisions(raw: string): MuseTrustDecisions {
  const decisions = new Map<string, 'trusted' | 'refused'>()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return decisions
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return decisions
  const projects = (parsed as { projects?: unknown }).projects
  if (!projects || typeof projects !== 'object' || Array.isArray(projects)) return decisions
  for (const [path, value] of Object.entries(projects as Record<string, unknown>)) {
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof (value as { decision?: unknown }).decision === 'string'
    ) {
      const trusted = (value as { decision: string }).decision === 'trusted'
      decisions.set(normalizeMuseTrustPath(path), trusted ? 'trusted' : 'refused')
    }
  }
  return decisions
}

export function readTrustDecisions(
  file: string,
  readText: (file: string) => string = (f) => readFileSync(f, 'utf8')
): MuseTrustDecisions {
  try {
    return parseTrustDecisions(readText(file))
  } catch {
    return new Map()
  }
}

export function isMuseFolderTrusted(folder: string, decisions: MuseTrustDecisions): boolean {
  return decisions.get(normalizeMuseTrustPath(folder)) === 'trusted'
}

export type MuseGitRunner = (args: string[], cwd: string) => Promise<string | null>

export const defaultMuseGitRunner: MuseGitRunner = async (args, cwd) => {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 1024 * 1024
    })
    return String(stdout)
  } catch {
    return null
  }
}

export function parseGitWorktreeList(porcelain: string): string[] {
  return porcelain
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .filter(Boolean)
}

export interface MuseTrustResolution {
  trustedDirectly: boolean
  worktreeOfTrusted: boolean
  trustWorkspaceFlag: boolean
  /** The user trusted it in Kleron, which only ever sets the flag. */
  trustedInKleron?: true
  /** The user refused this folder or its main checkout in Muse. Kleron never overrides that. */
  refused?: true
  /** The main checkout of this worktree, when nobody has decided on it yet. */
  projectFolder?: string
}

/** Whether two paths name one folder to Muse, whatever their separators, prefix or (on Windows) case. */
export function sameMuseFolder(a: string, b: string): boolean {
  return normalizeMuseTrustPath(a) === normalizeMuseTrustPath(b)
}

async function mainCheckoutOf(folder: string, runGit: MuseGitRunner): Promise<string | null> {
  const out = await runGit(
    ['-C', folder, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
    folder
  )
  if (!out) return null
  const commonDir = out.trim().split(/\r?\n/)[0]?.trim()
  if (!commonDir) return null
  const absolute =
    /^[a-zA-Z]:[\\/]/.test(commonDir) || commonDir.startsWith('/')
      ? commonDir
      : resolve(folder, commonDir)
  const base = absolute.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? ''
  if (base.toLowerCase() !== '.git') return null
  return normalize(dirname(absolute))
}

/** A forged `.git` file can name any checkout, so the checkout has to list the folder as well. */
async function mainCheckoutOfWorktree(
  folder: string,
  runGit: MuseGitRunner
): Promise<string | null> {
  const main = await mainCheckoutOf(folder, runGit)
  if (!main || sameMuseFolder(main, folder)) return null
  const list = await runGit(['-C', main, 'worktree', 'list', '--porcelain'], main)
  return list && parseGitWorktreeList(list).some((p) => sameMuseFolder(p, folder)) ? main : null
}

/** The folder that trusting a chat covers: a worktree stands for its whole project. */
export async function museTrustTarget(
  cwd: string,
  runGit: MuseGitRunner = defaultMuseGitRunner
): Promise<string> {
  return (await mainCheckoutOfWorktree(cwd, runGit)) ?? cleanMuseFolderPath(cwd)
}

export async function resolveMuseTrust(opts: {
  cwd: string
  trustFile?: string
  decisions?: MuseTrustDecisions
  /** Kleron's own `muse.trustedFolders`. */
  trustedFolders?: readonly string[]
  runGit?: MuseGitRunner
}): Promise<MuseTrustResolution> {
  const decisions = opts.decisions ?? readTrustDecisions(opts.trustFile ?? museTrustFilePath())
  const none: MuseTrustResolution = {
    trustedDirectly: false,
    worktreeOfTrusted: false,
    trustWorkspaceFlag: false
  }
  if (isMuseFolderTrusted(opts.cwd, decisions)) {
    return { trustedDirectly: true, worktreeOfTrusted: false, trustWorkspaceFlag: false }
  }
  // The user refused this very folder: trust in its checkout doesn't override that.
  if (decisions.has(normalizeMuseTrustPath(opts.cwd))) return { ...none, refused: true }
  const inKleron = (folder: string): boolean =>
    !decisions.has(normalizeMuseTrustPath(folder)) &&
    (opts.trustedFolders ?? []).some((trusted) => sameMuseFolder(trusted, folder))
  if (inKleron(opts.cwd)) return { ...none, trustWorkspaceFlag: true, trustedInKleron: true }
  const main = await mainCheckoutOfWorktree(opts.cwd, opts.runGit ?? defaultMuseGitRunner)
  if (!main) return none
  if (isMuseFolderTrusted(main, decisions) || inKleron(main)) {
    return { ...none, worktreeOfTrusted: true, trustWorkspaceFlag: true }
  }
  if (decisions.has(normalizeMuseTrustPath(main))) return { ...none, refused: true }
  return { ...none, projectFolder: main }
}

export type MuseMcpCause = 'update-muse' | 'trust-folder' | 'folder-refused' | 'start-new-chat'

type MuseTrustFacts = Omit<MuseTrustResolution, 'trustWorkspaceFlag'>

export function museMcpGuidanceCause(
  opts: MuseTrustFacts & { version: string | undefined | null }
): MuseMcpCause | null {
  if (!museVersionSupportsMcp(opts.version)) return 'update-muse'
  if (opts.refused) return 'folder-refused'
  if (!opts.trustedDirectly && !opts.worktreeOfTrusted && !opts.trustedInKleron) {
    return 'trust-folder'
  }
  return null
}

export interface MuseMcpGuidanceState extends MuseTrustFacts {
  cause: MuseMcpCause | null
  corrected: boolean
  versionUnknown: boolean
}

export function refreshMuseGuidanceCause(
  state: MuseMcpGuidanceState,
  version: string | undefined | null
): MuseMcpGuidanceState {
  if (!state.versionUnknown || version === undefined || version === null) return state
  return {
    ...state,
    versionUnknown: false,
    cause: museMcpGuidanceCause({ ...state, version })
  }
}

/** Whether to tell Muse the tools are there. A connection that arrived outranks the prediction. */
export function museMcpEligible(
  state: MuseMcpGuidanceState | undefined,
  contacted: boolean
): boolean {
  return contacted || (state !== undefined && state.cause === null && !state.corrected)
}

export function applyMuseMcpFirstTurnEnd(state: MuseMcpGuidanceState): MuseMcpGuidanceState {
  if (state.cause === null && !state.corrected) return { ...state, corrected: true }
  return { ...state }
}

export function museMcpNoticeCause(state: MuseMcpGuidanceState): MuseMcpCause {
  if (state.corrected) return 'start-new-chat'
  return state.cause ?? 'start-new-chat'
}
