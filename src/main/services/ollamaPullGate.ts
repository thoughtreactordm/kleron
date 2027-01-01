// ollamaPullGate - every check that runs before a model download, for previews and real pulls alike.
import { randomBytes } from 'node:crypto'
import { isLoopbackUrl } from '../../shared/ollama'
import { planDiskBudget } from '../../shared/catalog/budget'
import { modelKey, parseModelName } from '../../shared/catalog/modelName'
import type { CatalogEntry, DiskVerdict, PullPreview } from '../../shared/catalog/types'
import type {
  ModelPullFacts,
  SecurityDecision,
  SecurityOrigin,
  SecurityRequest
} from '../../shared/security/types'
import { recordDiagnostic } from '../diagnostics/record'
import { daemonIsPatched } from '../security/ollamaGuards'
import '../security/ollamaGuards'
import { SecurityDeniedError, securityGate } from '../security/securityGate'
import { daemonOrigin, ollamaLedger, type DaemonModel } from './OllamaLedgerService'
import { blockedReason } from './ollamaYankVerify'

export interface PullGateDeps {
  baseUrl: string
  models(): Promise<DaemonModel[]>
  daemonVersion(): Promise<string | null>
  freeBytes(): Promise<number | undefined>
  limits(): { budgetMiB: number; reserveMiB: number }
  catalogEntry(key: string): CatalogEntry | undefined
  pendingBytes(): number
}

export interface PullInspection extends PullPreview {
  key: string
  preExisting: boolean
  versionOverride?: boolean
}

/** On another machine only the budget can be enforced: its free space is out of sight. */
export function diskLimitsApply(deps: Pick<PullGateDeps, 'baseUrl' | 'limits'>): boolean {
  return isLoopbackUrl(deps.baseUrl) || deps.limits().budgetMiB > 0
}

const OVERRIDE_TTL_MS = 5 * 60_000
const overrides = new Map<string, { target: string; expiresAt: number }>()
const overrideTarget = (model: string, baseUrl: string): string =>
  `${daemonOrigin(baseUrl)} ${modelKey(model)}`

/** Proof that the user saw the version warning for this model on this server. */
export function issueVersionOverride(model: string, baseUrl: string, now = Date.now()): string {
  for (const [token, o] of overrides) if (o.expiresAt <= now) overrides.delete(token)
  const token = randomBytes(24).toString('base64url')
  overrides.set(token, { target: overrideTarget(model, baseUrl), expiresAt: now + OVERRIDE_TTL_MS })
  return token
}

/** Spends the token, also when it was meant for another model or server. */
export function redeemVersionOverride(
  token: string,
  model: string,
  baseUrl: string,
  now = Date.now()
): boolean {
  const found = overrides.get(token)
  overrides.delete(token)
  return (
    found !== undefined && found.expiresAt > now && found.target === overrideTarget(model, baseUrl)
  )
}

export function managedModels(models: DaemonModel[], baseUrl?: string): DaemonModel[] {
  return models.filter((m) => ollamaLedger.isManaged(m.name, baseUrl))
}

function pullRequest(
  subject: string,
  origin: SecurityOrigin,
  facts: Omit<ModelPullFacts, 'ledgerReadable'>
): SecurityRequest<'model.pull'> {
  const readable = ollamaLedger.isReadable()
  return { kind: 'model.pull', subject, origin, facts: { ...facts, ledgerReadable: readable } }
}

/** Name, blocked list and ledger only. Runs before any network call and throws on a refusal. */
export function assertPullName(input: string, origin: SecurityOrigin): string {
  const parsed = parseModelName(input)
  const facts = parsed.ok
    ? { blockedReason: blockedReason(parsed.name) }
    : { nameError: parsed.reason }
  const subject = parsed.ok ? parsed.name : input.slice(0, 80)
  const decision = securityGate.preview(pullRequest(subject, origin, facts))
  if (decision.effect === 'deny' || !parsed.ok) {
    securityGate.decide(pullRequest(subject, origin, facts))
    throw new SecurityDeniedError(decision)
  }
  return parsed.name
}

export async function currentDisk(
  deps: PullGateDeps,
  models: DaemonModel[],
  candidateBytes?: number,
  replacing?: string
): Promise<DiskVerdict> {
  const managed = managedModels(models, deps.baseUrl)
  const managedBytes = managed.reduce((sum, m) => sum + m.size, 0)
  const evictable = managed
    .filter((m) => replacing === undefined || modelKey(m.name) !== modelKey(replacing))
    .map((m) => ({ model: m.name, sizeBytes: m.size }))
  const remote = !isLoopbackUrl(deps.baseUrl)
  const freeBytes = remote ? undefined : await deps.freeBytes()
  return planDiskBudget({
    ...deps.limits(),
    managedBytes,
    evictable,
    pendingBytes: deps.pendingBytes(),
    ...(remote && { remote }),
    ...(candidateBytes !== undefined && { candidateBytes }),
    ...(freeBytes !== undefined && { freeBytes })
  })
}

/** Reads the daemon and the disk, changes nothing. `record` writes the decision to the audit log. */
export async function inspectPull(
  input: string,
  origin: SecurityOrigin,
  deps: PullGateDeps,
  record: boolean,
  opts: { versionOverride?: boolean } = {}
): Promise<PullInspection> {
  const name = assertPullName(input, origin)
  const key = modelKey(name)
  const models = await deps.models()
  const daemonVersion = await deps.daemonVersion()
  const installed = models.find((m) => modelKey(m.name) === key)
  const managed = ollamaLedger.get(name, deps.baseUrl) !== undefined
  const preExisting = installed !== undefined && !managed
  const entry = deps.catalogEntry(key)
  const upToDate = entry?.digest !== undefined && installed?.digest === entry.digest
  const diskApplies = diskLimitsApply(deps) && !preExisting && !upToDate
  const disk = await currentDisk(deps, models, entry?.sizeBytes, name)
  const versionOverride = opts.versionOverride === true && origin === 'user'
  const request = pullRequest(name, origin, {
    blockedReason: blockedReason(name, entry?.digest),
    daemonVersion,
    ...(versionOverride && { versionOverride: true }),
    ...(diskApplies && { disk })
  })
  const versionOnly =
    !record &&
    origin === 'user' &&
    securityGate.preview(request).code === 'DAEMON_TOO_OLD' &&
    securityGate.preview({ ...request, facts: { ...request.facts, versionOverride: true } })
      .effect !== 'deny'
  const decision: SecurityDecision = record
    ? securityGate.decide(request)
    : securityGate.preview(request)
  const versionBad =
    daemonVersion === null || (daemonVersion !== undefined && !daemonIsPatched(daemonVersion))
  if (record && versionOverride && versionBad && decision.effect !== 'deny') {
    recordDiagnostic({
      src: 'main',
      level: 'warn',
      tag: 'ollama:pull',
      msg: 'fetching despite the daemon version check, at the user request',
      data: { model: name, daemonVersion }
    })
  }
  return {
    name,
    key,
    preExisting,
    ...(versionOverride && versionBad && { versionOverride: true }),
    ...(versionOnly && { overrideToken: issueVersionOverride(name, deps.baseUrl) }),
    managed,
    installed: installed !== undefined,
    tier: entry?.tier ?? 'untrusted-community',
    ...(entry && { expectedBytes: entry.sizeBytes }),
    ...(entry?.digest !== undefined && { expectedDigest: entry.digest }),
    ...(daemonVersion !== null && { daemonVersion }),
    decision,
    disk,
    diskApplies
  }
}
