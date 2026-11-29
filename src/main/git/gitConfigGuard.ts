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

import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { GitDirs } from './gitDirs'

/**
 * Config keys git turns into a command it runs (git 2.56). git lists keys
 * with the section and the name lowercased and the subsection as written.
 */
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
function gitConfig(file: string, args: string[]): string {
  return execFileSync('git', ['config', '--file', file, ...args], {
    cwd: os.tmpdir(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

function readCommands(file: string): Map<string, string[]> {
  const commands = new Map<string, string[]>()
  if (!fs.existsSync(file)) return commands
  // `--list -z`: entries end in NUL, the key and value split by a newline. A
  // bare key (`[core] fsmonitor`) has no newline and means true.
  for (const entry of gitConfig(file, ['--list', '-z']).split('\0')) {
    if (!entry) continue
    const cut = entry.indexOf('\n')
    const key = cut === -1 ? entry : entry.slice(0, cut)
    if (!isCommandKey(key)) continue
    const value = cut === -1 ? 'true' : entry.slice(cut + 1)
    commands.set(key, [...(commands.get(key) ?? []), value])
  }
  return commands
}

function readHooks(dir: string): Map<string, HookFile> {
  const hooks = new Map<string, HookFile>()
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    // no hooks directory (the usual case for a fresh repo): no hooks to record
    return hooks
  }
  for (const name of names) {
    const file = path.join(dir, name)
    const stat = fs.lstatSync(file)
    if (stat.isFile()) hooks.set(name, { mode: stat.mode, content: fs.readFileSync(file) })
  }
  return hooks
}

/** Record the checkout's command keys and hook scripts. Throws when they can't be read. */
export function snapshotGitConfig(dirs: GitDirs): GitConfigSnapshot {
  const configs = new Map<string, ConfigFileSnapshot>()
  for (const file of configFiles(dirs)) {
    configs.set(file, {
      raw: fs.existsSync(file) ? fs.readFileSync(file) : null,
      commands: readCommands(file)
    })
  }
  const hooksDir = path.join(dirs.commonDir, 'hooks')
  return { configs, hooksDir, hooks: readHooks(hooksDir) }
}

const sameValues = (a: string[] | undefined, b: string[] | undefined): boolean =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? [])

/**
 * Put back every command key and hook script that differs from `snap`.
 * Returns one line per thing restored, for the chat notice; empty when the
 * turn changed none of them.
 */
export function restoreGitConfig(
  snap: GitConfigSnapshot,
  label: (file: string) => string
): string[] {
  const restored: string[] = []

  for (const [file, before] of snap.configs) {
    if (before.raw && !fs.existsSync(file)) {
      fs.writeFileSync(file, before.raw)
      restored.push(`${label(file)} (deleted, restored)`)
      continue
    }
    const after = readCommands(file)
    for (const key of new Set([...before.commands.keys(), ...after.keys()])) {
      const was = before.commands.get(key)
      if (sameValues(was, after.get(key))) continue
      try {
        gitConfig(file, ['--unset-all', key])
      } catch {
        // Exit 5: the key isn't set (the turn removed it). Nothing to unset.
      }
      for (const value of was ?? []) gitConfig(file, ['--add', key, value])
      restored.push(`${key} in ${label(file)}`)
    }
  }

  const now = readHooks(snap.hooksDir)
  for (const [name, hook] of snap.hooks) {
    const cur = now.get(name)
    if (cur && cur.mode === hook.mode && cur.content.equals(hook.content)) continue
    const file = path.join(snap.hooksDir, name)
    fs.writeFileSync(file, hook.content)
    fs.chmodSync(file, hook.mode & 0o7777)
    restored.push(`${label(file)} (${cur ? 'changed' : 'deleted'})`)
  }
  for (const name of now.keys()) {
    if (snap.hooks.has(name)) continue
    const file = path.join(snap.hooksDir, name)
    fs.rmSync(file, { force: true })
    restored.push(`${label(file)} (added, removed)`)
  }
  return restored
}
