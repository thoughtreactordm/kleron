// One append-only JSONL log owned by main; the sandboxed renderer has no disk, so reports cross
// over these channels. Fire-and-forget (`ipcRenderer.send`) so logging never blocks or throws.
// REPORT_SYNC is the exception, for the entry just before a reload, where an async send would die
// with the document.

export const DIAG_CHANNELS = {
  /** renderer → main, fire-and-forget. Payload: DiagReport. */
  REPORT: 'diag:report',
  /** renderer → main, synchronous. Only for the entry right before a reload. */
  REPORT_SYNC: 'diag:reportSync',
  /** renderer → main. Returns the in-memory tail of the log (DiagDump). */
  DUMP: 'diag:dump',
  /** renderer → main. Returns the on-disk log path. */
  LOG_PATH: 'diag:logPath',
  /** renderer → main. Captures and scrubs a BugReportBundle from the ring buffer. */
  CAPTURE_BUG_REPORT: 'diag:captureBugReport'
} as const

export type DiagLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * Source of an entry: `main` is the Node side (console tee, process hooks); `window` is Electron's
 * view of a BrowserWindow (console-message, crashes, loads); `renderer` is a structured report the
 * page itself sent.
 */
export type DiagSource = 'main' | 'window' | 'renderer'

export interface DiagEntry {
  /** ISO timestamp, stamped by main. */
  ts: string
  src: DiagSource
  level: DiagLevel
  /** Dotted/colon namespace, e.g. `vue:error`, `hmr:update`, `window:render-process-gone`. */
  tag: string
  msg: string
  data?: Record<string, unknown>
  /** `webContents.id`, present for window and renderer entries. */
  wc?: number
  /** Renderer page epoch: a fresh random id per document load. */
  epoch?: string
  /** HMR generation within the epoch — how many Vite updates the page has absorbed. */
  hmr?: number
}

/** What the renderer sends; main stamps `ts`, `src` and `wc`. */
export type DiagReport = Pick<DiagEntry, 'level' | 'tag' | 'msg'> &
  Partial<Pick<DiagEntry, 'data' | 'epoch' | 'hmr'>>

export interface DiagDump {
  entries: DiagEntry[]
  /** Entries evicted from the in-memory ring since startup (the file still has them). */
  dropped: number
  filePath: string
  sinkDropped?: number
  bytes?: number
  writable?: boolean
}

/** Per-entry message budget. Stack traces live in `data`, which has its own cap. */
export const DIAG_MAX_MSG_CHARS = 2000
/** Per-string budget inside `data`. */
export const DIAG_MAX_DATA_STRING_CHARS = 6000

/**
 * Renderer re-logs of errors it already reported structurally carry this prefix
 * on the console so the window `console-message` forwarder can skip them and
 * the file does not get every error twice.
 */
export const DIAG_CONSOLE_PREFIX = '[diag]'

export interface SerializedError {
  name: string
  message: string
  stack?: string
  code?: string | number
  errno?: string | number
  syscall?: string
  path?: string
  hostname?: string
  port?: string | number
  cause?: SerializedError
  errors?: Array<{ name: string; message: string }>
}

const JSON_SOURCE_RE = /, (?:\.\.\.)?".*?"(?:\.\.\.)? is not valid JSON/gs

function redactJsonSource(text: string): string {
  return text.includes('is not valid JSON')
    ? text.replace(JSON_SOURCE_RE, ', <source omitted> is not valid JSON')
    : text
}

function serializeErrorDepth(err: unknown, depth: number): SerializedError {
  const pick = (o: Record<string, unknown>, key: string): string | number | undefined => {
    const v = o[key]
    return typeof v === 'string' || typeof v === 'number' ? v : undefined
  }
  const extra = (o: Record<string, unknown>): Partial<SerializedError> => {
    const out: Partial<SerializedError> = {}
    const code = pick(o, 'code')
    if (code !== undefined) out.code = code
    const errno = pick(o, 'errno')
    if (errno !== undefined) out.errno = errno
    const syscall = pick(o, 'syscall')
    if (typeof syscall === 'string') out.syscall = syscall
    const p = pick(o, 'path')
    if (typeof p === 'string') out.path = p
    const hostname = pick(o, 'hostname')
    if (typeof hostname === 'string') out.hostname = hostname
    const port = pick(o, 'port')
    if (port !== undefined) out.port = port
    if (depth < 2 && o.cause !== undefined && o.cause !== err) {
      out.cause = serializeErrorDepth(o.cause, depth + 1)
    }
    if (Array.isArray(o.errors)) {
      out.errors = o.errors.slice(0, 10).map((e) => {
        const s = serializeErrorDepth(e, depth + 1)
        return { name: s.name, message: s.message }
      })
    }
    return out
  }
  if (err instanceof Error) {
    return {
      name: err.name,
      message: redactJsonSource(err.message),
      ...(err.stack ? { stack: redactJsonSource(err.stack) } : {}),
      ...extra(err as unknown as Record<string, unknown>)
    }
  }
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>
    return {
      name: typeof o.name === 'string' ? o.name : 'Object',
      message: typeof o.message === 'string' ? o.message : safeString(err),
      ...(typeof o.stack === 'string' ? { stack: o.stack } : {}),
      ...extra(o)
    }
  }
  return { name: typeof err, message: safeString(err) }
}

export function serializeError(err: unknown): SerializedError {
  return serializeErrorDepth(err, 0)
}

export function truncateText(value: unknown, max: number = DIAG_MAX_MSG_CHARS): string {
  const text = safeString(value)
  return text.length > max ? `${text.slice(0, max)}… (truncated ${text.length - max} chars)` : text
}

function safeString(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * Sliding-window cap for high-frequency reports (long tasks, main-process
 * stalls): allows at most `limit` calls per `windowMs`, so a startup burst
 * can't flood the ring. Returns whether this call may report.
 */
export function createReportBudget(limit: number, windowMs: number): (now: number) => boolean {
  const recent: number[] = []
  return (now) => {
    while (recent.length > 0 && now - recent[0] >= windowMs) recent.shift()
    if (recent.length >= limit) return false
    recent.push(now)
    return true
  }
}

/**
 * One log line per cause, with a count, for failures that repeat. The first occurrence of a key
 * reports; repeats within `windowMs` of the last report are only counted, and the next one after
 * the window reports with `repeats` set. Keys are evicted oldest-first past `maxKeys`.
 */
export interface RepeatCollapser {
  (key: string, now: number): { report: boolean; repeats: number }
  /** Drain and return any keys holding suppressed repeats > 0 (e.g. on process exit). */
  flush(): Array<{ key: string; repeats: number }>
}

export function createRepeatCollapser(windowMs: number, maxKeys = 200): RepeatCollapser {
  const seen = new Map<string, { at: number; held: number }>()
  const collapse = ((key: string, now: number) => {
    const entry = seen.get(key)
    if (entry && now - entry.at < windowMs) {
      entry.held++
      return { report: false, repeats: 0 }
    }
    const repeats = entry?.held ?? 0
    seen.delete(key)
    seen.set(key, { at: now, held: 0 })
    if (seen.size > maxKeys) {
      const oldest = seen.keys().next().value
      if (oldest !== undefined) seen.delete(oldest)
    }
    return { report: true, repeats }
  }) as RepeatCollapser
  collapse.flush = () => {
    const flushed: Array<{ key: string; repeats: number }> = []
    for (const [key, entry] of seen) {
      if (entry.held > 0) {
        flushed.push({ key, repeats: entry.held })
        entry.held = 0
      }
    }
    return flushed
  }
  return collapse
}

const LEVELS: ReadonlySet<string> = new Set<DiagLevel>(['debug', 'info', 'warn', 'error'])

export function isDiagLevel(value: unknown): value is DiagLevel {
  return typeof value === 'string' && LEVELS.has(value)
}

/**
 * Coerce an untrusted IPC payload into a DiagReport, or null if it is not one.
 * Logging must never throw, so this validates by dropping rather than by failing.
 */
export function sanitizeReport(input: unknown): DiagReport | null {
  if (!input || typeof input !== 'object') return null
  const o = input as Record<string, unknown>
  if (!isDiagLevel(o.level) || typeof o.tag !== 'string' || o.tag.length === 0) return null
  const report: DiagReport = {
    level: o.level,
    tag: truncateText(o.tag, 80),
    msg: truncateText(o.msg)
  }
  if (o.data && typeof o.data === 'object' && !Array.isArray(o.data)) {
    report.data = compactData(o.data as Record<string, unknown>)
  }
  if (typeof o.epoch === 'string') report.epoch = o.epoch.slice(0, 16)
  if (typeof o.hmr === 'number' && Number.isFinite(o.hmr)) report.hmr = o.hmr
  return report
}

/**
 * Key names whose value is masked before it reaches the log. Matched on the key name, never the
 * value, so known-sensitive fields (MCP bearer tokens, Antigravity CSRF tokens) are caught without
 * hiding ordinary debug data that looks credential-shaped.
 */
const SENSITIVE_KEY_PATTERN = /token|csrf|bearer|authorization|api[-_]?key|secret|password/i

const TOKEN_COUNT_KEY_PATTERN = /(?:.tokens|tokens?[-_]?count)$/i
const CREDENTIAL_KEY_PATTERN =
  /csrf|bearer|authorization|api[-_]?key|secret|password|auth|access|refresh|session/i

function isTokenCount(key: string, value: unknown): boolean {
  return (
    Number.isFinite(value) && TOKEN_COUNT_KEY_PATTERN.test(key) && !CREDENTIAL_KEY_PATTERN.test(key)
  )
}

function redactValue(value: unknown): unknown {
  if (value === null || value === undefined) return value
  if (Array.isArray(value)) return value.map(() => '[redacted]')
  return '[redacted]'
}

/**
 * Bounds strings inside `data` (depth-limited) so one entry cannot grow to a megabyte, and redacts
 * sensitive-named values. This is the single point every entry passes through before it is written
 * (DiagnosticsLog.record) or accepted from the renderer (sanitizeReport).
 */
export const DIAG_MAX_DATA_KEYS = 50

export function compactData(data: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data).slice(0, DIAG_MAX_DATA_KEYS)) {
    out[key] =
      SENSITIVE_KEY_PATTERN.test(key) && !isTokenCount(key, value)
        ? redactValue(value)
        : compactValue(value, depth)
  }
  return out
}

function compactValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return truncateText(value, DIAG_MAX_DATA_STRING_CHARS)
  if (value === null || typeof value !== 'object') return value
  if (depth >= 3) return truncateText(value, 200)
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => compactValue(v, depth + 1))
  if (value instanceof Error) return serializeError(value)
  return compactData(value as Record<string, unknown>, depth + 1)
}

export function truncateWithFlag(
  value: unknown,
  max: number
): { text: string; truncated: boolean } {
  const text = safeString(value)
  return text.length > max
    ? { text: text.slice(0, max), truncated: true }
    : { text, truncated: false }
}
