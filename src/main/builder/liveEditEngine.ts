import { randomUUID } from 'crypto'
import type {
  ApplyResult,
  CapabilityTier,
  HmrOutcome,
  ProposeEditInput,
  ProposeEditResult,
  UndoResult
} from '@shared/builder/types/proposeEdit'
import { tierRank } from '@shared/builder/capability/ladder'
import {
  classifyBlastRadius,
  type ClassificationResult
} from './blastRadiusClassifier'
import type { SelectedElement } from '@shared/builder/types'

export interface TierUpgradeLogEntry {
  selectionId: string
  oldTier: CapabilityTier
  newTier: CapabilityTier
  timestamp: number
}

interface StagedProposal {
  proposalId: string
  input: ProposeEditInput
  resolvedTier: CapabilityTier
  classification: ClassificationResult
  selectionId: string
  activeTier: CapabilityTier
  createdAt: number
}

export class LiveEditEngine {
  private staged: Map<string, StagedProposal> = new Map()
  private tierUpgradeLog: TierUpgradeLogEntry[] = []

  propose(
    input: ProposeEditInput,
    selection: SelectedElement,
    selectionId: string
  ): ProposeEditResult {
    if (input.range.startLine < 1 || input.range.endLine < input.range.startLine) {
      throw new Error('Invalid edit range')
    }

    const classification = classifyBlastRadius(input)
    const modelTier = input.capabilityScope
    const resolvedTier =
      tierRank(modelTier) > tierRank(classification.tier) ? modelTier : classification.tier

    if (resolvedTier === 'architecture') {
      throw new ArchitectureTierError(
        'architecture-tier edits are not supported in Phase X v1. Multi-file edits are deferred to Phase X+1.'
      )
    }

    const activeTier = selection.permissionTier
    const proposalId = randomUUID()

    const staged: StagedProposal = {
      proposalId,
      input,
      resolvedTier,
      classification,
      selectionId,
      activeTier,
      createdAt: Date.now()
    }
    this.staged.set(proposalId, staged)

    const tierGate =
      tierRank(resolvedTier) > tierRank(activeTier)
        ? {
            activeTier,
            requiredTier: resolvedTier,
            reason: classification.reason
          }
        : null

    return { proposalId, resolvedTier, tierGate }
  }

  apply(_proposalId: string): Promise<ApplyResult> {
    // Apply path (stash → write → HMR) lands in the applyStateMachine card.
    // Stub: validates proposal exists and is staged.
    const proposal = this.staged.get(_proposalId)
    if (!proposal) {
      throw new Error(`No staged proposal with id="${_proposalId}"`)
    }
    this.staged.delete(_proposalId)

    const result: ApplyResult = {
      proposalId: _proposalId,
      stashRef: 'stash@{0}',
      writtenBytes: Buffer.byteLength(proposal.input.newText, 'utf-8'),
      hmrOutcome: { kind: 'success', durationMs: 0 } as HmrOutcome,
      finalState: 'applied'
    }
    return Promise.resolve(result)
  }

  discard(proposalId: string): void {
    if (!this.staged.has(proposalId)) {
      throw new Error(`No staged proposal with id="${proposalId}"`)
    }
    this.staged.delete(proposalId)
  }

  undo(_proposalId: string): Promise<UndoResult> {
    // Full undo (git stash pop) lands in the applyStateMachine card.
    const result: UndoResult = {
      proposalId: _proposalId,
      stashRef: 'stash@{0}',
      success: true,
      hmrOutcome: { kind: 'success', durationMs: 0 }
    }
    return Promise.resolve(result)
  }

  upgradeTier(proposalId: string, newTier: CapabilityTier, selectionId: string): void {
    const proposal = this.staged.get(proposalId)
    if (!proposal) {
      throw new Error(`No staged proposal with id="${proposalId}"`)
    }

    const oldTier = proposal.activeTier
    if (tierRank(newTier) <= tierRank(oldTier)) {
      throw new Error(
        `Tier upgrade must be to a higher tier. Current: ${oldTier}, requested: ${newTier}`
      )
    }

    if (tierRank(proposal.resolvedTier) > tierRank(newTier)) {
      throw new Error(
        `Upgraded tier ${newTier} still insufficient for resolved tier ${proposal.resolvedTier}`
      )
    }

    proposal.activeTier = newTier

    this.tierUpgradeLog.push({
      selectionId,
      oldTier,
      newTier,
      timestamp: Date.now()
    })
  }

  getStaged(proposalId: string): StagedProposal | undefined {
    return this.staged.get(proposalId)
  }

  hasInflight(): boolean {
    return this.staged.size > 0
  }

  clearForSelection(selectionId: string): void {
    for (const [id, proposal] of this.staged) {
      if (proposal.selectionId === selectionId) {
        this.staged.delete(id)
      }
    }
  }

  getTierUpgradeLog(): readonly TierUpgradeLogEntry[] {
    return this.tierUpgradeLog
  }
}

export class ArchitectureTierError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ArchitectureTierError'
  }
}

let engineInstance: LiveEditEngine | null = null

export function getLiveEditEngine(): LiveEditEngine {
  if (!engineInstance) {
    engineInstance = new LiveEditEngine()
  }
  return engineInstance
}
