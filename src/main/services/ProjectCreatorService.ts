/**
 * Unified project creation pipeline (Spec HB21, HB22).
 * Shared by the Hub "New project" IPC handler and `kleron_create_project`.
 * Electron-free so Vitest can drive every step against real temp folders and SQLite DBs.
 */
import { randomUUID } from 'crypto'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import type {
  BlueprintDefinition,
  BlueprintId,
  BlueprintLayoutPreset
} from '../../shared/blueprints'
import { serializeError } from '../../shared/diagnostics'
import type { KanbanBoardStorage } from '../../shared/kanban'
import {
  slugifyProjectName,
  type ProjectCreateInput,
  type ProjectCreateResult,
  type ProjectOpenConfirmedPayload,
  type ProjectOpenRequestPayload
} from '../../shared/projectCreate'
import type { SpaceEntry, SpaceId } from '../../shared/spaces'
import { recordDiagnostic } from '../diagnostics/record'
import { createGit } from '../git/gitService'
import { BlueprintService } from './BlueprintService'
import { atomicWriteFile } from './fileOps'
import { KanbanService } from './KanbanService'
import { WikiService } from './WikiService'

const DEFAULT_OPEN_CONFIRM_TIMEOUT_MS = 15_000
const INITIAL_COMMIT_MESSAGE = 'chore: initial project setup'

export interface ProjectCreatorDeps {
  blueprintService: BlueprintService
  /** Home directory used for default `~/Projects/<slug>` and `~/` expansion. */
  homeDir?: () => string
  /** Board storage policy for newly created projects (`'tracked'` | `'local'`). */
  defaultBoardStorage?: () => KanbanBoardStorage
  /** Persist the space in `spaceRegistry` and return its entry (with stable `id`). */
  registerSpace?: (input: {
    name: string
    path: string
    blueprintId: BlueprintId
    recommendedPreset: BlueprintLayoutPreset
  }) => SpaceEntry | Promise<SpaceEntry>
  /** Move a live Hub conversation into the newly created Space's SQLite DB. */
  migrateChat?: (input: {
    conversationId: string
    targetProjectPath: string
    handoffNote: string
  }) => Promise<{ moved: boolean; error?: string }>
  /** Broadcast `kleron:open-project` to the renderer window. */
  emitOpenProject?: (payload: ProjectOpenRequestPayload) => void
  /** Timeout (ms) waiting for `project:open-confirmed` from the renderer. */
  openConfirmTimeoutMs?: number
  /** Correlation ID generator for open confirmation requests. */
  newRequestId?: () => string
}

interface PendingOpen {
  resolve: (ack: ProjectOpenConfirmedPayload) => void
  timer: ReturnType<typeof setTimeout>
}

function expandHome(rawPath: string, home: string): string {
  if (rawPath === '~') return home
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(home, rawPath.slice(2))
  }
  return rawPath
}

function composeAgentsMd(name: string, blueprint: BlueprintDefinition, notes?: string): string {
  const base = blueprint.agentsMd.trim()
  let body: string
  if (/^#\s+AGENTS\.md\b/i.test(base)) {
    body = base.replace(/^#\s+AGENTS\.md\b[^\n]*/i, `# AGENTS.md — ${name}`)
  } else if (base) {
    body = `# AGENTS.md — ${name}\n\n${base}`
  } else {
    body = `# AGENTS.md — ${name}`
  }

  const sections: string[] = [body]
  if (blueprint.setupPlaybook.trim()) {
    sections.push(`## Blueprint (${blueprint.name})\n${blueprint.setupPlaybook.trim()}`)
  }
  if (notes?.trim()) {
    sections.push(`## Project Notes\n${notes.trim()}`)
  }
  return sections.join('\n\n') + '\n'
}

function composeWikiIndex(
  name: string,
  blueprint: BlueprintDefinition,
  seededSlugs: readonly { slug: string; title: string }[],
  notes?: string
): string {
  const lines: string[] = [
    `# ${name}`,
    '',
    `Created with the **${blueprint.name}** Blueprint (${blueprint.recommendedPreset} preset).`
  ]
  if (notes?.trim()) {
    lines.push('', '## Notes', '', notes.trim())
  }
  if (seededSlugs.length > 0) {
    lines.push('', '## Starter Docs', '')
    for (const doc of seededSlugs) {
      lines.push(`- [[${doc.slug}|${doc.title}]]`)
    }
  }
  return lines.join('\n') + '\n'
}

export class ProjectCreatorService {
  private readonly pendingOpen = new Map<string, PendingOpen>()

  constructor(private readonly deps: ProjectCreatorDeps) {}

  /** Resolve a pending renderer confirmation for `kleron:open-project`. */
  confirmProjectOpen(payload: ProjectOpenConfirmedPayload): boolean {
    const entry = this.pendingOpen.get(payload.requestId)
    if (!entry) return false
    clearTimeout(entry.timer)
    this.pendingOpen.delete(payload.requestId)
    entry.resolve(payload)
    return true
  }

  /** Resolve target folder path for a create request without mutating disk. */
  async resolveTargetPath(
    input: ProjectCreateInput
  ): Promise<{ ok: true; targetPath: string } | { ok: false; error: string }> {
    const name = input.name.trim()
    if (!name) return { ok: false, error: 'A project name is required.' }

    const home = this.deps.homeDir?.() ?? os.homedir()

    if (input.path?.trim()) {
      const expanded = path.resolve(expandHome(input.path.trim(), home))
      if (expanded === path.parse(expanded).root) {
        return { ok: false, error: 'Cannot create a project directly at the filesystem root.' }
      }
      return { ok: true, targetPath: expanded }
    }

    if (input.parentPath?.trim()) {
      if (/[/\\]/.test(name) || name === '.' || name === '..') {
        return {
          ok: false,
          error: 'Project name must be a plain folder name (no path separators).'
        }
      }
      const expandedParent = path.resolve(expandHome(input.parentPath.trim(), home))
      let realParent: string
      try {
        realParent = await fs.realpath(expandedParent)
        const stat = await fs.stat(realParent)
        if (!stat.isDirectory()) {
          return { ok: false, error: `Parent path "${input.parentPath}" is not a directory.` }
        }
      } catch {
        return { ok: false, error: `Parent directory does not exist: "${input.parentPath}".` }
      }
      return { ok: true, targetPath: path.join(realParent, name) }
    }

    const slug = slugifyProjectName(name)
    return { ok: true, targetPath: path.join(home, 'Projects', slug) }
  }

  async createProject(input: ProjectCreateInput): Promise<ProjectCreateResult> {
    const name = input.name.trim()
    const requestedBlueprintId = input.blueprintId?.trim() || 'blank'
    const fallbackResult = (
      error: string,
      opts?: Partial<ProjectCreateResult>
    ): ProjectCreateResult => ({
      ok: false,
      created: false,
      path: opts?.path ?? '',
      name,
      blueprintId: opts?.blueprintId ?? requestedBlueprintId,
      recommendedPreset: opts?.recommendedPreset ?? 'Standard',
      recommendedPanels: opts?.recommendedPanels ?? ['Explorer', 'Editor'],
      ...opts,
      error
    })

    const resolved = await this.resolveTargetPath(input)
    if (!resolved.ok) return fallbackResult(resolved.error)
    const targetPath = resolved.targetPath

    // Step 1: Guard against clobbering an existing file or non-empty directory.
    try {
      const stat = await fs.stat(targetPath)
      if (!stat.isDirectory()) {
        return fallbackResult(`"${targetPath}" already exists and is not a directory.`, {
          path: targetPath
        })
      }
      const entries = await fs.readdir(targetPath)
      if (entries.length > 0) {
        return fallbackResult(`A non-empty folder already exists at "${targetPath}".`, {
          path: targetPath
        })
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        return fallbackResult(
          `Could not inspect target folder "${targetPath}": ${err instanceof Error ? err.message : String(err)}`,
          { path: targetPath }
        )
      }
    }

    // Step 2: Resolve Blueprint before touching disk so invalid lookups never leave half-created folders.
    const blueprint =
      (await this.deps.blueprintService.getBlueprint(requestedBlueprintId)) ??
      (await this.deps.blueprintService.getBlueprint('blank'))
    if (!blueprint) {
      return fallbackResult(`Blueprint "${requestedBlueprintId}" could not be loaded.`, {
        path: targetPath
      })
    }

    // Step 3: Create directory, `git init`, seed Blueprint files + `.kleron/` wiki & kanban.
    try {
      await fs.mkdir(targetPath, { recursive: true })
      const git = createGit(targetPath)
      await git.init()

      if (blueprint.gitignore.trim()) {
        const content = blueprint.gitignore.endsWith('\n')
          ? blueprint.gitignore
          : `${blueprint.gitignore}\n`
        await atomicWriteFile(path.join(targetPath, '.gitignore'), content)
      }

      await atomicWriteFile(
        path.join(targetPath, 'AGENTS.md'),
        composeAgentsMd(name, blueprint, input.notes)
      )

      const wiki = new WikiService(() => targetPath)
      await wiki.init()
      const seededSlugs: { slug: string; title: string }[] = []
      const seenSlugs = new Set<string>()
      for (const seed of blueprint.wikiSeed) {
        if (seenSlugs.has(seed.slug)) continue
        seenSlugs.add(seed.slug)
        await wiki.create({ name: seed.slug, title: seed.title, body: seed.content })
        seededSlugs.push({ slug: seed.slug, title: seed.title })
      }
      if (!seenSlugs.has('index')) {
        await wiki.create({
          name: 'index',
          title: `${name} — Overview`,
          body: composeWikiIndex(name, blueprint, seededSlugs, input.notes)
        })
      }

      const kanban = new KanbanService(() => targetPath)
      const board = await kanban.init({
        storage: this.deps.defaultBoardStorage?.() ?? 'tracked'
      })
      const validColumns = new Set(board.columns.map((c) => c.id))
      for (const card of blueprint.kanbanSeed) {
        const status = card.status && validColumns.has(card.status) ? card.status : 'todo'
        await kanban.createCard({
          title: card.title,
          status,
          ...(card.labels ? { labels: card.labels } : {})
        })
      }

      // Step 4: Initial git commit AFTER seeding so worktree dispatches immediately have
      // AGENTS.md, .gitignore, and .kleron/ on HEAD.
      await git.add(['-A'])
      const [nameCfg, emailCfg, status] = await Promise.all([
        git.getConfig('user.name').catch(() => ({ value: null })),
        git.getConfig('user.email').catch(() => ({ value: null })),
        git.status()
      ])
      const commitArgs: string[] = []
      if (!nameCfg.value?.trim()) commitArgs.push('-c', 'user.name=Kleron')
      if (!emailCfg.value?.trim()) commitArgs.push('-c', 'user.email=kleron@local')
      commitArgs.push('commit', '-m', INITIAL_COMMIT_MESSAGE)
      if (status.staged.length === 0) commitArgs.push('--allow-empty')
      await git.raw(commitArgs)
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'project:create',
        msg: 'project scaffolding or initial commit failed',
        data: { path: targetPath, blueprintId: blueprint.id, error: serializeError(err) }
      })
      return fallbackResult(
        `Failed to create project: ${err instanceof Error ? err.message : String(err)}`,
        {
          path: targetPath,
          blueprintId: blueprint.id,
          recommendedPreset: blueprint.recommendedPreset,
          recommendedPanels: [...blueprint.recommendedPanels]
        }
      )
    }

    // Step 5: Register Space in spaceRegistry.
    let spaceId: SpaceId | undefined
    if (this.deps.registerSpace) {
      try {
        const entry = await this.deps.registerSpace({
          name,
          path: targetPath,
          blueprintId: blueprint.id,
          recommendedPreset: blueprint.recommendedPreset
        })
        spaceId = entry.id
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'project:create',
          msg: 'failed to register newly created space in registry',
          data: { path: targetPath, error: serializeError(err) }
        })
      }
    }

    // Step 6: Optional live Hub-to-Space chat move.
    let movedChatId: string | undefined
    let handoffNote: string | undefined
    const moveChatId = input.moveChatId?.trim()
    if (moveChatId && this.deps.migrateChat) {
      const note = `Moved live chat from Hub · ${targetPath} ready`
      try {
        const migrated = await this.deps.migrateChat({
          conversationId: moveChatId,
          targetProjectPath: targetPath,
          handoffNote: note
        })
        if (migrated.moved) {
          movedChatId = moveChatId
          handoffNote = note
        } else if (migrated.error) {
          recordDiagnostic({
            level: 'warn',
            tag: 'project:create',
            msg: 'live Hub chat move did not migrate conversation',
            data: { conversationId: moveChatId, path: targetPath, error: migrated.error }
          })
        }
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'project:create',
          msg: 'live Hub chat migration threw',
          data: { conversationId: moveChatId, path: targetPath, error: serializeError(err) }
        })
      }
    }

    const basePayload = {
      path: targetPath,
      name,
      spaceId,
      blueprintId: blueprint.id,
      recommendedPreset: blueprint.recommendedPreset,
      recommendedPanels: [...blueprint.recommendedPanels],
      ...(movedChatId ? { movedChatId, handoffNote } : {})
    }

    // Step 7: Emit correlated open request and await renderer confirmation.
    if (!this.deps.emitOpenProject) {
      return { ok: true, created: true, opened: false, ...basePayload }
    }

    const requestId = this.deps.newRequestId?.() ?? randomUUID()
    const timeoutMs = this.deps.openConfirmTimeoutMs ?? DEFAULT_OPEN_CONFIRM_TIMEOUT_MS
    const ack = await this.awaitRendererOpen(requestId, timeoutMs, {
      requestId,
      path: targetPath,
      name,
      blueprintId: blueprint.id,
      recommendedPreset: blueprint.recommendedPreset,
      recommendedPanels: [...blueprint.recommendedPanels],
      ...(movedChatId ? { moveChatId: movedChatId, handoffNote } : {})
    })

    if (!ack.ok) {
      return {
        ok: false,
        created: true,
        opened: false,
        ...basePayload,
        spaceId: ack.spaceId ?? spaceId,
        error: ack.error ?? 'Timed out waiting for the space to open.'
      }
    }

    return {
      ok: true,
      created: true,
      opened: true,
      ...basePayload,
      spaceId: ack.spaceId ?? spaceId
    }
  }

  private awaitRendererOpen(
    requestId: string,
    timeoutMs: number,
    payload: ProjectOpenRequestPayload
  ): Promise<ProjectOpenConfirmedPayload> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingOpen.delete(requestId)
        resolve({
          requestId,
          ok: false,
          error: `Timed out after ${timeoutMs}ms waiting for Kleron to open "${payload.name}".`
        })
      }, timeoutMs)
      this.pendingOpen.set(requestId, { resolve, timer })
      try {
        this.deps.emitOpenProject!(payload)
      } catch (err) {
        clearTimeout(timer)
        this.pendingOpen.delete(requestId)
        resolve({
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    })
  }
}
