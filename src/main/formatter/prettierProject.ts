// =============================================================================
// Prettier, the project's own — formats a file exactly as its CLI would.
// =============================================================================
// The project's installed Prettier is resolved from the file's own folder, so
// a file in another root, a worktree or a space formats by that project's
// rules: its version, config (overrides included), plugins, .editorconfig and
// .prettierignore. It runs in a worker thread, like Biome, so a slow or hung
// format never blocks the main thread; a hung one is terminated.
//
// A project with no Prettier installed falls back to the renderer's bundled
// standalone build, handed the nearest plain config file found walking up
// from the file (`nearestPrettierConfig`): JSON, YAML or package.json's
// `prettier` key. A JS config or a shared-config package name needs Prettier
// itself to load, so it's left out and Prettier's defaults apply.
//
// Node only (no `electron` import), so it's unit-testable.
// =============================================================================

import fs from 'fs'
import { createRequire } from 'module'
import path from 'path'
import { Worker } from 'worker_threads'
import yaml from 'js-yaml'

const nodeRequire = createRequire(__filename)

/** A format past this is taken as hung: the worker is terminated and restarted. */
const FORMAT_TIMEOUT_MS = 15_000

export type ProjectPrettierResult =
  | { ok: true; code: string }
  | { ok: false; error: string }
  /** No Prettier in the project: format with the bundled one and this config. */
  | { fallback: true; config: Record<string, unknown> | null }

/**
 * The project's Prettier, found as Node would from the file's folder: the
 * nearest ancestor with `node_modules/prettier` is the project root, whose
 * ignore files the CLI reads. Found by walking, not from the resolved entry:
 * that follows symlinks (pnpm, a linked install) out of the project.
 */
export function projectPrettier(filePath: string): { entry: string; root: string } | null {
  let dir = path.dirname(filePath)
  for (;;) {
    if (fs.existsSync(path.join(dir, 'node_modules', 'prettier', 'package.json'))) {
      try {
        return { entry: nodeRequire.resolve('prettier', { paths: [dir] }), root: dir }
      } catch {
        // the package.json exists but prettier does not resolve from here: no project Prettier
        return null
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** Format `source` as `filePath` with the project's Prettier, or say to fall back. */
export async function formatWithProjectPrettier(
  source: string,
  filePath: string
): Promise<ProjectPrettierResult> {
  const found = projectPrettier(filePath)
  if (!found) return { fallback: true, config: nearestPrettierConfig(filePath) }
  const { entry: prettierPath, root } = found
  // The CLI's default ignore files, read from the project root as it would.
  const ignorePaths = ['.gitignore', '.prettierignore']
    .map((name) => path.join(root, name))
    .filter((p) => fs.existsSync(p))
  return request({ prettierPath, filePath, source, ignorePaths })
}

const PRETTIER_CONFIG_FILES = [
  '.prettierrc',
  '.prettierrc.json',
  '.prettierrc.yaml',
  '.prettierrc.yml'
]

/**
 * The plain Prettier config nearest `filePath`, walking up; null when none is
 * found or the nearest needs Prettier to load. `overrides` is left out: the
 * standalone build can't match them to files.
 */
export function nearestPrettierConfig(filePath: string): Record<string, unknown> | null {
  let dir = path.dirname(filePath)
  for (;;) {
    // Prettier's own order: package.json's key, then the rc files.
    const pkg = path.join(dir, 'package.json')
    if (fs.existsSync(pkg)) {
      const field = (readYaml(pkg) as { prettier?: unknown } | null)?.prettier
      if (field !== undefined) return plainConfig(field)
    }
    for (const name of PRETTIER_CONFIG_FILES) {
      const file = path.join(dir, name)
      if (!fs.existsSync(file)) continue
      // `.prettierrc` is JSON or YAML; YAML reads JSON too.
      return plainConfig(readYaml(file))
    }
    // A JS, TOML or JSON5 config needs Prettier itself: its defaults apply.
    if (fs.readdirSync(dir).some((n) => /^(\.prettierrc\..+|prettier\.config\..+)$/.test(n))) {
      return null
    }
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function readYaml(file: string): unknown {
  try {
    return yaml.load(fs.readFileSync(file, 'utf-8'))
  } catch {
    // unreadable or malformed config file: treated as no config
    return null
  }
}

function plainConfig(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const rest = { ...(value as Record<string, unknown>) }
  delete rest.overrides
  delete rest.plugins
  return rest
}

// ── The worker ───────────────────────────────────────────────────────────────

interface FormatRequest {
  prettierPath: string
  filePath: string
  source: string
  ignorePaths: string[]
}

const WORKER_CODE = `
const { parentPort } = require('worker_threads');
const loaded = new Map();
parentPort.on('message', async ({ id, prettierPath, filePath, source, ignorePaths }) => {
  try {
    let prettier = loaded.get(prettierPath);
    if (!prettier) {
      prettier = require(prettierPath);
      loaded.set(prettierPath, prettier);
    }
    const major = Number(String(prettier.version || '3').split('.')[0]);
    const info = await prettier.getFileInfo(filePath, {
      ignorePath: major >= 3 ? ignorePaths : ignorePaths[ignorePaths.length - 1],
      resolveConfig: true
    });
    if (info.ignored) return parentPort.postMessage({ id, ok: true, code: source });
    if (!info.inferredParser) {
      return parentPort.postMessage({ id, ok: false, error: 'Prettier has no parser for this file.' });
    }
    const options = (await prettier.resolveConfig(filePath, { editorconfig: true })) || {};
    const code = await prettier.format(source, { ...options, filepath: filePath });
    parentPort.postMessage({ id, ok: true, code });
  } catch (err) {
    // surfaced: posted back to the caller as ok:false with the error text
    parentPort.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
});
`

let worker: Worker | null = null
let nextId = 0
const pending = new Map<
  number,
  { resolve: (r: ProjectPrettierResult) => void; timer: ReturnType<typeof setTimeout> }
>()

function settleAll(error: string): void {
  for (const [id, p] of pending) {
    clearTimeout(p.timer)
    p.resolve({ ok: false, error })
    pending.delete(id)
  }
}

function getWorker(): Worker {
  if (worker) return worker
  const w = new Worker(WORKER_CODE, { eval: true })
  w.unref()
  w.on('message', (msg: { id: number; ok: boolean; code?: string; error?: string }) => {
    const p = pending.get(msg.id)
    if (!p) return
    clearTimeout(p.timer)
    pending.delete(msg.id)
    p.resolve(msg.ok ? { ok: true, code: msg.code ?? '' } : { ok: false, error: msg.error ?? '' })
  })
  const reset = (error: string): void => {
    if (worker === w) worker = null
    settleAll(error)
  }
  w.on('error', (err) => reset(`Prettier worker crashed: ${err.message}`))
  w.on('exit', () => reset('Prettier worker exited.'))
  worker = w
  return w
}

function request(req: FormatRequest): Promise<ProjectPrettierResult> {
  return new Promise((resolve) => {
    const id = ++nextId
    const w = getWorker()
    const timer = setTimeout(() => {
      // A hung format takes the worker with it; the next request starts a fresh one.
      if (worker === w) worker = null
      void w.terminate()
      settleAll(`Prettier took longer than ${FORMAT_TIMEOUT_MS / 1000} s.`)
    }, FORMAT_TIMEOUT_MS)
    pending.set(id, { resolve, timer })
    w.postMessage({ id, ...req })
  })
}

/** Stop the worker (app quit, tests). */
export function disposePrettierWorker(): void {
  const w = worker
  worker = null
  settleAll('Prettier worker stopped.')
  void w?.terminate()
}
