// SettingsService — settings.json load/save, validation, owners-only file, legacy migration.
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { app } from 'electron'

const chmodDrops = createRepeatCollapser(60_000)
import fs from 'fs'
import path from 'path'
import { EventEmitter } from 'events'
import {
  isExperienceMode,
  keepLocalModelsOn,
  MODE_SETTING_KEYS,
  legacyBriefSchedule,
  migrateStoredSettings,
  parseExperienceMode,
  redactSecrets,
  resolveDefault,
  resolveModeDefaults,
  restoreRedactedSecrets,
  SECRET_SETTING_KEYS,
  SETTINGS_DEFAULTS,
  validateSettingValue,
  type SettingsSchema,
  type StoredExperienceMode
} from '@shared/settings'
import { SECRET_ENC_PREFIX, SECRET_PLAIN_PREFIX } from '@shared/settings/secrets'

/**
 * Strip single-line (//) and block (/* *\/) comments from a JSON string, leaving string literals
 * alone: a URL value's `//` is not a comment.
 */
export function stripJsonComments(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') {
      const start = i++
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      out += text.slice(start, ++i)
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
    } else {
      out += ch
      i++
    }
  }
  return out
}

export function parseSettingsText(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(stripJsonComments(text))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('settings.json must hold a JSON object')
  }
  return parsed as Record<string, unknown>
}

/** The stored overrides: `{}` when there is no file, null when it holds text we can't read. */
function readJsonFile(filePath: string): Record<string, unknown> | null {
  try {
    const text = fs.readFileSync(filePath, 'utf-8')
    // An empty file (a write cut short) holds nothing to protect.
    return text.trim() ? parseSettingsText(text) : {}
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    recordDiagnostic({
      level: 'warn',
      tag: 'settings:load',
      msg: 'could not read settings file; keeping the settings in memory',
      data: { filePath, error: serializeError(err) }
    })
    return null
  }
}

const JSON_STRING = String.raw`"(?:[^"\\]|\\.)*"`
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const SECRET_KEY_ENTRY = new RegExp(
  `("(?:${SECRET_SETTING_KEYS.map(escapeRegExp).join('|')})"\\s*:\\s*)${JSON_STRING}`,
  'g'
)

/** The stored secrets in a file that doesn't parse, so repairing it in the editor keeps them. */
function readSecretEntries(filePath: string): Record<string, unknown> {
  const entries = fs.readFileSync(filePath, 'utf-8').match(SECRET_KEY_ENTRY) ?? []
  return JSON.parse(`{${entries.join(',')}}`) as Record<string, unknown>
}

const STORED_SECRET_LITERAL = new RegExp(
  `"(?:${escapeRegExp(SECRET_ENC_PREFIX)}|${escapeRegExp(SECRET_PLAIN_PREFIX)})(?:[^"\\\\]|\\\\.)*"`,
  'g'
)

const SETTINGS_FILE_MODE = 0o600

/**
 * Write in place rather than temp + rename, so the fs.watch on the file keeps its inode. `mode`
 * only applies on create, so an older file is tightened before the new content lands in it.
 */
function writeSettingsFile(filePath: string, text: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  tightenSettingsFile(filePath)
  fs.writeFileSync(filePath, text, { encoding: 'utf-8', mode: SETTINGS_FILE_MODE })
}

function tightenSettingsFile(filePath: string): void {
  try {
    fs.chmodSync(filePath, SETTINGS_FILE_MODE)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') {
      const { report, repeats } = chmodDrops(`${filePath}\u0000${code ?? ''}`, Date.now())
      if (report) {
        recordDiagnostic({
          level: 'warn',
          tag: 'settings:load',
          msg: 'could not tighten the settings file to owner-only',
          data: {
            filePath,
            code: code ?? null,
            ...(repeats ? { repeats } : {}),
            error: serializeError(err)
          }
        })
      }
    }
  }
}

function writeJsonFile(filePath: string, data: Record<string, unknown>): void {
  writeSettingsFile(filePath, JSON.stringify(data, null, 2))
}

export class SettingsService extends EventEmitter {
  private userOverrides: Partial<SettingsSchema> = {}
  private fileWatcher: fs.FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    super()

    // 14 'changed' subscribers register once at startup, past Node's default of 10 and not a leak.
    // Keep a finite cap so the warning still catches a real one.
    this.setMaxListeners(25)
  }

  /**
   * Resolved on each use, not in the constructor: the singleton below is built at import time,
   * before the dev build re-paths userData to `<name>-dev`.
   */
  private get filePath(): string {
    return path.join(app.getPath('userData'), 'settings.json')
  }

  load(): void {
    const raw = readJsonFile(this.filePath)
    if (!raw) return tightenSettingsFile(this.filePath)

    // Read before the migration drops the old brief's keys; the squad moves it into Orin's file.
    // Load runs twice at launch (diagnostics first), and the second read finds it migrated.
    this.legacyBrief = legacyBriefSchedule(raw) ?? this.legacyBrief
    const localModelsDecided = keepLocalModelsOn(raw)
    const migrated = migrateStoredSettings(raw) || localModelsDecided
    this.userOverrides = raw as Partial<SettingsSchema>

    if (!fs.existsSync(this.filePath)) {
      writeJsonFile(this.filePath, raw)
    } else if (migrated) {
      recordDiagnostic({
        level: 'info',
        tag: 'settings:load',
        msg: 'migrated settings.json to the current editor schema'
      })
      this.persist()
    } else {
      tightenSettingsFile(this.filePath)
    }
  }

  private legacyBrief: string | null = null

  takeLegacyBriefSchedule(): string | null {
    const schedule = this.legacyBrief
    this.legacyBrief = null
    return schedule
  }

  getMode(): StoredExperienceMode {
    return parseExperienceMode(this.userOverrides['experience.mode'])
  }

  get<K extends keyof SettingsSchema>(key: K): SettingsSchema[K] {
    if (key in this.userOverrides) {
      return this.userOverrides[key] as SettingsSchema[K]
    }
    return resolveDefault(key, this.getMode())
  }

  getAll(): SettingsSchema {
    return {
      ...SETTINGS_DEFAULTS,
      ...resolveModeDefaults(this.getMode()),
      ...this.userOverrides
    }
  }

  getOverrideKeys(): (keyof SettingsSchema)[] {
    return Object.keys(this.userOverrides) as (keyof SettingsSchema)[]
  }

  /**
   * Validate, write to file, update in-memory overrides, and broadcast. Throws if validation
   * fails. A value equal to the default is still stored: it is an explicit choice, and must
   * outlive a mode switch.
   */
  set<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): void {
    const error = validateSettingValue(key, value)
    if (error) throw new Error(error)
    this.assertFileReadable()

    this.userOverrides[key] = value
    this.persist()
    this.emit('changed', this.getAll())
  }

  reset<K extends keyof SettingsSchema>(key: K): void {
    this.assertFileReadable()
    delete this.userOverrides[key]
    this.persist()
    this.emit('changed', this.getAll())
  }

  switchMode(mode: unknown, resetCustomizations: boolean): void {
    if (!isExperienceMode(mode)) throw new Error(`Unknown experience mode: ${String(mode)}`)
    this.assertFileReadable()
    this.userOverrides['experience.mode'] = mode
    if (resetCustomizations) {
      for (const key of MODE_SETTING_KEYS) delete this.userOverrides[key]
    }
    this.persist()
    this.emit('changed', this.getAll())
  }

  watchFile(): void {
    if (this.fileWatcher) return

    if (!fs.existsSync(this.filePath)) {
      writeJsonFile(this.filePath, {})
    }

    this.fileWatcher = fs.watch(this.filePath, () => {
      if (this.debounceTimer) clearTimeout(this.debounceTimer)
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null
        // A tool that saves by rename leaves the watcher on the old file, so watch the path anew.
        this.stopWatching()
        if (fs.existsSync(this.filePath)) this.watchFile()
        const raw = readJsonFile(this.filePath)
        if (!raw) return

        // Migrate in memory only — the user may be mid-edit in an editor tab, and writing back
        // underneath them would fight the buffer.
        migrateStoredSettings(raw)
        this.userOverrides = raw as Partial<SettingsSchema>
        this.emit('changed', this.getAll())
      }, 100)
    })

    this.fileWatcher.on('error', () => {
      this.fileWatcher?.close()
      this.fileWatcher = null
    })
  }

  getFilePath(): string {
    return this.filePath
  }

  openInEditor(): void {
    this.emit('openFile', this.filePath)
  }

  readFileForEditor(): string {
    if (!fs.existsSync(this.filePath)) return '{}'
    const raw = fs.readFileSync(this.filePath, 'utf-8')
    try {
      const parsed = parseSettingsText(raw)
      const redacted = redactSecrets(parsed)

      const hidden = Object.keys(parsed).some((key) => redacted[key] !== parsed[key])
      return hidden ? JSON.stringify(redacted, null, 2) : raw
    } catch {
      return raw.replace(SECRET_KEY_ENTRY, '$1""').replace(STORED_SECRET_LITERAL, '""')
    }
  }

  /**
   * The editor saw secrets blanked, so a blank secret keeps the stored value and an edit that
   * changes one is refused. Content that doesn't parse is refused too: it would read back as `{}`,
   * and the next save would wipe every setting and key.
   */
  writeFileContent(content: string): void {
    let incoming: Record<string, unknown>
    try {
      incoming = parseSettingsText(content)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`settings.json isn't valid JSON, so it wasn't saved: ${reason}`)
    }
    const { settings, restored } = restoreRedactedSecrets(
      incoming,
      readJsonFile(this.filePath) ?? readSecretEntries(this.filePath)
    )

    writeSettingsFile(
      this.filePath,
      restored.length > 0 ? JSON.stringify(settings, null, 2) : content
    )
  }

  onChange(cb: (settings: SettingsSchema) => void): () => void {
    this.on('changed', cb)
    return () => this.off('changed', cb)
  }

  stopWatching(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.fileWatcher?.close()
    this.fileWatcher = null
  }

  migrateFromStore(storeGet: (key: string) => unknown, storeDelete: (key: string) => void): void {
    if (fs.existsSync(this.filePath)) return

    recordDiagnostic({
      level: 'info',
      tag: 'settings:migrate',
      msg: 'first launch detected; scanning legacy electron-store settings'
    })

    const KEY_MAP: Array<[string, keyof SettingsSchema]> = [
      ['settings.reopenLastProject', 'startup.reopenLastProject'],
      ['settings.skipDeleteConfirm', 'general.skipDeleteConfirm'],
      ['settings.editor.fontFamily', 'editor.fontFamily'],
      ['settings.editor.fontSize', 'editor.fontSize']
    ]

    const OBSOLETE_KEYS = ['settings.editor.theme']

    const migrated: Partial<SettingsSchema> = {}
    const keysToClean: string[] = OBSOLETE_KEYS.filter((k) => storeGet(k) !== undefined)

    for (const [storeKey, schemaKey] of KEY_MAP) {
      const val = storeGet(storeKey)

      if (val === undefined || val === null) continue

      keysToClean.push(storeKey)

      if (JSON.stringify(val) === JSON.stringify(SETTINGS_DEFAULTS[schemaKey])) {
        recordDiagnostic({
          level: 'info',
          tag: 'settings:migrate',
          msg: 'legacy setting is at its default; skipping the write',
          data: { storeKey, schemaKey }
        })
        continue
      }

      const error = validateSettingValue(schemaKey, val)
      if (error) {
        recordDiagnostic({
          level: 'warn',
          tag: 'settings:migrate',
          msg: 'legacy setting failed validation; skipping it',
          data: { storeKey, schemaKey, message: error }
        })
        continue
      }

      ;(migrated as Record<string, unknown>)[schemaKey] = val
      recordDiagnostic({
        level: 'info',
        tag: 'settings:migrate',
        msg: 'migrated a legacy setting',
        data: { storeKey, schemaKey }
      })
    }

    if (Object.keys(migrated).length > 0) {
      writeJsonFile(this.filePath, migrated as Record<string, unknown>)
      this.userOverrides = migrated
      recordDiagnostic({
        level: 'info',
        tag: 'settings:migrate',
        msg: 'migration complete; wrote settings to settings.json',
        data: { count: Object.keys(migrated).length }
      })
    } else {
      recordDiagnostic({
        level: 'info',
        tag: 'settings:migrate',
        msg: 'migration complete; no non-default settings found'
      })
    }

    for (const key of keysToClean) {
      storeDelete(key)
      recordDiagnostic({
        level: 'info',
        tag: 'settings:migrate',
        msg: 'removed a legacy key from electron-store',
        data: { key }
      })
    }
  }

  /** A save replaces the whole file, so it must not run over text that failed to parse. */
  private assertFileReadable(): void {
    if (readJsonFile(this.filePath)) return
    throw new Error(
      "settings.json has a mistake in it, so Kleron can't save to it. Fix the file, then try again."
    )
  }

  private persist(): void {
    writeJsonFile(this.filePath, this.userOverrides as Record<string, unknown>)
  }
}

export const settingsService = new SettingsService()
