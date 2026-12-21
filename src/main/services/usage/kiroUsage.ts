// kiroUsage.ts — Kiro plan credits from `kiro-cli chat --no-interactive /usage`.
//
// Kiro bills in credits against a plan allotment that resets monthly (or on a
// rolling 30 days for some enterprise plans). Nothing in the ACP stream carries
// the account-level figure, and the API behind it (`GetUsageLimits`) needs
// Kiro's bearer token, which Kleron deliberately never holds: sessions run with
// `--auth-method=cli` (spec `kiro-cli-acp-integration`, locked decision 1). So
// the fetcher asks kiro-cli itself and parses the text `/usage` prints:
//
//   Estimated Usage | resets on 2026-11-01 | KIRO FREE
//   Credits (4.31 of 50 covered in plan), 8.6%
//
// The command makes no model call and bills nothing, but each run leaves an
// empty session stub under `~/.kiro/sessions/cli`. It runs from a dedicated temp
// directory so those stubs never surface in a project's resume list, and the
// fetcher's activity gap keeps the count low.

import { execFile } from '../../platform/process'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describeWindowMinutes, makeUsageSnapshot } from '@shared/providerUsage'
import type { ProviderUsageCredits, ProviderUsageWindow } from '@shared/providerUsage'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { resolveSpawnTarget } from '../../platform/executable'
import type { ProviderUsageFetcher } from './types'

export const KIRO_USAGE_ARGV = ['chat', '--no-interactive', '/usage']
const KIRO_USAGE_TIMEOUT_MS = 20_000
/** The allotment moves slowly and every run leaves a stub, so refresh at most this often on activity. */
const KIRO_ACTIVITY_MIN_GAP_MS = 10 * 60 * 1000
/** Background checks for the bottom bar: a monthly allotment barely moves in a few hours. */
export const KIRO_BACKGROUND_MIN_GAP_MS = 4 * 60 * 60 * 1000
const ALLOTMENT_WINDOW_MINUTES = 30 * 24 * 60
const DAY_MS = 24 * 60 * 60 * 1000

export interface ParsedKiroUsage {
  planName: string | null
  windows: ProviderUsageWindow[]
  credits: ProviderUsageCredits[]
}

export type KiroUsageOutcome =
  | { ok: true; output: string }
  | { ok: false; notInstalled?: boolean; output: string; message: string }

export interface KiroUsageFetcherOptions {
  /** Runs `kiro-cli chat --no-interactive /usage`; injected by tests. */
  runUsageCommand?: () => Promise<KiroUsageOutcome>
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
}

function toNumber(raw: string | undefined): number | null {
  if (!raw) return null
  const value = Number(raw.replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

/** `2026-11-01` → that day's midnight UTC; anything else Date.parse understands, or null. */
function parseResetDate(raw: string | undefined): number | null {
  const text = raw?.trim()
  if (!text) return null
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? ms : null
}

/** True when kiro-cli's output says there is no usable login. */
export function isKiroSignedOut(output: string): boolean {
  return /not logged in|login session has expired|log in again/i.test(stripAnsi(output))
}

/**
 * Parse `/usage` text into a snapshot's plan, allotment window and credits, or
 * null when the plan's credit line is missing (an unknown format must not turn
 * into a made-up 0%).
 */
export function parseKiroUsage(output: string, now: number): ParsedKiroUsage | null {
  const text = stripAnsi(output)
  const credits = /Credits\s*\(\s*([\d.,]+)\s+of\s+([\d.,]+)/i.exec(text)
  const used = toNumber(credits?.[1])
  const total = toNumber(credits?.[2])
  if (used == null || total == null) return null

  const header = /Estimated Usage\s*\|\s*resets on\s+([^|\n]+?)\s*(?:\|\s*([^\n]+?))?\s*$/im.exec(
    text
  )
  const daysLeft = toNumber(/\((\d+)\s+days?\s+left\)/i.exec(text)?.[1])
  const resetsAt =
    parseResetDate(header?.[1]) ?? (daysLeft != null ? now + daysLeft * DAY_MS : null)
  const plan = header?.[2]?.trim()

  const reported = toNumber(/\)\s*,\s*([\d.]+)\s*%/.exec(text)?.[1])
  const percentUsed = Math.min(100, Math.max(0, reported ?? (total > 0 ? (used / total) * 100 : 0)))
  const meta = describeWindowMinutes(ALLOTMENT_WINDOW_MINUTES)

  return {
    planName: plan || null,
    windows: [
      {
        id: 'credits',
        label: 'Credits',
        subtitle: `${meta.label} plan allotment`,
        percentUsed,
        resetsAt,
        windowMinutes: ALLOTMENT_WINDOW_MINUTES
      }
    ],
    credits: [
      {
        label: 'Plan credits',
        unit: 'credits',
        balance: Math.max(0, total - used),
        total,
        spent: used
      }
    ]
  }
}

/** Spawn kiro-cli the way the ACP adapter does: login-shell PATH, Windows shims resolved. */
async function runKiroUsageCommand(): Promise<KiroUsageOutcome> {
  const cwd = join(tmpdir(), 'kleron-kiro-usage')
  await mkdir(cwd, { recursive: true })
  const target = resolveSpawnTarget('kiro-cli', KIRO_USAGE_ARGV)
  return new Promise((resolve) => {
    execFile(
      target.command,
      target.args,
      { cwd, env: buildAgentSpawnEnv(), timeout: KIRO_USAGE_TIMEOUT_MS, windowsHide: true },
      (err, stdout, stderr) => {
        const output = `${stdout}\n${stderr}`
        if (!err) return resolve({ ok: true, output })
        const code = (err as NodeJS.ErrnoException).code
        resolve({
          ok: false,
          notInstalled: code === 'ENOENT',
          output,
          message: err.killed
            ? 'kiro-cli /usage timed out'
            : `kiro-cli /usage failed (${code ?? 'error'})`
        })
      }
    )
  })
}

export function createKiroUsageFetcher(
  options: KiroUsageFetcherOptions = {}
): ProviderUsageFetcher {
  const run = options.runUsageCommand ?? runKiroUsageCommand
  return {
    brand: 'kiro',
    activityMinGapMs: KIRO_ACTIVITY_MIN_GAP_MS,
    backgroundMinGapMs: KIRO_BACKGROUND_MIN_GAP_MS,
    async fetch(ctx) {
      const base = { updatedAt: ctx.now, source: 'cli-command' as const }
      const outcome = await run()
      if (isKiroSignedOut(outcome.output)) {
        return makeUsageSnapshot('kiro', {
          ...base,
          signedOut: true,
          error: 'Kiro is not signed in. Run `kiro-cli login` in a terminal.'
        })
      }
      if (!outcome.ok) {
        ctx.log(outcome.message)
        return makeUsageSnapshot('kiro', {
          ...base,
          error: outcome.notInstalled
            ? 'Kiro CLI not found on PATH. Install it to see plan credits.'
            : `${outcome.message}. Run \`kiro-cli chat --no-interactive /usage\` in a terminal to check.`
        })
      }
      const parsed = parseKiroUsage(outcome.output, ctx.now)
      if (!parsed) {
        ctx.log('unrecognised /usage output')
        return makeUsageSnapshot('kiro', {
          ...base,
          error: 'Could not read Kiro plan credits: kiro-cli /usage printed an unrecognised format.'
        })
      }
      return makeUsageSnapshot('kiro', { ...base, available: true, ...parsed })
    }
  }
}
