// =============================================================================
// ArtifactRefineService — "Refine with…" cross-model regeneration (WS14-11).
// =============================================================================
// Hands an existing artifact to any configured model for a revision, whatever
// agent happens to be driving chat. This is a CALLER, not new infrastructure:
// dispatch goes through the Ouro `ExecutorRegistry`, so Local CLI / delegate /
// Claude cloud / Codex cloud are all reachable on the one run path.
//
// Transport is a file, not the model's prose: the run stages a path under
// `.kleron/tmp/`, asks the model to write the complete revised document there,
// and ingests that file through `ArtifactStoreService.addVersion` — the same
// append-only call an agent's own `kleron_create_artifact` makes, so the
// version switcher and the diff work unchanged. A model that answers in text
// instead of writing the file still lands, via a fenced-block fallback.
//
// Nothing touches the store until a run reaches `done`: a failed, cancelled or
// empty run leaves the artifact exactly as it was.
//
// Electron-free (deps are injected, production defaults lazily required) so it
// is unit-testable in a node environment — see [[vitest-no-electron-stub]].
// =============================================================================

import fs from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import { KLERON_DIR } from '../../../shared/kanban'
import {
  ARTIFACT_OPEN_CHANNEL,
  ARTIFACT_REFINE_CHANNEL,
  ARTIFACT_TYPE_INFO,
  type ArtifactIngestInput,
  type ArtifactIngestResult,
  type ArtifactMeta,
  type ArtifactRefineRequest,
  type ArtifactRefineRun,
  type ArtifactType,
  type ArtifactVersion,
  type ArtifactVersionContent,
  type ArtifactVersionRef
} from '../../../shared/artifacts'
import type { ExecHandle, ExecStatus, Executor } from '../../../shared/loop'

/** The slice of ArtifactStoreService a refinement needs. */
export interface ArtifactRefineStore {
  get(id: string): ArtifactMeta | null
  resolveVersion(meta: ArtifactMeta, ref: ArtifactVersionRef): ArtifactVersion | null
  readVersion(id: string, ref?: ArtifactVersionRef): ArtifactVersionContent | null
  addVersion(id: string, input: Omit<ArtifactIngestInput, 'id'>): ArtifactIngestResult
}

export interface ArtifactRefineDeps {
  store?: ArtifactRefineStore
  /** Resolve an ExecutorRegistry id; null when nothing is registered under it. */
  resolveExecutor?: (id: string) => Executor | null
  broadcast?: (channel: string, ...args: unknown[]) => void
  resolveRoot?: () => string | null
  now?: () => Date
  mintId?: () => string
  /** Poll cadence for executors that dispatch asynchronously (the cloud pair). */
  pollIntervalMs?: number
  /** Wall-clock ceiling for one run. */
  timeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

/** Staging directory for the file a refinement writes, relative to the project. */
const STAGING_DIR = 'tmp'

const DEFAULT_POLL_MS = 2_000
const DEFAULT_TIMEOUT_MS = 30 * 60_000

/**
 * Inline-source ceiling. Past this the prompt names the file instead of pasting
 * it — a megabyte of markup in a prompt is a context blowout on the small
 * models this feature exists to reach.
 */
const MAX_INLINE_SOURCE = 200_000

/** Fence-free delimiter: html and markdown artifacts contain fences of their own. */
const SOURCE_OPEN = '<<<ARTIFACT_SOURCE'
const SOURCE_CLOSE = 'ARTIFACT_SOURCE>>>'

const TYPE_GUIDANCE: Record<ArtifactType, string> = {
  html: 'a single self-contained HTML page — inline the CSS and JS, and only reference external resources from a CDN the artifact network allowlist already permits',
  svg: 'one standalone, valid <svg> document',
  markdown: 'a Markdown document',
  mermaid: 'one Mermaid diagram definition — the diagram source only, no surrounding prose'
}

interface RunState {
  run: ArtifactRefineRun
  abort: AbortController
  /** Set once dispatch returns, so cancel can reach the executor. */
  handle?: ExecHandle
  executor: Executor
}

export class ArtifactRefineService {
  private readonly deps: ArtifactRefineDeps
  private readonly runs = new Map<string, RunState>()
  /** artifactId → runId. One refinement per artifact at a time. */
  private readonly active = new Map<string, string>()

  constructor(deps: ArtifactRefineDeps = {}) {
    this.deps = deps
  }

  // ── Dependencies (lazy so vitest can import without electron) ──────────────

  private get store(): ArtifactRefineStore {
    if (this.deps.store) return this.deps.store
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('./ArtifactStoreService').artifactStoreService as ArtifactRefineStore
  }

  private resolveExecutor(id: string): Executor | null {
    if (this.deps.resolveExecutor) return this.deps.resolveExecutor(id)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getExecutorRegistry } = require('../loop/ouroRuntimeHost') as {
      getExecutorRegistry: () => { tryResolve: (id: string) => Executor | null }
    }
    return getExecutorRegistry().tryResolve(id)
  }

  private emit(channel: string, ...args: unknown[]): void {
    if (this.deps.broadcast) {
      this.deps.broadcast(channel, ...args)
      return
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { broadcast } = require('../windowBroadcast') as {
      broadcast: (channel: string, ...args: unknown[]) => void
    }
    broadcast(channel, ...args)
  }

  private root(): string {
    const resolve =
      this.deps.resolveRoot ??
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require('../projectState') as { getCurrentProjectPath: () => string | null })
        .getCurrentProjectPath
    const root = resolve()
    if (!root) throw new Error('No project is open in Kleron.')
    return root
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  private mintId(): string {
    return this.deps.mintId?.() ?? ulid().toLowerCase()
  }

  private sleep(ms: number): Promise<void> {
    if (this.deps.sleep) return this.deps.sleep(ms)
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  // ── Public surface ─────────────────────────────────────────────────────────

  /** The run in flight for an artifact, if any. Survives a panel re-open. */
  activeRun(artifactId: string): ArtifactRefineRun | null {
    const runId = this.active.get(artifactId)
    return runId ? (this.runs.get(runId)?.run ?? null) : null
  }

  /**
   * Dispatch a refinement. Returns as soon as the run is accepted — every later
   * transition arrives on {@link ARTIFACT_REFINE_CHANNEL}. Throws on anything
   * that means the run never started, so the caller can say so in place.
   */
  start(request: ArtifactRefineRequest): ArtifactRefineRun {
    const instruction = request?.instruction?.trim()
    if (!instruction) throw new Error('Say what to change before refining.')

    const artifactId = request.artifactId?.trim()
    if (!artifactId) throw new Error('No artifact to refine.')

    if (this.active.has(artifactId)) {
      throw new Error('This artifact is already being refined.')
    }

    const meta = this.store.get(artifactId)
    if (!meta) throw new Error(`Artifact "${artifactId}" no longer exists.`)

    const from = this.store.resolveVersion(meta, request.version ?? 'latest')
    if (!from) throw new Error(`Artifact "${meta.title}" has no version to refine.`)

    const source = this.store.readVersion(artifactId, from.version)
    if (!source) throw new Error(`Version v${from.version} is missing from the store.`)

    const executorId = request.executorId?.trim()
    if (!executorId) throw new Error('Pick a model to refine with.')
    const executor = this.resolveExecutor(executorId)
    if (!executor) throw new Error(`Unknown executor: ${executorId}`)

    const agentId = request.agentId?.trim() || undefined
    const run: ArtifactRefineRun = {
      runId: `refine-${this.mintId()}`,
      artifactId,
      status: 'running',
      executorId,
      target: agentId || executorId,
      instruction,
      fromVersion: from.version,
      startedAt: this.now().toISOString()
    }

    const state: RunState = { run, abort: new AbortController(), executor }
    this.runs.set(run.runId, state)
    this.active.set(artifactId, run.runId)
    this.emit(ARTIFACT_REFINE_CHANNEL, { ...run })

    void this.execute(state, meta, source, agentId)
    return { ...run }
  }

  /**
   * Stop a run. The artifact is untouched either way — a cancelled run never
   * reaches the ingest, and its staged file is deleted.
   */
  cancel(runId: string): boolean {
    const state = this.runs.get(runId)
    if (!state || state.run.status !== 'running') return false
    state.abort.abort()
    if (state.handle) void state.executor.cancel(state.handle).catch(() => {})
    return true
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private async execute(
    state: RunState,
    meta: ArtifactMeta,
    source: ArtifactVersionContent,
    agentId: string | undefined
  ): Promise<void> {
    const { run } = state
    const ext = ARTIFACT_TYPE_INFO[meta.type].ext
    let staged: { abs: string; relative: string } | null = null

    try {
      const root = this.root()
      staged = this.stagingPath(root, run.runId, ext)
      ensureStagingDir(path.dirname(staged.abs))

      const prompt = buildRefinePrompt({
        meta,
        version: source.version,
        source: source.content,
        sourcePath: posix(path.join(KLERON_DIR, 'artifacts', meta.id, `v${source.version}.${ext}`)),
        instruction: run.instruction,
        outputPath: staged.relative
      })

      const handle = await state.executor.dispatch({
        runId: run.runId,
        nodeId: 'artifact-refine',
        iteration: 1,
        prompt,
        agentId,
        context: { cwd: root, artifactId: meta.id },
        signal: state.abort.signal
      })
      state.handle = handle

      const status = await this.settle(state, handle)

      if (status.status === 'cancelled' || state.abort.signal.aborted) {
        this.finish(run, { status: 'cancelled', error: status.error ?? 'Cancelled' })
        return
      }
      if (status.status !== 'done') {
        this.finish(run, {
          status: 'failed',
          error: status.error || `Refinement ${status.status} without producing a revision.`
        })
        return
      }

      const body = this.collectResult(staged.abs, status, meta.type)
      if (!body) {
        this.finish(run, {
          status: 'failed',
          error: `${run.target} finished without writing a revised artifact.`
        })
        return
      }

      fs.writeFileSync(staged.abs, body)
      const result = this.store.addVersion(meta.id, {
        type: meta.type,
        title: meta.title,
        path: staged.abs
      })

      this.finish(run, {
        status: 'done',
        version: result.version,
        ...(result.changed ? {} : { unchanged: true })
      })

      if (result.changed) {
        this.emit(ARTIFACT_OPEN_CHANNEL, {
          id: result.id,
          type: result.meta.type,
          title: result.meta.title,
          version: result.version
        })
      }
    } catch (err) {
      this.finish(run, {
        status: state.abort.signal.aborted ? 'cancelled' : 'failed',
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      if (staged) {
        try {
          fs.rmSync(staged.abs, { force: true })
        } catch {
          // best-effort — a leftover staging file is inert
        }
      }
    }
  }

  /**
   * Poll to a terminal status. Local executors already return from `dispatch`
   * with the turn finished, so this is normally one call; the cloud pair hands
   * back a `pending` handle and is polled until it lands.
   */
  private async settle(state: RunState, handle: ExecHandle): Promise<ExecStatus> {
    const interval = this.deps.pollIntervalMs ?? DEFAULT_POLL_MS
    const deadline = Date.now() + (this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS)

    let status = await state.executor.poll(handle)
    while (status.status === 'pending' || status.status === 'running') {
      if (state.abort.signal.aborted) {
        await state.executor.cancel(handle).catch(() => {})
        return { handleId: handle.id, status: 'cancelled', error: 'Cancelled' }
      }
      if (Date.now() > deadline) {
        await state.executor.cancel(handle).catch(() => {})
        return { handleId: handle.id, status: 'failed', error: 'Refinement timed out.' }
      }
      await this.sleep(interval)
      status = await state.executor.poll(handle)
    }
    return status
  }

  /**
   * The revised document: the staged file when the model wrote one, else a
   * fenced block out of its reply. The fallback is what keeps a model that
   * cannot (or would not) use a write tool from being a dead end.
   */
  private collectResult(stagedPath: string, status: ExecStatus, type: ArtifactType): string | null {
    try {
      const written = fs.readFileSync(stagedPath, 'utf8')
      if (written.trim()) return written
    } catch {
      // not written — fall through to the reply
    }
    return extractArtifactBody(status.output, type)
  }

  private stagingPath(root: string, runId: string, ext: string): { abs: string; relative: string } {
    const relative = posix(path.join(KLERON_DIR, STAGING_DIR, `${runId}.${ext}`))
    return { abs: path.join(root, relative), relative }
  }

  /** Terminal transition — idempotent, so a throw after the fact cannot re-emit. */
  private finish(
    run: ArtifactRefineRun,
    patch: Partial<ArtifactRefineRun> & { status: ArtifactRefineRun['status'] }
  ): void {
    if (run.status !== 'running') return
    Object.assign(run, patch, { endedAt: this.now().toISOString() })
    this.active.delete(run.artifactId)
    this.runs.delete(run.runId)
    this.emit(ARTIFACT_REFINE_CHANNEL, { ...run })
  }
}

// ── Module helpers ───────────────────────────────────────────────────────────

/**
 * The one-shot prompt. Deliberately prescriptive about the shape of the answer:
 * a whole document written to one path, because a diff or a partial page cannot
 * become a version, and the delegates this reaches are small models.
 */
export function buildRefinePrompt(input: {
  meta: ArtifactMeta
  version: number
  source: string
  sourcePath: string
  instruction: string
  outputPath: string
}): string {
  const { meta, version, source, sourcePath, instruction, outputPath } = input
  const inline = source.length <= MAX_INLINE_SOURCE

  return [
    `Revise an existing Kleron artifact — a self-contained document the user is looking at right now.`,
    '',
    `Title: ${meta.title}`,
    `Type: ${meta.type} — ${TYPE_GUIDANCE[meta.type]}`,
    `Current revision: v${version} (${sourcePath})`,
    '',
    'The user asked for:',
    instruction,
    '',
    inline
      ? `Current v${version} source, between the markers:\n${SOURCE_OPEN}\n${source}\n${SOURCE_CLOSE}`
      : `The v${version} source is too large to paste — read it from ${sourcePath}.`,
    '',
    `Write the COMPLETE revised document to this file, overwriting it:`,
    `  ${outputPath}`,
    '',
    'Rules:',
    `- Write the whole document, not a patch. It replaces v${version} wholesale, so anything you leave out is gone.`,
    `- Keep it a valid ${meta.type} artifact. No Markdown code fences around the file contents.`,
    '- Change only what was asked for; preserve the rest of the document as it is.',
    `- Do not edit any other file, and do not publish the artifact yourself — Kleron ingests ${outputPath} as v${version + 1} once you are done.`,
    '- Then reply with one sentence describing what you changed.'
  ].join('\n')
}

/**
 * Salvage a document out of a model's reply when it answered in text instead of
 * writing the file. Only unambiguous shapes are accepted — a fenced block, or a
 * bare `<svg>` element — because guessing wrong would append a version made of
 * the model's commentary.
 */
export function extractArtifactBody(output: string | undefined, type: ArtifactType): string | null {
  const text = output?.trim()
  if (!text) return null

  const fences = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)]
    .map((m) => m[1].trim())
    .filter(Boolean)
  if (fences.length > 0) {
    return fences.reduce((longest, block) => (block.length > longest.length ? block : longest))
  }

  if (type === 'svg') {
    const svg = /<svg[\s\S]*<\/svg>/i.exec(text)
    if (svg) return svg[0]
  }

  return null
}

/**
 * `.kleron/` is git-tracked, so the staging directory gets an ignore file on
 * first use — a run killed mid-flight should not leave the user's `git status`
 * dirty.
 */
function ensureStagingDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true })
  const ignore = path.join(dir, '.gitignore')
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n')
}

/** Prompts name files POSIX-style whatever the host platform is. */
function posix(p: string): string {
  return p.split(path.sep).join('/')
}

/** Shared singleton bound to the currently-open project. */
export const artifactRefineService = new ArtifactRefineService()
