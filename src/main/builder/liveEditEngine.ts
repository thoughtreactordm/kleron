import { randomUUID } from 'crypto'
import type {
  ApplyResult,
  CapabilityTier,
  ProposeEditInput,
  ProposeEditResult,
  UndoResult
} from '@shared/builder/types/proposeEdit'
import { tierRank } from '@shared/builder/capability/ladder'
import { classifyBlastRadius, type ClassificationResult } from './blastRadiusClassifier'
import type { SelectedElement } from '@shared/builder/types'
import { settingsService } from '../services/SettingsService'
import { getPreviewSessionManager } from './PreviewSessionManager'
import { runApplyStateMachine, runUndoStateMachine } from './applyStateMachine'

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
  /** Absolute path to the git worktree root, captured at propose time. */
  projectRoot: string
  createdAt: number
}

/** Record of the most-recently applied proposal, retained for the `u` undo handler. */
interface AppliedRecord {
  proposalId: string
  stashRef: string
  editedFile: string
  projectRoot: string
  sessionId: string
}

export class LiveEditEngine {
  private staged: Map<string, StagedProposal> = new Map()
  private tierUpgradeLog: TierUpgradeLogEntry[] = []
  /** Single-level undo stack (depth 1 in v1). */
  private lastApplied: AppliedRecord | null = null

  propose(
    input: ProposeEditInput,
    selection: SelectedElement,
    selectionId: string,
    projectRoot: string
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
      projectRoot,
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

  async apply(proposalId: string, sessionId: string): Promise<ApplyResult> {
    const proposal = this.staged.get(proposalId)
    if (!proposal) {
      throw new Error(`No staged proposal with id="${proposalId}"`)
    }

    const manager = getPreviewSessionManager()
    const session = manager.get(sessionId)
    if (!session) {
      throw new Error(`no_session: PreviewSessionManager has no session id="${sessionId}"`)
    }

    const hmrWaitTimeoutMs =
      (settingsService.get('builder.liveEdit.hmrWaitTimeoutMs') as number | undefined) ?? 2000
    const autoRevert =
      (settingsService.get('builder.liveEdit.autoRevertOnHmrFailure') as boolean | undefined) ??
      false

    const result = await runApplyStateMachine({
      proposalId,
      input: proposal.input,
      projectRoot: proposal.projectRoot,
      sessionId,
      projectMode: session.projectSupport.mode,
      hmrWaitTimeoutMs,
      autoRevert,
      manager
    })

    // Remove from staged regardless of final state — the proposal is resolved.
    this.staged.delete(proposalId)

    // Retain for single-level undo (only if the edit actually reached disk).
    if (result.finalState === 'applied') {
      this.lastApplied = {
        proposalId,
        stashRef: result.stashRef,
        editedFile: proposal.input.file,
        projectRoot: proposal.projectRoot,
        sessionId
      }
    }

    return result
  }

  discard(proposalId: string): void {
    if (!this.staged.has(proposalId)) {
      throw new Error(`No staged proposal with id="${proposalId}"`)
    }
    this.staged.delete(proposalId)
  }

  async undo(proposalId: string): Promise<UndoResult> {
    if (!this.lastApplied || this.lastApplied.proposalId !== proposalId) {
      throw new Error(
        `No undoable apply for proposal id="${proposalId}". Only the most recently applied proposal can be undone.`
      )
    }

    const { stashRef, editedFile, projectRoot, sessionId } = this.lastApplied

    const manager = getPreviewSessionManager()
    const session = manager.get(sessionId)

    const hmrWaitTimeoutMs =
      (settingsService.get('builder.liveEdit.hmrWaitTimeoutMs') as number | undefined) ?? 2000
    const projectMode = session?.projectSupport.mode ?? 'preview-only'

    const result = await runUndoStateMachine(
      proposalId,
      stashRef,
      editedFile,
      projectRoot,
      sessionId,
      projectMode,
      hmrWaitTimeoutMs,
      manager
    )

    // Clear last-applied regardless of HMR outcome — the stash has been popped.
    this.lastApplied = null

    return result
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
