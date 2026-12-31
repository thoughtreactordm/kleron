// security/auditLog - append-only record of security decisions, plus a diagnostics line on refusals.
import fs from 'node:fs'
import path from 'node:path'
import { createRepeatCollapser, serializeError } from '../../shared/diagnostics'
import type { SecurityDecision } from '../../shared/security/types'
import { recordDiagnostic } from '../diagnostics/record'

const MAX_AUDIT_BYTES = 2 * 1024 * 1024
const repeats = createRepeatCollapser(60_000)

let auditFile: string | null = null

/** Called once at startup with the app's data folder. Until then decisions only reach diagnostics. */
export function openSecurityAudit(userDataDir: string): void {
  auditFile = path.join(userDataDir, 'security', 'audit.jsonl')
}

/** An audit write that fails is reported and never blocks or allows the action itself. */
export function appendAudit(entry: Record<string, unknown>): void {
  if (!auditFile) return
  try {
    fs.mkdirSync(path.dirname(auditFile), { recursive: true })
    if (fs.existsSync(auditFile) && fs.statSync(auditFile).size > MAX_AUDIT_BYTES) {
      fs.renameSync(auditFile, `${auditFile}.1`)
    }
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry })
    fs.appendFileSync(auditFile, `${line}\n`, { encoding: 'utf8', mode: 0o600 })
  } catch (err) {
    const { report } = repeats('audit-write', Date.now())
    if (!report) return
    recordDiagnostic({
      level: 'warn',
      tag: 'security:audit-failed',
      msg: 'could not write the security audit log',
      data: { error: serializeError(err) }
    })
  }
}

/** Every model request asks to load and use tools, so an allow there is not worth a line. */
function isRoutineAllow(d: SecurityDecision): boolean {
  return d.effect === 'allow' && (d.kind === 'model.load' || d.kind === 'model.tools')
}

export function auditDecision(d: SecurityDecision): void {
  if (isRoutineAllow(d)) return
  const key = [d.kind, d.subject, d.code].join(' ')
  const { report, repeats: count } = repeats(key, Date.now())
  if (!report) return
  appendAudit({
    event: 'decision',
    kind: d.kind,
    subject: d.subject,
    origin: d.origin,
    effect: d.effect,
    code: d.code,
    guard: d.guard,
    ...(count ? { repeats: count } : {})
  })
  if (d.effect !== 'deny') return
  recordDiagnostic({
    level: 'warn',
    tag: 'security:denied',
    msg: 'a security check refused an action',
    data: { kind: d.kind, subject: d.subject, origin: d.origin, code: d.code, guard: d.guard }
  })
}
