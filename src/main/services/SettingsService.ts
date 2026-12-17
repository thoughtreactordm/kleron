import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { EventEmitter } from 'events'
import {
  isExperienceMode,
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
  SETTINGS_METADATA,
  type SettingsSchema,
  type StoredExperienceMode
} from '@shared/settings'
import { SECRET_ENC_PREFIX, SECRET_PLAIN_PREFIX } from '@shared/settings/secrets'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Strip single-line (//) and block (/* *\/) comments from a JSON string,
 * leaving string literals alone: a URL value's `//` is not a comment.
 */
function stripJsonComments(text: string): string {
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

/** Parse settings.json text. Throws when it isn't a JSON object. */
export function parseSettingsText(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(stripJsonComments(text))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('settings.json must hold a JSON object')
  }
  return parsed as Record<string, unknown>
}

function readJsonFile(filePath: string): Record<string, unknown> {
  try {
    return parseSettingsText(fs.readFileSync(filePath, 'utf-8'))
  } catch (err) {
    // A missing file is a first launch. Anything else (corrupt JSON, not an
    // object, unreadable) means the user's settings are being ignored.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(
        '[settings:load] could not read settings file, using defaults',
        { filePath },
        err
      )
    }
    return {}
  }
}

const JSON_STRING = String.raw`"(?:[^"\\]|\\.)*"`
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** `"<secret key>": "<value>"` in raw text; `$1` is everything before the value. */
const SECRET_KEY_ENTRY = new RegExp(
  `("(?:${SECRET_SETTING_KEYS.map(escapeRegExp).join('|')})"\\s*:\\s*)${JSON_STRING}`,
  'g'
)
/** A stored secret string literal (`"enc:v1:…"` / `"plain:v1:…"`) in raw text. */
const STORED_SECRET_LITERAL = new RegExp(
  `"(?:${escapeRegExp(SECRET_ENC_PREFIX)}|${escapeRegExp(SECRET_PLAIN_PREFIX)})(?:[^"\\\\]|\\\\.)*"`,
  'g'
)

/** settings.json can hold keys in plaintext (the fallback): owner-only. */
const SETTINGS_FILE_MODE = 0o600

/**
 * Write in place rather than temp + rename, so the fs.watch on the file keeps
 * its inode. `mode` only applies on create, so an older file is tightened
 * before the new content lands in it.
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
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(`[SettingsService] could not chmod ${filePath}:`, err)
    }
  }
}

function writeJsonFile(filePath: string, data: Record<string, unknown>): void {
  writeSettingsFile(filePath, JSON.stringify(data, null, 2))
}

/** Validate a value against the metadata constraints for its key. Returns null if valid, error message if invalid. */
function validateValue(key: keyof SettingsSchema, value: unknown): string | null {
  const meta = SETTINGS_METADATA.find((m) => m.key === key)
  if (!meta) return `${key}: unknown settings key`

  if (meta.valueType === 'boolean' && typeof value !== 'boolean') {
    return `${key}: expected boolean`
  }
  if (meta.valueType === 'number') {
    if (typeof value !== 'number') return `${key}: expected number`
    if (meta.min !== undefined && value < meta.min) return `${key}: must be >= ${meta.min}`
    if (meta.max !== undefined && value > meta.max) return `${key}: must be <= ${meta.max}`
  }
  if (meta.valueType === 'string') {
    if (typeof value !== 'string') return `${key}: expected string`
    if (meta.enum && !meta.enum.includes(value)) {
      return `${key}: must be one of ${meta.enum.join(', ')}`
    }
  }
  if (meta.valueType === 'string[]') {
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
      return `${key}: expected string[]`
    }
  }
  if (meta.valueType === 'record') {
    if (typeof value !== 'object' || value === null) {
      return `${key}: expected object`
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// SettingsService
// ---------------------------------------------------------------------------

export class SettingsService extends EventEmitter {
  private userOverrides: Partial<SettingsSchema> = {}
  private fileWatcher: fs.FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    super()
    // WS31-7: 14 legitimate 'changed' subscribers are registered once at
    // startup (settings/widget IPC, theme/accent/zoom sync, squad, uptime,
    // LSP, preview, secrets, usage, widget backends/capabilities) — growth
    // past Node's default of 10, not a leak (audited: no per-window or
    // per-session re-subscription). Allow the counted set + headroom, but
    // keep a finite cap so the warning still catches the next real leak.
    this.setMaxListeners(25)
  }

  /**
   * Resolved on each use, not in the constructor: the singleton below is built
   * at import time, before the dev build re-paths userData to `<name>-dev`.
   */
  private get filePath(): string {
    return path.join(app.getPath('userData'), 'settings.json')
  }

  /** Read settings.json from disk and merge with defaults. */
  load(): void {
    const raw = readJsonFile(this.filePath)
    // Read before the migration drops the old brief's keys; the squad moves it into Orin's file.
    // Load runs twice at launch (diagnostics first), and the second read finds it migrated.
    this.legacyBrief = legacyBriefSchedule(raw) ?? this.legacyBrief
    const migrated = migrateStoredSettings(raw)
    this.userOverrides = raw as Partial<SettingsSchema>

    // Ensure the file exists (create empty {} on first launch)
    if (!fs.existsSync(this.filePath)) {
      writeJsonFile(this.filePath, {})
    } else if (migrated) {
      // Write the migrated shape back once, so the next launch is a plain read
      // and settings.json stops showing schema errors for keys we dropped.
      console.log('[SettingsService] Migrated settings.json to the current editor schema')
      this.persist()
    } else {
      // A file an older build wrote 0644 goes owner-only without waiting for a save.
      tightenSettingsFile(this.filePath)
    }
  }

  private legacyBrief: string | null = null

  /**
   * The old Familiar's brief schedule found on load (WS37-15), once: the squad
   * writes it into Orin's file, and settings.json no longer holds it.
   */
  takeLegacyBriefSchedule(): string | null {
    const schedule = this.legacyBrief
    this.legacyBrief = null
    return schedule
  }

  /** The experience mode, read from the overrides — it has no mode layer of its own. */
  getMode(): StoredExperienceMode {
    return parseExperienceMode(this.userOverrides['experience.mode'])
  }

  /** Return the resolved value for a single key (override ?? mode default ?? default). */
  get<K extends keyof SettingsSchema>(key: K): SettingsSchema[K] {
    if (key in this.userOverrides) {
      return this.userOverrides[key] as SettingsSchema[K]
    }
    return resolveDefault(key, this.getMode())
  }

  /** Return the full resolved settings object (defaults, then the mode layer, then overrides). */
  getAll(): SettingsSchema {
    return {
      ...SETTINGS_DEFAULTS,
      ...resolveModeDefaults(this.getMode()),
      ...this.userOverrides
    }
  }

  /** Keys the user has set explicitly — these survive a mode switch. */
  getOverrideKeys(): (keyof SettingsSchema)[] {
    return Object.keys(this.userOverrides) as (keyof SettingsSchema)[]
  }

  /**
   * Validate, write to file, update in-memory overrides, and broadcast.
   * Throws if validation fails. A value equal to the default is still stored:
   * it is an explicit choice, and must outlive a mode switch.
   */
  set<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): void {
    const error = validateValue(key, value)
    if (error) throw new Error(error)

    this.userOverrides[key] = value
    this.persist()
    this.emit('changed', this.getAll())
  }

  /**
   * Remove the key from the user overrides file so it falls back to the mode
   * default. Broadcasts the updated settings.
   */
  reset<K extends keyof SettingsSchema>(key: K): void {
    delete this.userOverrides[key]
    this.persist()
    this.emit('changed', this.getAll())
  }

  /**
   * Switch experience mode in one write and one broadcast (WS24-6). Overrides
   * survive unless `resetCustomizations`, which also drops every override on a
   * mode key so it takes the new mode's default.
   */
  switchMode(mode: unknown, resetCustomizations: boolean): void {
    if (!isExperienceMode(mode)) throw new Error(`Unknown experience mode: ${String(mode)}`)
    this.userOverrides['experience.mode'] = mode
    if (resetCustomizations) {
      for (const key of MODE_SETTING_KEYS) delete this.userOverrides[key]
    }
    this.persist()
    this.emit('changed', this.getAll())
  }

  /**
   * Start watching settings.json for external edits.
   * Debounced to ~100ms to avoid duplicate events.
   */
  watchFile(): void {
    if (this.fileWatcher) return

    // Ensure file exists before watching
    if (!fs.existsSync(this.filePath)) {
      writeJsonFile(this.filePath, {})
    }

    this.fileWatcher = fs.watch(this.filePath, () => {
      if (this.debounceTimer) clearTimeout(this.debounceTimer)
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null
        const raw = readJsonFile(this.filePath)
        // Migrate in memory only — the user may be mid-edit in an editor tab,
        // and writing back underneath them would fight the buffer.
        migrateStoredSettings(raw)
        this.userOverrides = raw as Partial<SettingsSchema>
        this.emit('changed', this.getAll())
      }, 100)
    })

    this.fileWatcher.on('error', () => {
      // Watcher may error if file is deleted — stop watching silently
      this.fileWatcher?.close()
      this.fileWatcher = null
    })
  }

  /** Absolute path of settings.json — the renderer matches editor tabs against it. */
  getFilePath(): string {
    return this.filePath
  }

  /** Signal the renderer to open settings.json in an editor tab. */
  openInEditor(): void {
    this.emit('openFile', this.filePath)
  }

  /**
   * settings.json as the editor shows it: every secret blanked, so the
   * renderer never receives a stored key (plaintext under the fallback).
   */
  readFileForEditor(): string {
    if (!fs.existsSync(this.filePath)) return '{}'
    const raw = fs.readFileSync(this.filePath, 'utf-8')
    try {
      const parsed = parseSettingsText(raw)
      const redacted = redactSecrets(parsed)
      // Nothing to hide: show the user's text, comments and all.
      const hidden = Object.keys(parsed).some((key) => redacted[key] !== parsed[key])
      return hidden ? JSON.stringify(redacted, null, 2) : raw
    } catch {
      // Unparseable (a bad hand edit): blank secrets in the text itself.
      return raw.replace(SECRET_KEY_ENTRY, '$1""').replace(STORED_SECRET_LITERAL, '""')
    }
  }

  /**
   * Save settings.json from the editor. The editor saw secrets blanked, so a
   * blank secret keeps the value stored on disk; an edit that sets, changes or
   * removes one is refused (they go through SecretsService). Content that
   * doesn't parse is refused too: written as-is it would read back as `{}`, and
   * the next save would wipe every setting and key.
   */
  writeFileContent(content: string): void {
    let incoming: Record<string, unknown>
    try {
      incoming = parseSettingsText(content)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`settings.json isn't valid JSON, so it wasn't saved: ${reason}`)
    }
    const { settings, restored } = restoreRedactedSecrets(incoming, readJsonFile(this.filePath))
    // Nothing to put back: keep the user's text, comments and all.
    writeSettingsFile(
      this.filePath,
      restored.length > 0 ? JSON.stringify(settings, null, 2) : content
    )
  }

  /** Register a callback invoked whenever settings change. Returns an unsubscribe function. */
  onChange(cb: (settings: SettingsSchema) => void): () => void {
    this.on('changed', cb)
    return () => this.off('changed', cb)
  }

  /** Stop the file watcher (call on app quit). */
  stopWatching(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.fileWatcher?.close()
    this.fileWatcher = null
  }

  // ---------------------------------------------------------------------------
  // Migration: electron-store settings.* → settings.json (first launch only)
  // ---------------------------------------------------------------------------

  /**
   * If settings.json does not yet exist but the old electron-store has settings keys,
   * migrate them into the new file format. Runs once on first launch after upgrade.
   * After migration, removes old settings.* keys from electron-store.
   */
  migrateFromStore(storeGet: (key: string) => unknown, storeDelete: (key: string) => void): void {
    if (fs.existsSync(this.filePath)) return

    console.log(
      '[SettingsService] First launch detected — scanning for legacy electron-store settings...'
    )

    // Map old electron-store keys to new flat schema keys
    const KEY_MAP: Array<[string, keyof SettingsSchema]> = [
      ['settings.reopenLastProject', 'startup.reopenLastProject'],
      ['settings.skipDeleteConfirm', 'general.skipDeleteConfirm'],
      ['settings.editor.fontFamily', 'editor.fontFamily'],
      ['settings.editor.fontSize', 'editor.fontSize']
    ]

    // Legacy keys with no destination — swept out of electron-store, not carried
    // over. `editor.theme` named a theme of the previous editor engine and left
    // with it (WS15-9).
    const OBSOLETE_KEYS = ['settings.editor.theme']

    const migrated: Partial<SettingsSchema> = {}
    const keysToClean: string[] = OBSOLETE_KEYS.filter((k) => storeGet(k) !== undefined)

    for (const [storeKey, schemaKey] of KEY_MAP) {
      const val = storeGet(storeKey)

      if (val === undefined || val === null) continue

      // Track all found keys for cleanup regardless of whether the value is non-default
      keysToClean.push(storeKey)

      // Only write to settings.json if the value differs from the new schema default
      if (JSON.stringify(val) === JSON.stringify(SETTINGS_DEFAULTS[schemaKey])) {
        console.log(`[SettingsService] migrate: ${storeKey} is at default — skipping write`)
        continue
      }

      const error = validateValue(schemaKey, val)
      if (error) {
        console.warn(
          `[SettingsService] migrate: ${storeKey} failed validation (${error}) — skipping`
        )
        continue
      }

      ;(migrated as Record<string, unknown>)[schemaKey] = val
      console.log(`[SettingsService] migrate: ${storeKey} → ${schemaKey} = ${JSON.stringify(val)}`)
    }

    if (Object.keys(migrated).length > 0) {
      writeJsonFile(this.filePath, migrated as Record<string, unknown>)
      this.userOverrides = migrated
      console.log(
        `[SettingsService] Migration complete — wrote ${Object.keys(migrated).length} setting(s) to settings.json`
      )
    } else {
      console.log('[SettingsService] Migration complete — no non-default settings found')
    }

    // Remove all migrated keys from electron-store
    for (const key of keysToClean) {
      storeDelete(key)
      console.log(`[SettingsService] migrate: removed legacy key "${key}" from electron-store`)
    }
  }

  // ---------------------------------------------------------------------------
  // Private
  // ---------------------------------------------------------------------------

  private persist(): void {
    writeJsonFile(this.filePath, this.userOverrides as Record<string, unknown>)
  }
}

export const settingsService = new SettingsService()
