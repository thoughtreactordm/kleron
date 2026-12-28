import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import {
  MAX_THEME_CSS_BYTES,
  MAX_THEME_FILE_BYTES,
  THEME_FILE_EXTENSION,
  isValidThemeId,
  slugifyThemeId,
  validateThemeCss,
  validateThemeFile,
  type KleronThemeFile,
  type ThemeCssUpdatedEvent,
  type ThemeDeleteResult,
  type ThemeExportResult,
  type ThemeImportResult,
  type ThemeOpenCssResult,
  type ThemeSaveResult
} from '@shared/theme'
import { describeFsError } from '../services/fileOps'
import { atomicWriteFile } from '../util/atomicWrite'

const CSS_WATCH_DEBOUNCE_MS = 150
const DRAFT_CSS_FILENAME = '_draft.custom.css'

export interface ThemeStoreDiagnostic {
  level: 'info' | 'warn' | 'error'
  tag:
    | 'themes:persist-failed'
    | 'themes:load-skipped'
    | 'themes:import-failed'
    | 'themes:css-rejected'
    | 'themes:orphan-tokens'
  msg: string
  data?: Record<string, unknown>
}

export interface ThemeStoreHooks {
  onDiagnostics?: (event: ThemeStoreDiagnostic) => void
  onThemesChanged?: () => void
  onCssUpdated?: (event: ThemeCssUpdatedEvent) => void
}

export interface ThemeStore {
  readonly themesDir: string
  list(): Promise<KleronThemeFile[]>
  get(id: string): Promise<KleronThemeFile | null>
  save(rawTheme: unknown): Promise<ThemeSaveResult>
  delete(id: string): Promise<ThemeDeleteResult>
  importFromFile(sourcePath: string): Promise<ThemeImportResult>
  exportToFile(theme: KleronThemeFile, targetPath: string): Promise<ThemeExportResult>
  materializeCss(id?: string, initialCss?: string): Promise<ThemeOpenCssResult>
  syncCssFromDisk(filename: string): Promise<void>
  stopWatching(): void
}

function isEnoent(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

function formatThemeJson(theme: KleronThemeFile): string {
  return `${JSON.stringify(theme, null, 2)}\n`
}

export function createThemeStore(themesDir: string, hooks: ThemeStoreHooks = {}): ThemeStore {
  let watcher: fs.FSWatcher | null = null
  const watchedCssIds = new Map<string, string | null>()
  const lastSyncedCss = new Map<string, string>()
  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>()

  function emitDiagnostic(event: ThemeStoreDiagnostic): void {
    hooks.onDiagnostics?.(event)
  }

  function themeFilePath(id: string): string {
    if (!isValidThemeId(id)) {
      throw new Error('Invalid theme ID')
    }
    return path.join(themesDir, `${id}${THEME_FILE_EXTENSION}`)
  }

  function cssFilenameFor(id?: string): string {
    if (id === undefined) return DRAFT_CSS_FILENAME
    if (!isValidThemeId(id)) {
      throw new Error('Invalid theme ID')
    }
    return `${id}.custom.css`
  }

  function cssFilePath(id?: string): string {
    return path.join(themesDir, cssFilenameFor(id))
  }

  async function readTextIfExists(filePath: string): Promise<string | null> {
    try {
      return await fsp.readFile(filePath, 'utf8')
    } catch (err) {
      if (isEnoent(err)) return null
      throw err
    }
  }

  async function readThemeFile(filePath: string): Promise<KleronThemeFile | null> {
    let stat: fs.Stats
    try {
      stat = await fsp.stat(filePath)
    } catch (err) {
      if (isEnoent(err)) return null
      throw err
    }
    if (!stat.isFile()) return null
    if (stat.size > MAX_THEME_FILE_BYTES) {
      const file = path.basename(filePath)
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:load-skipped',
        msg: 'Skipped oversized theme file',
        data: { file, code: 'file-too-large', bytes: stat.size }
      })
      console.warn('[themes] skipping invalid theme file', { file, code: 'file-too-large' })
      return null
    }

    const rawText = await readTextIfExists(filePath)
    if (rawText === null) return null

    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      const file = path.basename(filePath)
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:load-skipped',
        msg: 'Skipped theme file with invalid JSON',
        data: { file, code: 'invalid-json' }
      })
      console.warn('[themes] skipping invalid theme file', { file, code: 'invalid-json' })
      return null
    }

    const validated = validateThemeFile(parsed)
    if (!validated.ok) {
      const file = path.basename(filePath)
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:load-skipped',
        msg: 'Skipped invalid theme file',
        data: { file, code: validated.code }
      })
      console.warn('[themes] skipping invalid theme file', { file, code: validated.code })
      return null
    }

    return validated.theme
  }

  async function list(): Promise<KleronThemeFile[]> {
    let entries: string[]
    try {
      entries = await fsp.readdir(themesDir)
    } catch (err) {
      if (isEnoent(err)) return []
      throw err
    }

    const themes: KleronThemeFile[] = []
    for (const entry of entries) {
      if (!entry.endsWith(THEME_FILE_EXTENSION)) continue
      try {
        const theme = await readThemeFile(path.join(themesDir, entry))
        if (theme) themes.push(theme)
      } catch (err) {
        emitDiagnostic({
          level: 'warn',
          tag: 'themes:load-skipped',
          msg: 'Failed to read theme file',
          data: { file: entry, code: 'read-failed' }
        })
        console.warn('[themes] failed to read theme file', { file: entry, err })
      }
    }

    themes.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    return themes
  }

  async function get(id: string): Promise<KleronThemeFile | null> {
    return readThemeFile(themeFilePath(id))
  }

  async function syncMaterializedCss(id: string, css: string): Promise<void> {
    const filename = cssFilenameFor(id)
    const filePath = path.join(themesDir, filename)
    const existing = await readTextIfExists(filePath)
    if (existing === null || existing === css) return
    lastSyncedCss.set(filename, css)
    await atomicWriteFile(filePath, css)
  }

  async function save(rawTheme: unknown): Promise<ThemeSaveResult> {
    const now = new Date().toISOString()
    const validated = validateThemeFile(rawTheme, { allowMissingTimestamps: true, now })
    if (!validated.ok) {
      if (validated.code === 'css-too-large') {
        emitDiagnostic({
          level: 'warn',
          tag: 'themes:css-rejected',
          msg: 'Rejected oversized custom CSS while saving theme',
          data: {
            bytes: validated.bytes ?? 0,
            limit: MAX_THEME_CSS_BYTES
          }
        })
      } else {
        emitDiagnostic({
          level: 'warn',
          tag: 'themes:persist-failed',
          msg: 'Rejected invalid theme during save',
          data: { op: 'save', code: validated.code }
        })
      }
      throw new Error(validated.error)
    }

    const existing = await get(validated.theme.id)
    const theme: KleronThemeFile = {
      ...validated.theme,
      createdAt: existing ? existing.createdAt : validated.theme.createdAt,
      updatedAt: now
    }

    try {
      await atomicWriteFile(themeFilePath(theme.id), formatThemeJson(theme))
      await syncMaterializedCss(theme.id, theme.customCss ?? '')
    } catch (err) {
      emitDiagnostic({
        level: 'error',
        tag: 'themes:persist-failed',
        msg: 'Failed to save theme file',
        data: { themeId: theme.id, op: 'save' }
      })
      throw describeFsError(err, `${theme.id}${THEME_FILE_EXTENSION}`, themesDir, 'Settings')
    }

    hooks.onThemesChanged?.()
    return {
      ok: true,
      theme,
      orphanTokens: validated.orphanTokens,
      warnings: validated.warnings
    }
  }

  async function deleteTheme(id: string): Promise<ThemeDeleteResult> {
    const jsonPath = themeFilePath(id)
    const filename = cssFilenameFor(id)
    const cssPath = path.join(themesDir, filename)

    const timer = debounceTimers.get(filename)
    if (timer) {
      clearTimeout(timer)
      debounceTimers.delete(filename)
    }
    watchedCssIds.delete(filename)
    lastSyncedCss.delete(filename)

    try {
      await fsp.unlink(jsonPath).catch((err) => {
        if (!isEnoent(err)) throw err
        // already gone: deleting a missing theme is idempotent
      })
      await fsp.unlink(cssPath).catch((err) => {
        if (!isEnoent(err)) throw err
        // expected when no CSS buffer was opened in the editor for this theme
      })
    } catch (err) {
      emitDiagnostic({
        level: 'error',
        tag: 'themes:persist-failed',
        msg: 'Failed to delete theme file',
        data: { themeId: id, op: 'delete' }
      })
      throw describeFsError(err, `${id}${THEME_FILE_EXTENSION}`, themesDir, 'Settings')
    }

    hooks.onThemesChanged?.()
    return { ok: true }
  }

  async function importFromFile(sourcePath: string): Promise<ThemeImportResult> {
    let stat: fs.Stats
    try {
      stat = await fsp.stat(sourcePath)
    } catch (err) {
      const readable = describeFsError(
        err,
        path.basename(sourcePath),
        path.dirname(sourcePath),
        'your file picker'
      )
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:import-failed',
        msg: 'Failed to stat imported theme file',
        data: { code: 'read-failed' }
      })
      return { ok: false, code: 'read-failed', error: readable.message }
    }

    if (!stat.isFile()) {
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:import-failed',
        msg: 'Imported path is not a file',
        data: { code: 'invalid-shape' }
      })
      return {
        ok: false,
        code: 'invalid-shape',
        error: 'Selected path is not a file. Choose a valid .kleron-theme.json file.'
      }
    }

    if (stat.size > MAX_THEME_FILE_BYTES) {
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:import-failed',
        msg: 'Imported theme file exceeded size cap',
        data: { code: 'file-too-large', bytes: stat.size }
      })
      return {
        ok: false,
        code: 'file-too-large',
        error: 'Theme file exceeds the 512 KB limit. Choose a valid .kleron-theme.json file.'
      }
    }

    let rawText: string
    try {
      rawText = await fsp.readFile(sourcePath, 'utf8')
    } catch (err) {
      const readable = describeFsError(
        err,
        path.basename(sourcePath),
        path.dirname(sourcePath),
        'your file picker'
      )
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:import-failed',
        msg: 'Failed to read imported theme file',
        data: { code: 'read-failed' }
      })
      return { ok: false, code: 'read-failed', error: readable.message }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:import-failed',
        msg: 'Imported theme file is not valid JSON',
        data: { code: 'invalid-json' }
      })
      return {
        ok: false,
        code: 'invalid-json',
        error: 'Selected file is not valid JSON. Choose an exported .kleron-theme.json file.'
      }
    }

    const now = new Date().toISOString()
    const validated = validateThemeFile(parsed, { allowMissingTimestamps: true, now })
    if (!validated.ok) {
      if (validated.code === 'css-too-large') {
        emitDiagnostic({
          level: 'warn',
          tag: 'themes:css-rejected',
          msg: 'Rejected oversized custom CSS during import',
          data: { bytes: validated.bytes ?? 0, limit: MAX_THEME_CSS_BYTES }
        })
      } else {
        emitDiagnostic({
          level: 'warn',
          tag: 'themes:import-failed',
          msg: 'Imported theme failed schema validation',
          data: { code: validated.code }
        })
      }
      return { ok: false, code: validated.code, error: validated.error }
    }

    const existingIds = new Set((await list()).map((t) => t.id))
    let id = validated.theme.id
    let renamedId = false
    if (existingIds.has(id)) {
      id = slugifyThemeId(id, existingIds)
      renamedId = true
    }

    const theme: KleronThemeFile = {
      ...validated.theme,
      id,
      updatedAt: now
    }

    if (validated.orphanTokens.length > 0) {
      emitDiagnostic({
        level: 'info',
        tag: 'themes:orphan-tokens',
        msg: 'Imported theme contains unknown tokens preserved as orphans',
        data: { themeId: theme.id, count: validated.orphanTokens.length }
      })
    }

    try {
      await atomicWriteFile(themeFilePath(theme.id), formatThemeJson(theme))
    } catch (err) {
      emitDiagnostic({
        level: 'error',
        tag: 'themes:persist-failed',
        msg: 'Failed to write imported theme file',
        data: { themeId: theme.id, op: 'import' }
      })
      return {
        ok: false,
        code: 'read-failed',
        error: describeFsError(err, `${theme.id}${THEME_FILE_EXTENSION}`, themesDir, 'Settings')
          .message
      }
    }

    hooks.onThemesChanged?.()
    return {
      ok: true,
      theme,
      orphanTokens: validated.orphanTokens,
      warnings: validated.warnings,
      ...(renamedId ? { renamedId: true } : {})
    }
  }

  async function exportToFile(
    theme: KleronThemeFile,
    targetPath: string
  ): Promise<ThemeExportResult> {
    const validated = validateThemeFile(theme)
    if (!validated.ok) {
      if (validated.code === 'css-too-large') {
        emitDiagnostic({
          level: 'warn',
          tag: 'themes:css-rejected',
          msg: 'Rejected oversized custom CSS during export',
          data: { themeId: theme.id, bytes: validated.bytes ?? 0, limit: MAX_THEME_CSS_BYTES }
        })
      }
      throw new Error(validated.error)
    }

    try {
      await atomicWriteFile(targetPath, formatThemeJson(validated.theme))
    } catch (err) {
      emitDiagnostic({
        level: 'error',
        tag: 'themes:persist-failed',
        msg: 'Failed to export theme file',
        data: { themeId: validated.theme.id, op: 'export' }
      })
      throw describeFsError(
        err,
        path.basename(targetPath),
        path.dirname(targetPath),
        'your file picker'
      )
    }

    return { ok: true, path: targetPath }
  }

  function ensureWatcher(): void {
    if (watcher) return
    try {
      watcher = fs.watch(themesDir, (_eventType, rawFilename) => {
        if (!rawFilename) return
        const filename = String(rawFilename)
        if (!watchedCssIds.has(filename)) return
        const prev = debounceTimers.get(filename)
        if (prev) clearTimeout(prev)
        debounceTimers.set(
          filename,
          setTimeout(() => {
            debounceTimers.delete(filename)
            void syncCssFromDisk(filename).catch((err) => {
              console.warn('[themes] failed to sync custom CSS change', { filename, err })
            })
          }, CSS_WATCH_DEBOUNCE_MS)
        )
      })
      watcher.on('error', (err) => {
        console.warn('[themes] theme CSS watcher error', { err })
      })
    } catch (err) {
      console.warn('[themes] could not start CSS watcher', { err })
    }
  }

  async function syncCssFromDisk(filename: string): Promise<void> {
    if (!watchedCssIds.has(filename)) return
    const id = watchedCssIds.get(filename) ?? null
    const cssPath = path.join(themesDir, filename)
    const content = await readTextIfExists(cssPath)
    if (content === null) return
    if (content === lastSyncedCss.get(filename)) return

    const validated = validateThemeCss(content)
    if (!validated.ok) {
      emitDiagnostic({
        level: 'warn',
        tag: 'themes:css-rejected',
        msg: 'Rejected invalid custom CSS saved from editor',
        data: { themeId: id, bytes: validated.bytes ?? 0, limit: MAX_THEME_CSS_BYTES }
      })
      hooks.onCssUpdated?.({
        id,
        path: cssPath,
        css: null,
        error: validated.error
      })
      return
    }

    lastSyncedCss.set(filename, validated.css)

    if (id !== null) {
      const theme = await get(id)
      if (theme && (theme.customCss ?? '') !== validated.css) {
        const updated: KleronThemeFile = {
          ...theme,
          ...(validated.css.length > 0 ? { customCss: validated.css } : {}),
          updatedAt: new Date().toISOString()
        }
        if (validated.css.length === 0) {
          delete updated.customCss
        }
        await atomicWriteFile(themeFilePath(id), formatThemeJson(updated))
        hooks.onThemesChanged?.()
      }
    }

    hooks.onCssUpdated?.({
      id,
      path: cssPath,
      css: validated.css
    })
  }

  async function materializeCss(id?: string, initialCss?: string): Promise<ThemeOpenCssResult> {
    await fsp.mkdir(themesDir, { recursive: true })
    let seedCss = ''
    if (id !== undefined) {
      const theme = await get(id)
      if (!theme) {
        throw new Error(`Theme "${id}" was not found.`)
      }
      seedCss = initialCss !== undefined ? initialCss : (theme.customCss ?? '')
    } else if (initialCss !== undefined) {
      seedCss = initialCss
    }

    const filename = cssFilenameFor(id)
    const filePath = cssFilePath(id)
    const existing = await readTextIfExists(filePath)
    if (id !== undefined || initialCss !== undefined) {
      if (existing === null || existing !== seedCss) {
        lastSyncedCss.set(filename, seedCss)
        await atomicWriteFile(filePath, seedCss)
      } else {
        lastSyncedCss.set(filename, existing)
      }
    } else if (existing === null) {
      lastSyncedCss.set(filename, '')
      await atomicWriteFile(filePath, '')
    } else {
      lastSyncedCss.set(filename, existing)
    }

    watchedCssIds.set(filename, id ?? null)
    ensureWatcher()
    return { path: filePath }
  }

  function stopWatching(): void {
    for (const timer of debounceTimers.values()) {
      clearTimeout(timer)
    }
    debounceTimers.clear()
    watchedCssIds.clear()
    lastSyncedCss.clear()
    if (watcher) {
      watcher.close()
      watcher = null
    }
  }

  return {
    themesDir,
    list,
    get,
    save,
    delete: deleteTheme,
    importFromFile,
    exportToFile,
    materializeCss,
    syncCssFromDisk,
    stopWatching
  }
}
