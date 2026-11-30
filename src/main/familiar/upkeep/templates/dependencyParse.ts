// familiar/upkeep/templates/dependencyParse.ts — pure parsers for audit and
// outdated command output. Each turns tool JSON into deduped findings.
// No child process, no filesystem, no Electron. Keys stay stable across runs.

import type { UpkeepFinding, UpkeepSeverity } from '../../../../shared/familiar/types'

/** npm, pnpm, yarn, pip, uv, poetry, cargo, or go — the prefix on a finding key. */
export type Ecosystem = 'npm' | 'pnpm' | 'yarn' | 'pip' | 'uv' | 'poetry' | 'cargo' | 'go'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A trimmed string, or the decimal form of a finite number (advisory ids). */
function str(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function parseJson(text: string): unknown {
  if (!text.trim()) return undefined
  try {
    return JSON.parse(text)
  } catch {
    // audit output that isn't JSON (a tool error message) yields no findings
    return undefined
  }
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 200)
}

function bullets(parts: readonly unknown[]): string {
  return parts
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .map((part) => `- ${part}`)
    .join('\n')
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const text = str(item)
    return text ? [text] : []
  })
}

function fixedLine(value: unknown): string | undefined {
  const text = str(value) ?? strings(value).join(', ')
  return text ? `fixed: ${text}` : undefined
}

function finish(findings: UpkeepFinding[]): UpkeepFinding[] {
  const seen = new Map<string, UpkeepFinding>()
  for (const finding of findings) if (!seen.has(finding.key)) seen.set(finding.key, finding)
  return [...seen.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

function advisorySeverity(label: string): UpkeepSeverity {
  const normalized = label.toLowerCase()
  return normalized === 'critical' || normalized === 'high' ? 'high' : 'warn'
}

/** GHSA id in the last path segment, ignoring a query or hash. */
function ghsaFromUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  const path = url.split(/[?#]/, 1)[0]?.replace(/\/+$/, '') ?? ''
  return /(?:^|\/)(GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4})$/i.exec(path)?.[1]
}

function advisory(
  eco: Ecosystem,
  pkg: string,
  advisoryId: string,
  severityLabel: string,
  headline: string,
  details: readonly unknown[]
): UpkeepFinding {
  return {
    key: `${eco}:${pkg}@${advisoryId}`,
    severity: advisorySeverity(severityLabel),
    title: oneLine(`${pkg}: ${headline}`),
    body: bullets([`severity: ${severityLabel}`, ...details])
  }
}

function npmFix(fixAvailable: unknown): string | undefined {
  if (!isRecord(fixAvailable)) return undefined
  const name = str(fixAvailable.name)
  const version = str(fixAvailable.version)
  if (name && version) return `fixed: ${name}@${version}`
  if (version) return `fixed: ${version}`
  return undefined
}

/** `npm audit --json` (v7+). One finding per advisory object in `via`; string vias are skipped. */
export function parseNpmAudit(text: string, eco: Ecosystem = 'npm'): UpkeepFinding[] {
  const data = parseJson(text)
  if (!isRecord(data) || !isRecord(data.vulnerabilities)) return []
  const findings: UpkeepFinding[] = []
  for (const [name, value] of Object.entries(data.vulnerabilities)) {
    if (!isRecord(value) || !Array.isArray(value.via)) continue
    const pkg = str(value.name) ?? name
    const direct =
      typeof value.isDirect === 'boolean' ? `direct: ${value.isDirect ? 'yes' : 'no'}` : undefined
    for (const via of value.via) {
      if (!isRecord(via)) continue
      const url = str(via.url)
      const affected = str(via.range) ?? str(value.range)
      findings.push(
        advisory(
          eco,
          pkg,
          ghsaFromUrl(url) ?? str(via.source) ?? 'unknown',
          str(via.severity) ?? str(value.severity) ?? 'warn',
          str(via.title) ?? 'advisory',
          [affected && `affected: ${affected}`, npmFix(value.fixAvailable), url, direct]
        )
      )
    }
  }
  return finish(findings)
}

function v6Advisory(entry: Record<string, unknown>, eco: Ecosystem): UpkeepFinding | undefined {
  const pkg = str(entry.module_name)
  if (!pkg) return undefined
  const affected = str(entry.vulnerable_versions)
  return advisory(
    eco,
    pkg,
    str(entry.github_advisory_id) ?? ghsaFromUrl(str(entry.url)) ?? str(entry.id) ?? 'unknown',
    str(entry.severity) ?? 'warn',
    str(entry.title) ?? 'advisory',
    [affected && `affected: ${affected}`, fixedLine(entry.patched_versions), str(entry.url)]
  )
}

/** `pnpm audit --json` (the npm v6 advisory map). */
export function parsePnpmAudit(text: string): UpkeepFinding[] {
  const data = parseJson(text)
  if (!isRecord(data) || !isRecord(data.advisories)) return []
  const findings: UpkeepFinding[] = []
  for (const value of Object.values(data.advisories)) {
    if (!isRecord(value)) continue
    const finding = v6Advisory(value, 'pnpm')
    if (finding) findings.push(finding)
  }
  return finish(findings)
}

/** Yarn classic `yarn audit --json` NDJSON. Repeated advisories collapse to one finding. */
export function parseYarnAudit(text: string): UpkeepFinding[] {
  if (!text.trim()) return []
  const findings: UpkeepFinding[] = []
  for (const raw of text.split('\n')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      // an NDJSON line that isn't JSON (blank or tool noise) carries no advisory
      continue
    }
    if (
      !isRecord(parsed) ||
      parsed.type !== 'auditAdvisory' ||
      !isRecord(parsed.data) ||
      !isRecord(parsed.data.advisory)
    ) {
      continue
    }
    const finding = v6Advisory(parsed.data.advisory, 'yarn')
    if (finding) findings.push(finding)
  }
  return finish(findings)
}

/** `pip-audit -f json`, including a bare dependency array from older releases. */
export function parsePipAudit(text: string, eco: Ecosystem = 'pip'): UpkeepFinding[] {
  const data = parseJson(text)
  const deps = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.dependencies)
      ? data.dependencies
      : undefined
  if (!deps) return []
  const findings: UpkeepFinding[] = []
  for (const dep of deps) {
    if (!isRecord(dep) || !Array.isArray(dep.vulns)) continue
    const pkg = str(dep.name)
    if (!pkg) continue
    const installed = str(dep.version)
    for (const vuln of dep.vulns) {
      if (!isRecord(vuln)) continue
      findings.push(
        advisory(
          eco,
          pkg,
          str(vuln.id) ?? 'unknown',
          'warn',
          str(vuln.description) ?? str(vuln.id) ?? 'advisory',
          [installed && `installed: ${installed}`, fixedLine(vuln.fix_versions)]
        )
      )
    }
  }
  return finish(findings)
}

/** `cargo audit --json`. Severity stays `warn`; the report's CVSS is not remapped. */
export function parseCargoAudit(text: string): UpkeepFinding[] {
  const data = parseJson(text)
  if (!isRecord(data) || !isRecord(data.vulnerabilities)) return []
  const list = Array.isArray(data.vulnerabilities.list) ? data.vulnerabilities.list : []
  const findings: UpkeepFinding[] = []
  for (const item of list) {
    if (!isRecord(item) || !isRecord(item.advisory)) continue
    const report = item.advisory
    const pkgInfo = isRecord(item.package) ? item.package : undefined
    const pkg = (pkgInfo && str(pkgInfo.name)) || str(report.package)
    if (!pkg) continue
    const versions = isRecord(item.versions) ? item.versions : undefined
    findings.push(
      advisory('cargo', pkg, str(report.id) ?? 'unknown', 'warn', str(report.title) ?? 'advisory', [
        pkgInfo && str(pkgInfo.version) && `installed: ${str(pkgInfo.version)}`,
        fixedLine(versions?.patched),
        str(report.url)
      ])
    )
  }
  return finish(findings)
}

/** Brace-depth split of a JSON object stream. Strings and their escapes are not structure. */
function jsonObjects(text: string): unknown[] {
  const objects: unknown[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        try {
          objects.push(JSON.parse(text.slice(start, i + 1)))
        } catch {
          // A brace-balanced slice can still be invalid JSON.
        }
        start = -1
      }
    }
  }
  return objects
}

/** `govulncheck -json`. One finding per top-of-trace module and OSV id. */
export function parseGovulncheck(text: string): UpkeepFinding[] {
  if (!text.trim()) return []
  const objects = jsonObjects(text)
  const summaries = new Map<string, string>()
  const pending: Record<string, unknown>[] = []
  for (const obj of objects) {
    if (!isRecord(obj)) continue
    if (isRecord(obj.osv)) {
      const id = str(obj.osv.id)
      const summary = str(obj.osv.summary)
      if (id && summary) summaries.set(id, summary)
    }
    if (isRecord(obj.finding)) pending.push(obj.finding)
  }
  const findings: UpkeepFinding[] = []
  for (const finding of pending) {
    const osvId = str(finding.osv)
    const trace = Array.isArray(finding.trace) ? finding.trace : []
    const top = isRecord(trace[0]) ? trace[0] : undefined
    const mod = top ? str(top.module) : undefined
    if (!osvId || !mod) continue
    findings.push(
      advisory('go', mod, osvId, 'warn', summaries.get(osvId) ?? osvId, [
        str(top?.version) && `installed: ${str(top?.version)}`,
        fixedLine(finding.fixed_version)
      ])
    )
  }
  return finish(findings)
}

/** Major and minor, after a leading `v` and range characters (`^~>=<`) are stripped. */
function versionParts(raw: string): { major: number; minor: number } | undefined {
  const match = /^(\d+)(?:\.(\d+))?/.exec(raw.trim().replace(/^[v^~>=<\s]+/i, ''))
  if (!match?.[1]) return undefined
  return { major: Number(match[1]), minor: match[2] === undefined ? 0 : Number(match[2]) }
}

/** True when `latest` is at least one major ahead; pre-1.0 versions compare the minor instead. */
export function majorsBehind(current: string, latest: string): boolean {
  const from = versionParts(current)
  const to = versionParts(latest)
  if (!from || !to) return false
  if (from.major === 0 && to.major === 0) return to.minor > from.minor
  return to.major > from.major
}

function outdated(
  eco: Ecosystem,
  pkg: string,
  current: string | undefined,
  wanted: string | undefined,
  latest: string | undefined
): UpkeepFinding | undefined {
  if (!current || !latest || !majorsBehind(current, latest)) return undefined
  const parts = versionParts(latest)
  if (!parts) return undefined
  const token = parts.major === 0 ? `0.${parts.minor}` : String(parts.major)
  return {
    key: `${eco}:${pkg}@major${token}`,
    severity: 'info',
    title: oneLine(`${pkg} ${current} → ${latest}`),
    body: bullets([`current: ${current}`, wanted && `wanted: ${wanted}`, `latest: ${latest}`])
  }
}

/** `npm outdated --json` (pnpm's `current` / `latest` shape too). Workspace values may be arrays. */
export function parseNpmOutdated(text: string, eco: Ecosystem = 'npm'): UpkeepFinding[] {
  const data = parseJson(text)
  if (!isRecord(data)) return []
  const findings: UpkeepFinding[] = []
  for (const [name, value] of Object.entries(data)) {
    const rows = Array.isArray(value) ? value : [value]
    for (const row of rows) {
      if (!isRecord(row)) continue
      const finding = outdated(eco, name, str(row.current), str(row.wanted), str(row.latest))
      if (finding) findings.push(finding)
    }
  }
  return finish(findings)
}

/** `pip list --outdated --format=json` and `uv pip list --outdated --format json`. */
export function parsePipOutdated(text: string, eco: Ecosystem = 'pip'): UpkeepFinding[] {
  const data = parseJson(text)
  if (!Array.isArray(data)) return []
  const findings: UpkeepFinding[] = []
  for (const row of data) {
    if (!isRecord(row)) continue
    const name = str(row.name)
    if (!name) continue
    const finding = outdated(eco, name, str(row.version), undefined, str(row.latest_version))
    if (finding) findings.push(finding)
  }
  return finish(findings)
}
