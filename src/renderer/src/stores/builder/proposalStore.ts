// =============================================================================
// Phase X — WS-D — proposalStore
// =============================================================================
// Pinia store tracking in-flight proposals, apply state, and the single-level
// undo target. Works alongside `useBuilderStore` (WS-C) — reads the current
// selection but does not modify it.
//
// Lifecycle:
//   - `submitIntent()` dispatches a proposeEdit IPC and stages the proposal.
//   - While a proposal is staged (modal open), `busy` is true and the command
//     strip disables further submissions (OQ-4: refuse while in-flight).
//   - `apply()`, `discard()`, `refine()` act on the staged proposal.
//   - `undo()` pops the most recent applied proposal's stash (single-level).
//   - Selection clear / session crash / session swap reset all proposal state.
//
// References:
//   - WS-D spec §Architecture (ProposeEditInput, ApplyState, etc.)
//   - Charter §3.5 (capability ladder), §7 (smallest coherent loop)
// =============================================================================

import { defineStore } from 'pinia'
import type {
  ApplyResult,
  CapabilityTier,
  ProposeEditResult,
  TierGate,
  UndoResult
} from '@shared/builder/types/proposeEdit'
import { useBuilderStore } from '@renderer/stores/builder'
import { useSettingsStore } from '@renderer/stores/settings'
import { useProjectLifecycle } from '../../composables/useProjectLifecycle'

// ---------------------------------------------------------------------------
// State shape
// ---------------------------------------------------------------------------

export interface StagedProposal {
  proposalId: string
  file: string
  rationale: string
  unifiedDiff: string
  resolvedTier: CapabilityTier
  tierGate: TierGate | null
  /** The intent text the user typed, preserved for refine. */
  intent: string
}

export interface AppliedProposal {
  proposalId: string
  stashRef: string
  file: string
}

interface ProposalState {
  /** Currently staged proposal awaiting user decision (y/n/e). Null when idle. */
  staged: StagedProposal | null
  /** Most recent successfully applied proposal — the undo target. */
  lastApplied: AppliedProposal | null
  /** True while an IPC round-trip is in flight (submit, apply, undo). */
  busy: boolean
  /** Last error from proposal lifecycle, surfaced in the command strip. */
  lastError: string | null
  /** Refine hint — the model's rationale from the last refine action. */
  refineHint: string | null
  /** Pre-filled intent text after a refine action. */
  refineIntent: string | null
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/**
 * Bridge interface for proposal IPC. Injected by the composable that owns the
 * preload reference, mirroring the pattern in useBuilderStore.
 */
export interface ProposalBridge {
  proposeEdit(
    sessionId: string,
    input: {
      file: string
      range: { startLine: number; startColumn: number; endLine: number; endColumn: number }
      newText: string
      capabilityScope: CapabilityTier
      rationale: string
    },
    selectionId: string,
    activeTier: CapabilityTier
  ): Promise<ProposeEditResult>
  applyProposal(sessionId: string, proposalId: string): Promise<ApplyResult>
  discardProposal(sessionId: string, proposalId: string): Promise<void>
  refineProposal(sessionId: string, proposalId: string): Promise<void>
  undoLastProposal(sessionId: string, proposalId: string): Promise<UndoResult>
  upgradeTier(
    sessionId: string,
    proposalId: string,
    newTier: CapabilityTier,
    selectionId: string
  ): Promise<void>
}

let bridge: ProposalBridge | null = null

export const useProposalStore = defineStore('proposal', {
  state: (): ProposalState => ({
    staged: null,
    lastApplied: null,
    busy: false,
    lastError: null,
    refineHint: null,
    refineIntent: null
  }),

  getters: {
    hasStaged: (state): boolean => state.staged !== null,
    canUndo: (state): boolean => state.lastApplied !== null && !state.busy && state.staged === null,
    /** The diff modal should be visible when there's a staged proposal. */
    diffModalVisible: (state): boolean => state.staged !== null
  },

  actions: {
    setBridge(next: ProposalBridge | null): void {
      bridge = next
    },

    _requireBridge(): ProposalBridge {
      if (!bridge) {
        throw new Error(
          '[proposalStore] ProposalBridge is not wired. Mount the builder composable before calling proposal actions.'
        )
      }
      return bridge
    },

    /**
     * Submit a natural-language intent with the current selection context.
     * The model returns a ProposeEditResult which stages the diff modal.
     *
     * NOTE: In the full loop the model call happens server-side (main process
     * or orchestrator). The `proposeEdit` IPC returns the result after the
     * model has run. This store doesn't call the model directly.
     */
    async submitIntent(intent: string): Promise<void> {
      const builderStore = useBuilderStore()
      const settingsStore = useSettingsStore()
      const sessionId = builderStore.activeSessionId
      const selection = builderStore.selection

      if (!sessionId || !selection) {
        this.lastError = 'No active session or selection.'
        return
      }

      const source = selection.editable.source
      if (!source) {
        this.lastError = 'Selected element has no source binding.'
        return
      }

      this.busy = true
      this.lastError = null
      this.refineHint = null
      this.refineIntent = null

      try {
        const b = this._requireBridge()
        const activeTier =
          (selection.editable.permissionTier as CapabilityTier) ??
          (settingsStore.get('builder.liveEdit.defaultCapabilityTier') as CapabilityTier)

        const result = await b.proposeEdit(
          sessionId,
          {
            file: source.file,
            range: {
              startLine: source.line,
              startColumn: source.column,
              endLine: source.line,
              endColumn: source.column
            },
            newText: '',
            capabilityScope: activeTier,
            rationale: intent
          },
          selection.selectionId,
          activeTier
        )

        // Verify session/selection hasn't changed during the round-trip
        if (
          builderStore.activeSessionId !== sessionId ||
          builderStore.selection?.selectionId !== selection.selectionId
        ) {
          // Stale — discard silently
          try {
            await b.discardProposal(sessionId, result.proposalId)
          } catch {
            // best-effort cleanup
          }
          return
        }

        this.staged = {
          proposalId: result.proposalId,
          file: source.file,
          rationale: intent,
          // The unified diff comes from the main process as part of the result.
          // For now we pass the rationale through — the real diff text will be
          // populated by the main-side engine once it's wired.
          unifiedDiff: '',
          resolvedTier: result.resolvedTier,
          tierGate: result.tierGate,
          intent
        }
      } catch (err) {
        this.lastError = (err as Error).message
      } finally {
        this.busy = false
      }
    },

    async apply(): Promise<void> {
      if (!this.staged) return
      const builderStore = useBuilderStore()
      const sessionId = builderStore.activeSessionId
      if (!sessionId) return

      const { proposalId, file } = this.staged
      this.busy = true
      this.lastError = null

      try {
        const b = this._requireBridge()
        const result = await b.applyProposal(sessionId, proposalId)
        this.lastApplied = {
          proposalId: result.proposalId,
          stashRef: result.stashRef,
          file
        }
        this.staged = null

        if (
          result.finalState === 'reverted-hmr-error' ||
          result.finalState === 'reverted-compile-error'
        ) {
          this.lastError = `Edit auto-reverted: ${result.hmrOutcome.kind === 'success' ? 'unknown' : result.hmrOutcome.kind}.`
        }
      } catch (err) {
        this.lastError = (err as Error).message
      } finally {
        this.busy = false
      }
    },

    async discard(): Promise<void> {
      if (!this.staged) return
      const builderStore = useBuilderStore()
      const sessionId = builderStore.activeSessionId
      if (!sessionId) return

      const { proposalId } = this.staged
      try {
        const b = this._requireBridge()
        await b.discardProposal(sessionId, proposalId)
      } catch {
        // best-effort
      }
      this.staged = null
      this.lastError = null
    },

    async refine(): Promise<void> {
      if (!this.staged) return
      const builderStore = useBuilderStore()
      const sessionId = builderStore.activeSessionId
      if (!sessionId) return

      const { proposalId, intent, rationale } = this.staged
      try {
        const b = this._requireBridge()
        await b.refineProposal(sessionId, proposalId)
      } catch {
        // best-effort
      }
      this.refineIntent = intent
      this.refineHint = rationale
      this.staged = null
    },

    async undo(): Promise<void> {
      if (!this.lastApplied || this.busy) return
      const builderStore = useBuilderStore()
      const sessionId = builderStore.activeSessionId
      if (!sessionId) return

      const { proposalId } = this.lastApplied
      this.busy = true
      this.lastError = null

      try {
        const b = this._requireBridge()
        const result = await b.undoLastProposal(sessionId, proposalId)
        if (result.success) {
          this.lastApplied = null
        } else {
          this.lastError = 'Undo failed — stash may have been consumed.'
        }
      } catch (err) {
        this.lastError = (err as Error).message
      } finally {
        this.busy = false
      }
    },

    async upgradeTier(newTier: CapabilityTier): Promise<void> {
      if (!this.staged) return
      const builderStore = useBuilderStore()
      const sessionId = builderStore.activeSessionId
      const selection = builderStore.selection
      if (!sessionId || !selection) return

      try {
        const b = this._requireBridge()
        await b.upgradeTier(sessionId, this.staged.proposalId, newTier, selection.selectionId)
        // Clear the tier gate after successful upgrade
        if (this.staged) {
          this.staged.tierGate = null
          this.staged.resolvedTier = newTier
        }
      } catch (err) {
        this.lastError = (err as Error).message
      }
    },

    /**
     * Reset all proposal state. Called on selection clear, session crash, or
     * session swap. Best-effort discard of any staged proposal.
     */
    reset(): void {
      if (this.staged) {
        const builderStore = useBuilderStore()
        const sessionId = builderStore.activeSessionId
        if (sessionId && bridge) {
          bridge.discardProposal(sessionId, this.staged.proposalId).catch(() => {})
        }
      }
      this.staged = null
      this.lastApplied = null
      this.busy = false
      this.lastError = null
      this.refineHint = null
      this.refineIntent = null
    },

    consumeRefine(): { intent: string; hint: string } | null {
      if (!this.refineIntent) return null
      const result = { intent: this.refineIntent, hint: this.refineHint ?? '' }
      this.refineIntent = null
      this.refineHint = null
      return result
    }
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useProposalStore()
  store.reset()
})
