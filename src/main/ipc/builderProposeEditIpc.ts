import { ipcMain } from 'electron'
import {
  BUILDER_CHANNELS,
  type BuilderIpcEnvelope,
  type BuilderIpcResult,
  type BuilderError
} from '@shared/builder/types'
import type {
  ApplyResult,
  CapabilityTier,
  ProposeEditInput,
  ProposeEditResult,
  UndoResult
} from '@shared/builder/types/proposeEdit'
import { getLiveEditEngine, ArchitectureTierError } from '../builder/liveEditEngine'
import { ClassificationError } from '../builder/blastRadiusClassifier'
import { getPreviewSessionManager } from '../builder/PreviewSessionManager'

interface ProposeEditPayload {
  input: ProposeEditInput
  selectionId: string
}

interface ProposalIdPayload {
  proposalId: string
}

interface UpgradeTierPayload {
  proposalId: string
  newTier: CapabilityTier
  selectionId: string
}

interface RefineProposalPayload {
  proposalId: string
}

function toError(e: unknown): BuilderError {
  if (e instanceof ClassificationError) {
    return { code: 'unsupported', message: e.message }
  }
  if (e instanceof ArchitectureTierError) {
    return { code: 'unsupported', message: e.message }
  }
  const msg = e instanceof Error ? e.message : String(e)
  if (msg.startsWith('no_session:')) {
    return { code: 'no_session', message: msg }
  }
  return { code: 'internal', message: msg }
}

async function runHandler<TReq, TRes>(
  channel: string,
  envelope: BuilderIpcEnvelope<TReq>,
  handler: (payload: TReq, sessionId: string) => TRes | Promise<TRes>
): Promise<BuilderIpcResult<TRes>> {
  try {
    const value = await handler(envelope.payload, envelope.sessionId)
    return { correlationId: envelope.correlationId, ok: true, value }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(
      `[builderProposeEditIpc] ${channel} failed (session=${envelope.sessionId}, correlationId=${envelope.correlationId}):`,
      e
    )
    return {
      correlationId: envelope.correlationId,
      ok: false,
      error: toError(e)
    }
  }
}

let registered = false

export function registerBuilderProposeEditHandlers(): void {
  if (registered) return
  registered = true

  const engine = getLiveEditEngine()
  const manager = getPreviewSessionManager()

  // builder:proposeEdit
  ipcMain.handle(
    BUILDER_CHANNELS.PROPOSE_EDIT,
    (_event, envelope: BuilderIpcEnvelope<ProposeEditPayload>) =>
      runHandler<ProposeEditPayload, ProposeEditResult>(
        BUILDER_CHANNELS.PROPOSE_EDIT,
        envelope,
        (payload, sessionId) => {
          const session = manager.get(sessionId)
          if (!session) {
            throw new Error(`no_session: PreviewSessionManager has no session id="${sessionId}"`)
          }

          // Build a minimal SelectedElement for the engine from the payload's tier context.
          // The full SelectedElement lives in the renderer store; here we only need permissionTier.
          const selectionStub = {
            backendNodeId: 0,
            domPath: '',
            source: null,
            boundingBox: { x: 0, y: 0, width: 0, height: 0 },
            permissionTier: payload.input.capabilityScope
          } as import('@shared/builder/types').SelectedElement

          // The renderer passes the actual active tier via the envelope —
          // but we need to derive it from the session's active selection.
          // For now, use the model's declared tier as the floor (spec says
          // engine takes higher of model hint vs static analysis).
          return engine.propose(payload.input, selectionStub, payload.selectionId)
        }
      )
  )

  // builder:applyProposal
  ipcMain.handle(
    BUILDER_CHANNELS.APPLY_PROPOSAL,
    (_event, envelope: BuilderIpcEnvelope<ProposalIdPayload>) =>
      runHandler<ProposalIdPayload, ApplyResult>(
        BUILDER_CHANNELS.APPLY_PROPOSAL,
        envelope,
        (payload) => engine.apply(payload.proposalId)
      )
  )

  // builder:discardProposal
  ipcMain.handle(
    BUILDER_CHANNELS.DISCARD_PROPOSAL,
    (_event, envelope: BuilderIpcEnvelope<ProposalIdPayload>) =>
      runHandler<ProposalIdPayload, void>(
        BUILDER_CHANNELS.DISCARD_PROPOSAL,
        envelope,
        (payload) => {
          engine.discard(payload.proposalId)
        }
      )
  )

  // builder:refineProposal — discards the current proposal so a new one can be submitted
  ipcMain.handle(
    BUILDER_CHANNELS.REFINE_PROPOSAL,
    (_event, envelope: BuilderIpcEnvelope<RefineProposalPayload>) =>
      runHandler<RefineProposalPayload, void>(
        BUILDER_CHANNELS.REFINE_PROPOSAL,
        envelope,
        (payload) => {
          engine.discard(payload.proposalId)
        }
      )
  )

  // builder:undoLastProposal
  ipcMain.handle(
    BUILDER_CHANNELS.UNDO_LAST_PROPOSAL,
    (_event, envelope: BuilderIpcEnvelope<ProposalIdPayload>) =>
      runHandler<ProposalIdPayload, UndoResult>(
        BUILDER_CHANNELS.UNDO_LAST_PROPOSAL,
        envelope,
        (payload) => engine.undo(payload.proposalId)
      )
  )

  // builder:upgradeTier
  ipcMain.handle(
    BUILDER_CHANNELS.UPGRADE_TIER,
    (_event, envelope: BuilderIpcEnvelope<UpgradeTierPayload>) =>
      runHandler<UpgradeTierPayload, void>(
        BUILDER_CHANNELS.UPGRADE_TIER,
        envelope,
        (payload) => {
          engine.upgradeTier(payload.proposalId, payload.newTier, payload.selectionId)
        }
      )
  )
}
