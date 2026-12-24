// Turns each server into an absolute path. JS servers run via `process.execPath` with
// `ELECTRON_RUN_AS_NODE`, not a `node` on PATH, since a packaged Kleron cannot assume Node is
// installed. No `electron` import: every entry point takes its search roots as arguments.

import fs from 'fs'
import os from 'os'
import path from 'path'
import { resolveWindowsExecutable, resolvePosixExecutable } from '../../platform'

export interface NodeRuntime {
  command: string
  env: Record<string, string>
}

export function nodeRuntime(execPath: string = process.execPath): NodeRuntime {
  return { command: execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
}

/**
 * The `app.asar.unpacked` twin of a path inside `app.asar`, or the path unchanged. Servers are
 * spawned as separate processes, which cannot read inside an asar; only Electron's patched `fs`
 * can. `electron-builder.yml` unpacks the server packages for that reason.
 */
export function unpackedPath(target: string): string {
  return target.replace(/([\\/])app\.asar\1/, '$1app.asar.unpacked$1')
}

/** The first candidate that exists on disk, or null. */
export function firstExisting(candidates: readonly string[]): string | null {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  return null
}

/**
 * Every `node_modules` directory at or above `startDir`, nearest first, each
 * followed by its unpacked twin where one applies.
 */
export function nodeModulesRoots(startDir: string): string[] {
  const roots: string[] = []
  let current = path.resolve(startDir)

  for (;;) {
    const modules = path.join(current, 'node_modules')
    roots.push(modules)
    const unpacked = unpackedPath(modules)
    if (unpacked !== modules) roots.push(unpacked)

    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }

  return roots
}

/** Absolute path to `<pkg>/<relative>` in the nearest `node_modules`, or null. */
export function resolvePackageFile(pkg: string, relative: string, startDir: string): string | null {
  return firstExisting(nodeModulesRoots(startDir).map((root) => path.join(root, pkg, relative)))
}

/** Absolute path to the `<pkg>` directory in the nearest `node_modules`, or null. */
export function resolvePackageDir(pkg: string, startDir: string): string | null {
  const manifest = resolvePackageFile(pkg, 'package.json', startDir)
  return manifest ? path.dirname(manifest) : null
}

/**
 * Returns the `typescript/lib` directory nearest `startDir`, walking up because a monorepo package
 * hoists `typescript` to the repository root. Checks for `typescript.js`, the file both servers
 * load; `@vue/language-server` requires it out of the `--tsdk` directory by name.
 */
export function findTypescriptLib(startDir: string): string | null {
  const entry = firstExisting(
    nodeModulesRoots(startDir).map((root) => path.join(root, 'typescript', 'lib', 'typescript.js'))
  )
  return entry ? path.dirname(entry) : null
}

/**
 * Candidate absolute paths for `name`, searching `extraDirs` before `PATH`.
 *
 * On Windows a bare name is not executable on its own, so each directory is
 * crossed with `PATHEXT`; elsewhere the name is used as-is.
 */
export function executableCandidates(
  name: string,
  extraDirs: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string[] {
  const extensions =
    platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean) : ['']
  // The delimiter and separator follow the *target* platform, not the host's:
  // `C:\bin` split on a colon is two directories that do not exist.
  const target = platform === 'win32' ? path.win32 : path.posix
  const dirs = [...extraDirs, ...(env.PATH ?? '').split(target.delimiter)]

  const candidates: string[] = []
  for (const dir of dirs) {
    if (!dir) continue
    for (const extension of extensions) candidates.push(target.join(dir, name + extension))
  }
  return candidates
}

/**
 * Finds `name` in `extraDirs`, then `PATH`, via the platform resolvers: PATHEXT on win32, the
 * execute bit on POSIX. PATH is split with the host's rules because the resolvers serve the
 * running app; `executableCandidates` handles other platforms.
 */
export function findExecutable(
  name: string,
  extraDirs: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string | null {
  const options = {
    extraDirs: [...extraDirs],
    pathEnv: env.PATH,
    pathExt: env.PATHEXT,
    noCache: true
  }
  return platform === 'win32'
    ? resolveWindowsExecutable(name, options)
    : resolvePosixExecutable(name, options)
}

/**
 * `rustup component add rust-analyzer` installs a shim into `~/.cargo/bin`, which is on PATH for a
 * shell that sourced the cargo env but not for a GUI app launched from a desktop entry. Toolchain
 * bins are searched too, since a toolchain-scoped install never reaches `~/.cargo/bin`.
 */
export function rustAnalyzerSearchDirs(home: string = os.homedir()): string[] {
  const dirs = [path.join(home, '.cargo', 'bin')]
  const toolchains = path.join(home, '.rustup', 'toolchains')

  try {
    for (const entry of fs.readdirSync(toolchains)) {
      dirs.push(path.join(toolchains, entry, 'bin'))
    }
  } catch {
    // No rustup on this machine; `~/.cargo/bin` and PATH are the whole search.
  }

  return dirs
}
