// ollamaPullVerify - one guarded download: quarantine first, then check what actually arrived.
import { createHash } from 'node:crypto'
import { formatGiB } from '../../shared/catalog/budget'
import { modelKey } from '../../shared/catalog/modelName'
import { diffChatTemplate } from '../../shared/catalog/templateRisk'
import type { LedgerEntry } from '../../shared/catalog/types'
import { serializeError } from '../../shared/diagnostics'
import type { SecurityOrigin } from '../../shared/security/types'
import { recordDiagnostic } from '../diagnostics/record'
import { SecurityDeniedError } from '../security/securityGate'
import { inspectPull, type PullGateDeps, type PullInspection } from './ollamaPullGate'
import { ollamaLedger, type DaemonModel } from './OllamaLedgerService'
import { blockedReason } from './ollamaYankVerify'

export interface ModelText {
  template?: string
  system?: string
}

export interface PullVerifyDeps extends PullGateDeps {
  show(model: string): Promise<ModelText>
}

/** Only a bundled catalog entry that matches in full, with nothing flagged, skips the review. */
export function verifyPulled(
  plan: PullInspection,
  arrived: DaemonModel,
  text: ModelText | null,
  previous: LedgerEntry | undefined,
  now: string
): LedgerEntry {
  const template = text?.template ?? ''
  const templateHash = text && createHash('sha256').update(template).digest('hex')
  const review = diffChatTemplate({ template, system: text?.system })
  const notes = [...review.notes]
  const matches =
    plan.expectedDigest !== undefined &&
    arrived.digest === plan.expectedDigest &&
    arrived.size === plan.expectedBytes
  if (plan.expectedDigest !== undefined && !matches) {
    notes.unshift('This is not the version Kleron has listed. The publisher changed it.')
  }
  if (templateHash && previous?.templateHash && previous.templateHash !== templateHash) {
    notes.push('The chat template changed since this model was last pulled.')
  }
  const unchanged = previous?.digest !== undefined && previous.digest === arrived.digest
  const blocked = blockedReason(plan.name, arrived.digest)
  if (blocked) notes.unshift(`Kleron blocks this model: ${blocked}`)
  const overridden = plan.versionOverride === true && !unchanged
  if (overridden) {
    notes.push('Fetched past the daemon version check at your request; review before tools.')
  }
  const clean = text !== null && review.flags.length === 0 && !blocked
  const trust =
    blocked || overridden
      ? 'quarantined'
      : unchanged && previous
        ? previous.trust
        : matches && clean
          ? 'tools'
          : 'quarantined'
  return {
    model: arrived.name,
    trust,
    tier: matches ? plan.tier : 'untrusted-community',
    ...(arrived.digest !== undefined && { digest: arrived.digest }),
    sizeBytes: arrived.size,
    ...(templateHash !== null && { templateHash }),
    flags: review.flags,
    notes,
    pulledAt: now,
    ...(unchanged && previous?.reviewedAt && { reviewedAt: previous.reviewedAt }),
    ...(previous?.external && { external: true as const })
  }
}

export class GuardedPull {
  private readonly layers = new Map<string, number>()

  private constructor(
    readonly plan: PullInspection,
    private readonly previous: LedgerEntry | undefined,
    private readonly deps: PullVerifyDeps
  ) {}

  static async begin(
    model: string,
    origin: SecurityOrigin,
    deps: PullVerifyDeps,
    opts: { versionOverride?: boolean } = {}
  ): Promise<GuardedPull> {
    const plan = await inspectPull(model, origin, deps, true, opts)
    if (plan.decision.effect === 'deny') throw new SecurityDeniedError(plan.decision)
    const { baseUrl } = deps
    if (ollamaLedger.isPulling(plan.name, baseUrl)) {
      throw new Error(`${plan.name} is already downloading.`)
    }
    const previous = ollamaLedger.get(plan.name, baseUrl)
    if (plan.preExisting) ollamaLedger.beginUpdate(plan.name, baseUrl)
    else ollamaLedger.beginPull(plan.name, plan.tier, new Date().toISOString(), baseUrl)
    return new GuardedPull(plan, previous, deps)
  }

  /** The size shows up layer by layer. Stops a download that turns out to be too big. */
  onLayer(digest: string | undefined, total: number): void {
    if (!digest || !(total > 0)) return
    this.layers.set(digest, total)
    const { disk, diskApplies, name, decision } = this.plan
    if (!diskApplies || disk.maxBytes === undefined) return
    const bytes = this.totalBytes()
    if (bytes <= disk.maxBytes) return
    throw new SecurityDeniedError({
      ...decision,
      subject: name,
      effect: 'deny',
      code: 'OVER_BUDGET',
      reason: `Stopped: this model is at least ${formatGiB(bytes)}, more than your disk limit allows.`,
      remedy: 'Remove a model or change the limit in Settings → Local Models → Catalog.'
    })
  }

  totalBytes(): number {
    return [...this.layers.values()].reduce((sum, n) => sum + n, 0)
  }

  /** The download worked. If it can't be checked, it simply stays quarantined. */
  async finish(): Promise<void> {
    const { baseUrl } = this.deps
    try {
      const arrived = await this.findArrived()
      if (!arrived) return
      if (this.plan.preExisting) {
        if (arrived.digest) ollamaLedger.acceptUpdate(this.plan.name, arrived.digest, baseUrl)
        return
      }
      const text = await this.deps.show(this.plan.name).catch((err: unknown) => {
        this.report('could not read the chat template of a pulled model', err)
        return null
      })
      const now = new Date().toISOString()
      ollamaLedger.put(verifyPulled(this.plan, arrived, text, this.previous, now), baseUrl)
    } catch (err) {
      this.report('could not check a pulled model; it stays quarantined', err)
    } finally {
      ollamaLedger.endPull(this.plan.name, this.deps.baseUrl)
    }
  }

  /** Puts the old entry back only when the daemon shows that nothing changed. */
  async fail(): Promise<void> {
    const { baseUrl } = this.deps
    try {
      if (this.plan.preExisting) return
      const arrived = await this.findArrived()
      if (!arrived && !this.previous) ollamaLedger.dropPull(this.plan.name, baseUrl)
      else if (this.previous && (!arrived || arrived.digest === this.previous.digest)) {
        ollamaLedger.put(this.previous, baseUrl)
      }
    } catch (err) {
      this.report('could not check a stopped download; it stays quarantined', err)
    } finally {
      ollamaLedger.endPull(this.plan.name, this.deps.baseUrl)
    }
  }

  private async findArrived(): Promise<DaemonModel | undefined> {
    const models = await this.deps.models()
    return models.find((m) => modelKey(m.name) === this.plan.key)
  }

  private report(msg: string, err: unknown): void {
    recordDiagnostic({
      level: 'warn',
      tag: 'ollama:catalog',
      msg,
      data: { model: this.plan.name, error: serializeError(err) }
    })
  }
}
