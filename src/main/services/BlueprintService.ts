/**
 * Lightweight Blueprint registry and Space-to-Blueprint snapshotting (Spec HB21).
 * Electron-free so Vitest can test directly against a temporary directory.
 */
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import {
  BUILT_IN_BLUEPRINTS,
  BUILT_IN_BLUEPRINT_IDS,
  normalizeBlueprintLayoutPreset,
  slugifyBlueprintId,
  validateBlueprint,
  type BlueprintDefinition,
  type BlueprintKanbanSeed,
  type BlueprintWikiSeed,
  type SaveSpaceAsBlueprintInput
} from '../../shared/blueprints'
import { KANBAN_CARDS_DIR, KLERON_DIR } from '../../shared/kanban'
import { WIKI_DIR, PERSONAL_WIKI_FOLDER } from '../../shared/wiki'
import { serializeError } from '../../shared/diagnostics'
import { parse as parseFrontmatter } from '../util/frontmatter'
import { atomicWriteFile } from './fileOps'
import { recordDiagnostic } from '../diagnostics/record'

const MAX_TEXT_FILE_BYTES = 64 * 1024
const MAX_WIKI_SEEDS = 12
const MAX_WIKI_CONTENT_CHARS = 4000
const MAX_KANBAN_SEEDS = 12

function cloneBlueprint(bp: BlueprintDefinition): BlueprintDefinition {
  return {
    ...bp,
    recommendedPanels: [...bp.recommendedPanels],
    wikiSeed: bp.wikiSeed.map((w) => ({ ...w })),
    kanbanSeed: bp.kanbanSeed.map((k) => ({
      ...k,
      ...(k.labels ? { labels: [...k.labels] } : {})
    }))
  }
}

async function readOptionalText(filePath: string, maxBytes = MAX_TEXT_FILE_BYTES): Promise<string> {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return raw.length > maxBytes ? raw.slice(0, maxBytes) : raw
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      recordDiagnostic({
        level: 'debug',
        tag: 'blueprints',
        msg: 'could not read space file while snapshotting blueprint',
        data: { filePath, error: serializeError(err) }
      })
    }
    return ''
  }
}

async function snapshotWikiSeeds(spacePath: string): Promise<BlueprintWikiSeed[]> {
  const wikiDir = path.join(spacePath, WIKI_DIR)
  let entries: string[]
  try {
    const dirents = await fs.readdir(wikiDir, { withFileTypes: true })
    entries = dirents
      .filter((d) => d.isFile() && d.name.endsWith('.md') && d.name !== PERSONAL_WIKI_FOLDER)
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b))
      .slice(0, MAX_WIKI_SEEDS)
  } catch {
    // Missing `.kleron/wiki/` is expected for spaces that haven't initialized a wiki.
    return []
  }

  const seeds: BlueprintWikiSeed[] = []
  for (const filename of entries) {
    const fullPath = path.join(wikiDir, filename)
    const raw = await readOptionalText(fullPath)
    if (!raw) continue
    try {
      const parsed = parseFrontmatter(raw)
      const stem = filename.replace(/\.md$/i, '')
      const slug = slugifyBlueprintId(stem)
      if (!slug) continue
      const title =
        typeof parsed.data.title === 'string' && parsed.data.title.trim()
          ? parsed.data.title.trim()
          : stem
      const content = parsed.content.trim().slice(0, MAX_WIKI_CONTENT_CHARS)
      seeds.push({ title, slug, content })
    } catch (err) {
      recordDiagnostic({
        level: 'debug',
        tag: 'blueprints',
        msg: 'skipping unreadable wiki doc during blueprint snapshot',
        data: { file: filename, error: serializeError(err) }
      })
    }
  }
  return seeds
}

async function readKanbanCardsFromDir(dirPath: string): Promise<BlueprintKanbanSeed[]> {
  let files: string[]
  try {
    const dirents = await fs.readdir(dirPath, { withFileTypes: true })
    files = dirents
      .filter((d) => d.isFile() && d.name.endsWith('.md'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b))
      .slice(0, MAX_KANBAN_SEEDS)
  } catch {
    // Missing kanban directory is expected when a space has no board.
    return []
  }

  const seeds: BlueprintKanbanSeed[] = []
  for (const filename of files) {
    const raw = await readOptionalText(path.join(dirPath, filename))
    if (!raw) continue
    try {
      const { data } = parseFrontmatter(raw)
      const title = typeof data.title === 'string' ? data.title.trim() : ''
      if (!title) continue
      const card: BlueprintKanbanSeed = { title }
      if (typeof data.status === 'string' && data.status.trim()) {
        card.status = data.status.trim()
      }
      if (Array.isArray(data.labels)) {
        const labels = data.labels
          .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
          .map((l) => l.trim())
        if (labels.length > 0) card.labels = labels
      }
      seeds.push(card)
    } catch (err) {
      recordDiagnostic({
        level: 'debug',
        tag: 'blueprints',
        msg: 'skipping unreadable kanban card during blueprint snapshot',
        data: { file: filename, error: serializeError(err) }
      })
    }
  }
  return seeds
}

async function snapshotKanbanSeeds(spacePath: string): Promise<BlueprintKanbanSeed[]> {
  const candidates = [
    path.join(spacePath, KLERON_DIR, KANBAN_CARDS_DIR),
    path.join(spacePath, KLERON_DIR, 'kanban', 'cards'),
    path.join(spacePath, KLERON_DIR, 'kanban')
  ]
  for (const dir of candidates) {
    const seeds = await readKanbanCardsFromDir(dir)
    if (seeds.length > 0) return seeds
  }
  return []
}

function namespaceCollidingId(baseId: string, taken: ReadonlySet<string>): string {
  const prefixed = baseId.startsWith('custom-') ? baseId : `custom-${baseId}`
  if (!taken.has(prefixed)) return prefixed
  let n = 2
  while (taken.has(`${prefixed}-${n}`)) n++
  return `${prefixed}-${n}`
}

export class BlueprintService {
  constructor(
    private readonly blueprintsDir: string = path.join(os.homedir(), '.kleron', 'blueprints')
  ) {}

  getDir(): string {
    return this.blueprintsDir
  }

  /**
   * Lists the 6 built-in Blueprints followed by valid custom Blueprints loaded from
   * `blueprintsDir/*.json`. Invalid or corrupt JSON files are skipped and logged via diagnostics.
   */
  async listBlueprints(): Promise<BlueprintDefinition[]> {
    const builtIns = BUILT_IN_BLUEPRINTS.map(cloneBlueprint)
    const takenIds = new Set<string>(BUILT_IN_BLUEPRINT_IDS)
    const customs: BlueprintDefinition[] = []

    let filenames: string[]
    try {
      const dirents = await fs.readdir(this.blueprintsDir, { withFileTypes: true })
      filenames = dirents
        .filter((d) => d.isFile() && d.name.endsWith('.json'))
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b))
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        recordDiagnostic({
          level: 'warn',
          tag: 'blueprints',
          msg: 'could not read custom blueprints directory',
          data: { dir: this.blueprintsDir, error: serializeError(err) }
        })
      }
      return builtIns
    }

    for (const filename of filenames) {
      const fullPath = path.join(this.blueprintsDir, filename)
      let parsed: unknown
      try {
        const raw = await fs.readFile(fullPath, 'utf8')
        parsed = JSON.parse(raw)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'blueprints',
          msg: 'skipping unreadable or invalid custom blueprint JSON',
          data: { file: filename, error: serializeError(err) }
        })
        continue
      }

      const checked = validateBlueprint(parsed)
      if (!checked.ok) {
        recordDiagnostic({
          level: 'warn',
          tag: 'blueprints',
          msg: 'skipping custom blueprint that failed schema validation',
          data: { file: filename, errors: checked.errors }
        })
        continue
      }

      let resolvedId = checked.blueprint.id
      if (takenIds.has(resolvedId)) {
        const originalId = resolvedId
        resolvedId = namespaceCollidingId(originalId, takenIds)
        recordDiagnostic({
          level: 'warn',
          tag: 'blueprints',
          msg: 'custom blueprint id collided with an existing blueprint; namespaced',
          data: { file: filename, originalId, resolvedId }
        })
      }
      takenIds.add(resolvedId)

      customs.push({
        ...checked.blueprint,
        id: resolvedId,
        builtin: false,
        filePath: fullPath
      })
    }

    customs.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    return [...builtIns, ...customs]
  }

  async getBlueprint(id: string): Promise<BlueprintDefinition | null> {
    const builtIn = BUILT_IN_BLUEPRINTS.find((bp) => bp.id === id)
    if (builtIn) return cloneBlueprint(builtIn)
    const all = await this.listBlueprints()
    return all.find((bp) => bp.id === id) ?? null
  }

  /** Atomically writes a custom Blueprint to `<blueprintsDir>/<slug>.json`. */
  async saveCustomBlueprint(bp: BlueprintDefinition): Promise<BlueprintDefinition> {
    let slug = slugifyBlueprintId(bp.id || bp.name)
    if (!slug) {
      throw new Error('Blueprint name must contain at least one letter or number.')
    }
    if (BUILT_IN_BLUEPRINT_IDS.has(slug)) {
      slug = `custom-${slug}`
    }

    const candidate: BlueprintDefinition = {
      ...bp,
      id: slug,
      builtin: false,
      recommendedPreset: normalizeBlueprintLayoutPreset(bp.recommendedPreset) ?? 'Standard',
      createdAt: bp.createdAt ?? new Date().toISOString()
    }

    const checked = validateBlueprint(candidate)
    if (!checked.ok) {
      throw new Error(`Invalid blueprint: ${checked.errors.join(' ')}`)
    }

    const filePath = path.join(this.blueprintsDir, `${slug}.json`)
    const resolvedDir = path.resolve(this.blueprintsDir)
    const resolvedFile = path.resolve(filePath)
    if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
      throw new Error('Resolved blueprint path escapes the blueprints directory.')
    }

    // Omit machine-local filePath when persisting so exported JSON stays portable.
    const { filePath: _omitFilePath, ...persisted } = checked.blueprint
    void _omitFilePath
    await atomicWriteFile(resolvedFile, JSON.stringify(persisted, null, 2) + '\n')

    return {
      ...persisted,
      filePath: resolvedFile
    }
  }

  async deleteCustomBlueprint(id: string): Promise<{ ok: boolean; error?: string }> {
    if (BUILT_IN_BLUEPRINT_IDS.has(id)) {
      return { ok: false, error: 'Built-in blueprints cannot be deleted.' }
    }
    const existing = await this.getBlueprint(id)
    if (!existing || existing.builtin || !existing.filePath) {
      return { ok: false, error: `Custom blueprint "${id}" was not found.` }
    }
    try {
      await fs.unlink(existing.filePath)
      return { ok: true }
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'blueprints',
        msg: 'failed to delete custom blueprint file',
        data: { id, filePath: existing.filePath, error: serializeError(err) }
      })
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not delete blueprint file.'
      }
    }
  }

  /**
   * Snapshots a space on disk (`AGENTS.md`, `.gitignore`, `.kleron/wiki/`, `.kleron/board/` or
   * `.kleron/kanban/`) combined with renderer layout metadata into a reusable custom Blueprint.
   */
  async saveSpaceAsBlueprint(
    input: SaveSpaceAsBlueprintInput,
    spacePath: string
  ): Promise<BlueprintDefinition> {
    const name = input.name.trim()
    if (!name) throw new Error('Blueprint name is required.')
    const slug = slugifyBlueprintId(name)
    if (!slug) {
      throw new Error('Blueprint name must contain at least one letter or number.')
    }

    const sourceSpace = input.sourceSpace?.trim() || path.basename(spacePath) || name
    const [agentsMd, gitignore, wikiSeed, kanbanSeed] = await Promise.all([
      readOptionalText(path.join(spacePath, 'AGENTS.md')),
      readOptionalText(path.join(spacePath, '.gitignore')),
      snapshotWikiSeeds(spacePath),
      snapshotKanbanSeeds(spacePath)
    ])

    const recommendedPreset = normalizeBlueprintLayoutPreset(input.layoutPreset) ?? 'Standard'
    const panels = (input.panels ?? []).map((p) => p.trim()).filter(Boolean)
    const recommendedPanels = panels.length > 0 ? [...new Set(panels)] : ['Explorer', 'Editor']
    const tagline = input.tagline.trim() || `Saved from ${sourceSpace}`
    const icon = input.icon?.trim() || 'i-tabler-bookmark'
    const category = input.category ?? 'Custom'
    const setupPlaybook =
      input.setupPlaybook?.trim() ||
      `Reuse the conventions from ${sourceSpace} (AGENTS.md, .gitignore, and ${recommendedPreset} layout). Ask what the user is building and scaffold fresh tooling on demand.`

    return this.saveCustomBlueprint({
      id: slug,
      name,
      tagline,
      category,
      icon,
      builtin: false,
      recommendedPreset,
      recommendedPanels,
      gitignore,
      agentsMd,
      setupPlaybook,
      wikiSeed,
      kanbanSeed,
      sourceSpace,
      createdAt: new Date().toISOString()
    })
  }
}
