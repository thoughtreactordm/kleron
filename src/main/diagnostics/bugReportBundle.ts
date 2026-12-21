// =============================================================================
// bugReportBundle — scrubbed diagnostics snapshot for Bug Reporting (WS56-9).
// =============================================================================
// Pure Node: no Electron import, so it is unit-testable directly against a
// `DiagnosticsLog` instance with fake paths and secrets. `diagnosticsHandlers`
// supplies the live Electron metadata (version, platform, active settings).
// =============================================================================

import crypto from 'crypto'
import os from 'os'
import {
  DEFAULT_BUG_REPORT_TAIL_LINES,
  type BugReportBundle,
  type BugReportErrorContext
} from '@shared/bugReport'
import type { DiagnosticsLog } from './DiagnosticsLog'

export interface ScrubOptions {
  /** User's home directory (defaults to `os.homedir()`). Pass `''` to disable. */
  homeDir?: string
  /** Workspace / project folder absolute paths to mask as `<workspace>`. */
  workspacePaths?: readonly string[]
}

export interface ScrubResult {
  text: string
  redactionCount: number
}

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Generate literal path variants that may appear in plain text, JSONL strings
 * (double-escaped backslashes on Windows), or `file://` URLs (percent-encoded
 * spaces). Sorted longest-first so more specific encodings match first.
 */
function pathVariants(rawPath: string): string[] {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, '')
  if (trimmed.length < 3) return []

  const variants = new Set<string>()
  const posix = trimmed.replace(/\\/g, '/')
  const win = trimmed.replace(/\//g, '\\')
  variants.add(trimmed)
  variants.add(posix)
  if (win !== posix) {
    variants.add(win)
    // Inside JSON.stringify() lines, Windows backslashes are doubled (`C:\\Users\\...`).
    variants.add(win.replace(/\\/g, '\\\\'))
  }
  const encodedPosix = posix
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
    .replace(/%3A/gi, ':')
  if (encodedPosix !== posix) variants.add(encodedPosix)

  return [...variants].sort((a, b) => b.length - a.length)
}

function isCaseInsensitivePath(p: string): boolean {
  return process.platform === 'win32' || /^[A-Za-z]:[\\/]/.test(p)
}

const AUTH_HEADER_RE =
  /(["']?authorization["']?\s*[:=]\s*["']?)(?:bearer|basic|token)\s+(?!\[REDACTED)[^\s"',;}\]]+/gi
const BEARER_TOKEN_RE = /\bBearer\s+(?!\[REDACTED)[A-Za-z0-9._~+/=-]{8,}/g
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
const API_KEY_PATTERNS: readonly RegExp[] = [
  /\bsk-(?:proj-|ant-(?:api\d+-)?|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g
]
const EMAIL_RE =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g
const LOCAL_IPV4_RE =
  /(?<![0-9.])(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})(?![0-9.])/g

function validIpv4(candidate: string): boolean {
  const parts = candidate.split('.')
  if (parts.length !== 4) return false
  return parts.every((octet) => {
    const n = Number(octet)
    return Number.isInteger(n) && n >= 0 && n <= 255
  })
}

/**
 * Mandatory scrubber for bug-report payloads. Masks workspace absolute paths,
 * home directory paths, Authorization headers, Bearer tokens, JWTs, common API
 * keys (`sk-*`, `ghp_*`, `gho_*`, `AIza*`, `xox*`, `AKIA*`), emails, and
 * local/private IPv4 addresses, counting every replacement.
 */
export function scrubBugReportText(input: string, opts: ScrubOptions = {}): ScrubResult {
  if (!input) return { text: input, redactionCount: 0 }

  let text = input
  let redactionCount = 0

  const replaceCounted = (
    pattern: RegExp,
    replacement: string | ((...args: string[]) => string)
  ): void => {
    text = text.replace(pattern, (...args) => {
      const match = args[0] as string
      const out =
        typeof replacement === 'function' ? replacement(...(args as string[])) : replacement
      if (out !== match) redactionCount += 1
      return out
    })
  }

  // 1. Workspace absolute paths first (most specific; often nested under homeDir).
  const workspaces = [...(opts.workspacePaths ?? [])]
    .map((p) => p.trim().replace(/[\\/]+$/, ''))
    .filter((p) => p.length >= 3)
    .sort((a, b) => b.length - a.length)

  for (const ws of workspaces) {
    const flags = isCaseInsensitivePath(ws) ? 'gi' : 'g'
    for (const variant of pathVariants(ws)) {
      replaceCounted(new RegExp(escapeRegex(variant), flags), '<workspace>')
    }
  }

  // 2. Home directory.
  const homeDir = opts.homeDir !== undefined ? opts.homeDir : os.homedir()
  if (homeDir && homeDir.trim().length >= 3) {
    const flags = isCaseInsensitivePath(homeDir) ? 'gi' : 'g'
    for (const variant of pathVariants(homeDir)) {
      replaceCounted(new RegExp(escapeRegex(variant), flags), '<home>')
    }
  }

  // 3. Authorization headers, Bearer tokens, JWTs, API keys.
  replaceCounted(AUTH_HEADER_RE, (_m, prefix) => `${prefix}[REDACTED_AUTH]`)
  replaceCounted(BEARER_TOKEN_RE, 'Bearer [REDACTED_TOKEN]')
  replaceCounted(JWT_RE, '[REDACTED_JWT]')
  for (const keyRe of API_KEY_PATTERNS) {
    replaceCounted(keyRe, '[REDACTED_KEY]')
  }

  // 4. Email addresses.
  replaceCounted(EMAIL_RE, '[REDACTED_EMAIL]')

  // 5. Local / private IPv4 addresses.
  replaceCounted(LOCAL_IPV4_RE, (match) => (validIpv4(match) ? '[REDACTED_IP]' : match))

  return { text, redactionCount }
}

export interface BuildBugReportBundleOptions {
  log: DiagnosticsLog
  appVersion: string
  electronVersion: string
  platform: NodeJS.Platform
  arch: string
  experienceMode: string
  activePanel?: string
  workspacePaths?: readonly string[]
  homeDir?: string
  error?: BugReportErrorContext
  tailLines?: number
  diagnosticsConfig?: { mode: string; enabled: boolean; consoleTee: boolean }
  /** Deterministic overrides for tests. */
  id?: string
  capturedAt?: string
}

/**
 * Capture the tail of `DiagnosticsLog.dump()` and scrub all sensitive paths,
 * tokens, emails, and local IPs before returning a `BugReportBundle`.
 */
export function selectBundleEntries(
  ring: readonly import('@shared/diagnostics').DiagEntry[],
  cap: number,
  hasError: boolean
): typeof ring {
  const limited = Math.max(1, Math.min(cap, 500))
  if (!hasError || ring.length <= limited) return ring.slice(-limited)
  let lastBad = -1
  for (let i = ring.length - 1; i >= 0; i--) {
    if (ring[i].level === 'warn' || ring[i].level === 'error') {
      lastBad = i
      break
    }
  }
  if (lastBad < 0) return ring.slice(-limited)
  const half = Math.ceil(limited / 2)
  const start = Math.max(0, Math.min(lastBad, ring.length - half))
  const picked = new Set<number>()
  for (let i = start; i < Math.min(ring.length, start + half); i++) picked.add(i)
  for (let i = Math.max(0, ring.length - (limited - picked.size)); i < ring.length; i++)
    picked.add(i)
  return [...picked]
    .sort((a, b) => a - b)
    .slice(-limited)
    .map((i) => ring[i])
}

export function buildBugReportBundle(opts: BuildBugReportBundleOptions): BugReportBundle {
  const tailLines = Math.max(1, Math.min(opts.tailLines ?? DEFAULT_BUG_REPORT_TAIL_LINES, 500))
  const dump = opts.log.dump()
  const selected = selectBundleEntries(dump.entries, tailLines, !!opts.error)
  const rawTail = selected.map((entry) => JSON.stringify(entry)).join('\n')
  const byLevel: Record<string, number> = {}
  const tagCounts = new Map<string, number>()
  for (const e of dump.entries) {
    byLevel[e.level] = (byLevel[e.level] ?? 0) + 1
    tagCounts.set(e.tag, (tagCounts.get(e.tag) ?? 0) + 1)
  }
  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([tag, count]) => ({ tag, count }))

  const scrubOpts: ScrubOptions = {
    homeDir: opts.homeDir,
    workspacePaths: opts.workspacePaths
  }

  let totalRedactions = 0
  const scrubbedTail = scrubBugReportText(rawTail, scrubOpts)
  totalRedactions += scrubbedTail.redactionCount

  let scrubbedError: BugReportErrorContext | undefined
  if (opts.error) {
    const titleRes = scrubBugReportText(opts.error.title, scrubOpts)
    totalRedactions += titleRes.redactionCount

    let description: string | undefined
    if (opts.error.description !== undefined) {
      const descRes = scrubBugReportText(opts.error.description, scrubOpts)
      totalRedactions += descRes.redactionCount
      description = descRes.text
    }

    let stack: string | undefined
    if (opts.error.stack !== undefined) {
      const stackRes = scrubBugReportText(opts.error.stack, scrubOpts)
      totalRedactions += stackRes.redactionCount
      stack = stackRes.text
    }

    scrubbedError = {
      title: titleRes.text,
      ...(description !== undefined ? { description } : {}),
      ...(stack !== undefined ? { stack } : {})
    }
  }

  return {
    id: opts.id ?? crypto.randomUUID(),
    capturedAt: opts.capturedAt ?? new Date().toISOString(),
    appVersion: opts.appVersion,
    electronVersion: opts.electronVersion,
    platform: opts.platform,
    arch: opts.arch,
    experienceMode: opts.experienceMode,
    ...(opts.activePanel ? { activePanel: opts.activePanel } : {}),
    ...(scrubbedError ? { error: scrubbedError } : {}),
    diagnosticsTail: scrubbedTail.text,
    redactionCount: totalRedactions,
    diagnosticsMeta: {
      ringDropped: dump.dropped,
      sinkDropped: dump.sinkDropped ?? 0,
      logWritable: dump.writable ?? false,
      logBytes: dump.bytes ?? 0,
      osRelease: os.release(),
      byLevel,
      topTags,
      ...(opts.diagnosticsConfig ? { diagnosticsConfig: opts.diagnosticsConfig } : {})
    }
  }
}
