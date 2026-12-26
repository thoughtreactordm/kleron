// git/gitConfigGuard.ts — undo git settings a sandboxed agent planted to run
// commands outside its sandbox (spec-agent-sandboxing S9).
//
// A sandboxed Codex must write the repo's git dirs to commit at all, and Codex
// can't keep `.git/config` or `.git/hooks` read-only while it does. A command
// key planted there (`core.fsmonitor`, `core.hooksPath`, a filter driver, a
// hook script) runs unsandboxed the next time you or Kleron run git. So Kleron
// snapshots those settings before the turn and puts them back after it.
//
// Key-level, not file-level: only keys that make git run a command are
// restored. Everything else a turn or Kleron itself changes meanwhile
// (upstream tracking, `extensions.worktreeConfig`, `user.email`) stays, so
// nothing written for a legitimate reason is lost. A config file the turn
// deleted outright comes back whole. Electron-free.

import { execFile } from '../platform/process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import type { GitDirs } from './gitDirs'

/**
 * Config keys git turns into a command it runs (git 2.56). git lists keys
 * with the section and the name lowercased and the subsection as written.
 */
const execFileAsync = promisify(execFile)

const COMMAND_KEYS: readonly RegExp[] = [
  /^core\.(fsmonitor|hookspath|sshcommand|editor|pager|askpass|gitproxy)$/,
  /^include\.path$/,
  /^includeif\..+\.path$/,
  /^credential\./,
  /^filter\..+\.(clean|smudge|process)$/,
  /^diff\.external$/,
  /^diff\..+\.(command|textconv)$/,
  /^merge\..+\.driver$/,
  /^hook\./,
  /^gpg\.(.+\.)?program$/,
  /^sequence\.editor$/,
  /^remote\..+\.(uploadpack|receivepack)$/,
  /^uploadpack\.packobjectshook$/,
  /^protocol\./,
  /^pager\./,
  /^alias\./,
  /\.cmd$/
]

export function isCommandKey(key: string): boolean {
  return COMMAND_KEYS.some((re) => re.test(key))
}

interface ConfigFileSnapshot {
  /** The file's bytes, or null when it didn't exist. */
  raw: Buffer | null
  /** Command keys and their values, in file order. */
  commands: Map<string, string[]>
}

interface HookFile {
  mode: number
  content: Buffer
}

export interface GitConfigSnapshot {
  configs: Map<string, ConfigFileSnapshot>
  hooksDir: string
  hooks: Map<string, HookFile>
}

/** The config files a checkout reads: the shared one and both worktree-config files. */
function configFiles(dirs: GitDirs): string[] {
  const files = [
    path.join(dirs.commonDir, 'config'),
    path.join(dirs.commonDir, 'config.worktree'),
    path.join(dirs.gitDir, 'config.worktree')
  ]
  return [...new Set(files)]
}

/**
 * Run `git config --file` on one file. From the temp dir, so no repo's own
 * config (or anything planted in it) takes part.
 */
async function gitConfig(file: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['config', '--file', file, ...args], {
    cwd: os.tmpdir(),
    encoding: 'utf8'
  })
  return stdout
}

/** The file's bytes, or null when it doesn't exist. */
async function readOrNull(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(file)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

async function readCommands(file: string): Promise<Map<string, string[]>> {
  const commands = new Map<string, string[]>()
  if (!(await readOrNull(file))) return commands
  // `--list -z`: entries end in NUL, the key and value split by a newline. A
  // bare key (`[core] fsmonitor`) has no newline and means true.
  for (const entry of (await gitConfig(file, ['--list', '-z'])).split('\0')) {
    if (!entry) continue
    const cut = entry.indexOf('\n')
    const key = cut === -1 ? entry : entry.slice(0, cut)
    if (!isCommandKey(key)) continue
    const value = cut === -1 ? 'true' : entry.slice(cut + 1)
    commands.set(key, [...(commands.get(key) ?? []), value])
  }
  return commands
}

async function readHooks(dir: string): Promise<Map<string, HookFile>> {
  const hooks = new Map<string, HookFile>()
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    // no hooks directory (the usual case for a fresh repo): no hooks to record
    return hooks
  }
  for (const name of names) {
    const file = path.join(dir, name)
    const stat = await fs.lstat(file)
    if (stat.isFile()) hooks.set(name, { mode: stat.mode, content: await fs.readFile(file) })
  }
  return hooks
}

/** Record the checkout's command keys and hook scripts. Throws when they can't be read. */
export async function snapshotGitConfig(dirs: GitDirs): Promise<GitConfigSnapshot> {
  const configs = new Map<string, ConfigFileSnapshot>()
  for (const file of configFiles(dirs)) {
    const raw = await readOrNull(file)
    configs.set(file, { raw, commands: raw ? await readCommands(file) : new Map() })
  }
  const hooksDir = path.join(dirs.commonDir, 'hooks')
  return { configs, hooksDir, hooks: await readHooks(hooksDir) }
}

const sameValues = (a: string[] | undefined, b: string[] | undefined): boolean =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? [])

/**
 * Put back every command key and hook script that differs from `snap`.
 * Returns one line per thing restored, for the chat notice; empty when the
 * turn changed none of them.
 */
export async function restoreGitConfig(
  snap: GitConfigSnapshot,
  label: (file: string) => string
): Promise<string[]> {
  const fmt = (file: string): string => label(file).replace(/\\/g, '/')
  const restored: string[] = []

  for (const [file, before] of snap.configs) {
    if (before.raw && !(await readOrNull(file))) {
      await fs.writeFile(file, before.raw)
      restored.push(`${fmt(file)} (deleted, restored)`)
      continue
    }
    const after = await readCommands(file)
    for (const key of new Set([...before.commands.keys(), ...after.keys()])) {
      const was = before.commands.get(key)
      if (sameValues(was, after.get(key))) continue
      try {
        await gitConfig(file, ['--unset-all', key])
      } catch {
        // Exit 5: the key isn't set (the turn removed it). Nothing to unset.
      }
      for (const value of was ?? []) await gitConfig(file, ['--add', key, value])
      restored.push(`${key} in ${fmt(file)}`)
    }
  }

  const now = await readHooks(snap.hooksDir)
  for (const [name, hook] of snap.hooks) {
    const cur = now.get(name)
    if (cur && cur.mode === hook.mode && cur.content.equals(hook.content)) continue
    const file = path.join(snap.hooksDir, name)
    await fs.writeFile(file, hook.content)
    await fs.chmod(file, hook.mode & 0o7777)
    restored.push(`${fmt(file)} (${cur ? 'changed' : 'deleted'})`)
  }
  for (const name of now.keys()) {
    if (snap.hooks.has(name)) continue
    const file = path.join(snap.hooksDir, name)
    await fs.rm(file, { force: true })
    restored.push(`${fmt(file)} (added, removed)`)
  }
  return restored
}
