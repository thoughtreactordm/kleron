import { ipcMain } from 'electron'
import fs from 'fs'
import path from 'path'
import {
  FAMILIAR_IPC,
  type BriefExportResult,
  type ChainPlanQuery,
  type DirectiveInput,
  type FamiliarAvatar,
  type FamiliarChainQuery,
  type FamiliarOwnershipQuery,
  type FamiliarRunQuery,
  type McpTrustLevel,
  type RunEventQuery,
  type ProjectAccessInput,
  type SuperviseInput,
  type WorkstreamOwnershipInput
} from '@shared/familiar/types'
import { ARTIFACT_OPEN_CHANNEL } from '@shared/artifacts'
import { KLERON_DIR } from '@shared/kanban'
import { writeMarkdownArtifact } from '../familiar/attachments'
import { briefDocument } from '../familiar/brief'
import type { FamiliarHost } from '../familiar/FamiliarHost'
import { familiarStatus, getFamiliarHost } from '../familiar/familiarHostMain'
import { familiarLoginItem } from '../familiar/uptime'
import type { ConnectorHub } from '../familiar/connectors/hub'
import { getSquadChatHub } from '../familiar/squad/squadMain'
import { knownMcpServers } from '../familiar/mcpServers'
import {
  checkoutRunBranch,
  readRunDiff,
  readRunWorkspace,
  type RunBranchRef
} from '../familiar/runWorkspace'
import { getCurrentProjectPath } from '../services/projectState'
import { ArtifactStoreService } from '../services/artifacts/ArtifactStoreService'
import { broadcast } from '../services/windowBroadcast'

/**
 * Familiar state for the renderer (spec-familiar §5.1), deciding approvals
 * (D14), and assigning board cards (§13 Q5). While Familiar is off the lists
 * are empty; the store stays on disk.
 */
export function registerFamiliarHandlers(): void {
  ipcMain.handle(FAMILIAR_IPC.status, () => familiarStatus())
  ipcMain.handle(
    FAMILIAR_IPC.runs,
    (_e, query?: FamiliarRunQuery) => getFamiliarHost()?.store.listRuns(query) ?? []
  )
  ipcMain.handle(FAMILIAR_IPC.inbox, () => getFamiliarHost()?.inbox() ?? [])
  ipcMain.handle(FAMILIAR_IPC.cards, (_e, limit?: number) => getFamiliarHost()?.cards(limit) ?? [])
  ipcMain.handle(FAMILIAR_IPC.markCardRead, (_e, cardId: string) =>
    runningHost('mark cards read').markCardRead(cardId)
  )
  ipcMain.handle(
    FAMILIAR_IPC.decideProposal,
    (_e, cardId: string, decision: 'approve' | 'reject') =>
      runningHost('decide proposals').engine.decideProposal(cardId, decision)
  )
  ipcMain.handle(FAMILIAR_IPC.cancelScheduled, (_e, requestId: string) =>
    runningHost('cancel scheduled requests').engine.cancelScheduled(requestId)
  )
  ipcMain.handle(FAMILIAR_IPC.refreshCatalog, () =>
    runningHost('refresh the model catalog').refreshCatalogNow()
  )
  ipcMain.handle(FAMILIAR_IPC.trustMcp, (_e, approvalId: string, level: McpTrustLevel) =>
    runningHost('trust MCP servers').engine.proposeMcpTrust(approvalId, level)
  )
  ipcMain.handle(FAMILIAR_IPC.mcpServers, (_e, projectRoot: string | null, accessId?: string) =>
    knownMcpServers(
      projectRoot,
      accessId ? (getFamiliarHost()?.store.seenMcpServers(accessId) ?? []) : []
    )
  )
  ipcMain.handle(FAMILIAR_IPC.upkeepTemplates, () => getFamiliarHost()?.upkeepTemplates() ?? [])
  ipcMain.handle(FAMILIAR_IPC.approve, (_e, approvalId: string) =>
    runningHost('decide approvals').engine.approve(approvalId)
  )
  ipcMain.handle(FAMILIAR_IPC.deny, (_e, approvalId: string) =>
    runningHost('decide approvals').engine.deny(approvalId)
  )
  ipcMain.handle(
    FAMILIAR_IPC.runEvents,
    (_e, runId: string, query?: RunEventQuery) =>
      getFamiliarHost()?.store.listRunEvents(runId, query) ?? []
  )
  ipcMain.handle(FAMILIAR_IPC.resume, (_e, runId: string) =>
    runningHost('resume runs').engine.resume(runId)
  )
  ipcMain.handle(FAMILIAR_IPC.discard, (_e, runId: string) =>
    runningHost('discard runs').engine.discard(runId)
  )
  ipcMain.handle(
    FAMILIAR_IPC.steer,
    (_e, runId: string, text: string, opts?: { interrupt?: boolean; cardId?: string }) =>
      runningHost('steer runs').engine.steer(runId, text, opts)
  )
  ipcMain.handle(FAMILIAR_IPC.supervise, (_e, input: SuperviseInput) =>
    runningHost('tell Familiar').engine.supervise(input)
  )
  ipcMain.handle(FAMILIAR_IPC.replyToRequest, (_e, cardId: string, text: string) =>
    runningHost('reply to Familiar').engine.replyToRequest(cardId, text)
  )
  ipcMain.handle(FAMILIAR_IPC.refileRequest, (_e, cardId: string, directiveId: string) =>
    runningHost('re-file the request').engine.refileRequest(cardId, directiveId)
  )
  ipcMain.handle(FAMILIAR_IPC.media, (_e, file: string) =>
    runningHost("show Familiar's images").readMedia(file)
  )
  ipcMain.handle(
    FAMILIAR_IPC.linkPreview,
    (_e, url: string) => getFamiliarHost()?.linkPreview(url) ?? null
  )
  ipcMain.handle(FAMILIAR_IPC.accesses, () => getFamiliarHost()?.store.listAccesses() ?? [])
  ipcMain.handle(FAMILIAR_IPC.saveAccess, (_e, input: ProjectAccessInput) =>
    runningHost('edit project access').saveAccess(input)
  )
  ipcMain.handle(FAMILIAR_IPC.directives, () => getFamiliarHost()?.store.listDirectives() ?? [])
  ipcMain.handle(FAMILIAR_IPC.saveDirective, (_e, input: DirectiveInput) =>
    runningHost('edit directives').saveDirective(input)
  )
  ipcMain.handle(FAMILIAR_IPC.approveDirective, (_e, directiveId: string) =>
    runningHost('approve directives').approveDirective(directiveId)
  )
  ipcMain.handle(FAMILIAR_IPC.setDefaultDirective, (_e, directiveId: string) =>
    runningHost('change the default directive').setDefaultDirective(directiveId)
  )
  ipcMain.handle(FAMILIAR_IPC.deleteDirective, (_e, directiveId: string) =>
    runningHost('delete directives').deleteDirective(directiveId)
  )
  ipcMain.handle(FAMILIAR_IPC.approveAccess, (_e, accessId: string) =>
    runningHost('approve project access').approveAccess(accessId)
  )
  ipcMain.handle(FAMILIAR_IPC.pauseAccesses, (_e, accessIds?: string[]) =>
    runningHost('pause project access').pauseAccesses(accessIds)
  )
  ipcMain.handle(FAMILIAR_IPC.resumeAccesses, (_e, accessIds?: string[]) =>
    runningHost('resume project access').resumeAccesses(accessIds)
  )
  ipcMain.handle(FAMILIAR_IPC.runWorkspace, (_e, runId: string) =>
    readRunWorkspace(runBranch(runId))
  )
  ipcMain.handle(FAMILIAR_IPC.runDiff, (_e, runId: string) => readRunDiff(runBranch(runId)))
  ipcMain.handle(FAMILIAR_IPC.checkoutRunBranch, (_e, runId: string) =>
    checkoutRunBranch(runBranch(runId))
  )
  ipcMain.handle(FAMILIAR_IPC.continueInChat, (_e, runId: string, conversationId: string) =>
    runningHost('continue runs in chat').engine.continueInChat(runId, {
      conversationId,
      openProject: getCurrentProjectPath()
    })
  )
  ipcMain.handle(FAMILIAR_IPC.assign, (_e, taskId: string) =>
    runningHost('assign cards').engine.assign({ projectRoot: openProject(), taskId })
  )
  ipcMain.handle(FAMILIAR_IPC.loginItem, () => familiarLoginItem())
  ipcMain.handle(FAMILIAR_IPC.connectorStatus, () => connectorHub().overview())
  ipcMain.handle(FAMILIAR_IPC.connectorPair, () => connectorHub().pair())
  ipcMain.handle(FAMILIAR_IPC.connectorUnpair, () => connectorHub().unpair())
  ipcMain.handle(FAMILIAR_IPC.connectorTest, () => connectorHub().sendTest())
  ipcMain.handle(FAMILIAR_IPC.catchUpRun, (_e, sourceId: string) =>
    runningHost('run catch-ups').runCatchUp(sourceId)
  )
  ipcMain.handle(FAMILIAR_IPC.catchUpSkip, (_e, sourceId: string) => {
    runningHost('skip catch-ups').skipCatchUp(sourceId)
  })
  ipcMain.handle(FAMILIAR_IPC.schedules, () => getFamiliarHost()?.schedules() ?? [])
  ipcMain.handle(FAMILIAR_IPC.schedulePause, (_e, sourceId: string) => {
    runningHost('pause schedules').pauseSchedule(sourceId)
  })
  ipcMain.handle(FAMILIAR_IPC.scheduleResume, (_e, sourceId: string) => {
    runningHost('resume schedules').resumeSchedule(sourceId)
  })
  ipcMain.handle(FAMILIAR_IPC.scheduleRunNow, (_e, sourceId: string) =>
    runningHost('run schedules now').runScheduleNow(sourceId)
  )
  ipcMain.handle(FAMILIAR_IPC.scheduleDelete, (_e, sourceId: string) => {
    runningHost('delete schedules').deleteSchedule(sourceId)
  })
  ipcMain.handle(FAMILIAR_IPC.scheduleMove, (_e, requestId: string, at: number) => {
    runningHost('move scheduled requests').moveSchedule(requestId, at)
  })
  ipcMain.handle(FAMILIAR_IPC.saveAvatar, (_e, avatar: FamiliarAvatar | null) =>
    runningHost('change its avatar').saveAvatar(avatar)
  )
  ipcMain.handle(FAMILIAR_IPC.unassign, (_e, taskId: string) => {
    runningHost('unassign cards').engine.unassign({ projectRoot: openProject(), taskId })
  })
  ipcMain.handle(
    FAMILIAR_IPC.ownerships,
    (_e, query?: FamiliarOwnershipQuery) => getFamiliarHost()?.store.listOwnerships(query) ?? []
  )
  ipcMain.handle(FAMILIAR_IPC.ownWorkstream, (_e, input: WorkstreamOwnershipInput) =>
    runningHost('assign workstreams').engine.ownWorkstream(input)
  )
  ipcMain.handle(FAMILIAR_IPC.releaseWorkstream, (_e, ownershipId: string) =>
    runningHost('release workstreams').engine.releaseWorkstream(ownershipId)
  )
  ipcMain.handle(
    FAMILIAR_IPC.chains,
    (_e, query?: FamiliarChainQuery) => getFamiliarHost()?.store.listChains(query) ?? []
  )
  ipcMain.handle(FAMILIAR_IPC.pauseChain, (_e, chainId: string) =>
    runningHost('pause chains').engine.pauseChain(chainId)
  )
  ipcMain.handle(FAMILIAR_IPC.resumeChain, (_e, chainId: string) =>
    runningHost('resume chains').engine.resumeChain(chainId)
  )
  ipcMain.handle(FAMILIAR_IPC.stopChain, (_e, chainId: string) =>
    runningHost('stop chains').engine.stopChain(chainId)
  )
  ipcMain.handle(
    FAMILIAR_IPC.retryChainStep,
    (_e, chainId: string, note?: string, discardChanges?: boolean) => {
      const engine = runningHost('retry chain steps').engine
      return discardChanges
        ? engine.discardAndRetryStep(chainId, note)
        : engine.retryStep(chainId, note)
    }
  )
  ipcMain.handle(FAMILIAR_IPC.skipChainStep, (_e, chainId: string) =>
    runningHost('skip chain steps').engine.skipStep(chainId)
  )
  ipcMain.handle(FAMILIAR_IPC.retryLanding, (_e, chainId: string) =>
    runningHost('land chains').engine.retryLanding(chainId)
  )
  ipcMain.handle(FAMILIAR_IPC.planChain, (_e, query: ChainPlanQuery) =>
    runningHost('plan chains').engine.planChain(query)
  )
  ipcMain.handle(
    FAMILIAR_IPC.briefs,
    (_e, limit?: number) => getFamiliarHost()?.store.listBriefs(limit) ?? []
  )
  ipcMain.handle(FAMILIAR_IPC.generateBrief, () =>
    runningHost('write a brief').generateBrief('manual')
  )
  ipcMain.handle(FAMILIAR_IPC.exportBrief, (_e, day: string, projectRoot: string) =>
    exportBrief(day, projectRoot)
  )
}

/**
 * Write a stored brief into one project as a markdown artifact (D17). This is
 * the only way a brief reaches a repo, and only the project you picked.
 */
function exportBrief(day: string, projectRoot: string): BriefExportResult {
  const brief = runningHost('export briefs').store.getBrief(day)
  if (!brief) throw new Error(`There's no brief for ${day}.`)
  const root = path.resolve(projectRoot)
  if (!fs.existsSync(path.join(root, KLERON_DIR))) {
    throw new Error(
      `${root} has no .kleron folder, so it can't hold artifacts. Pick another project.`
    )
  }
  const title = `Brief for ${day}`
  // Exporting the day again adds a version (or nothing, when it's unchanged).
  const existing = new ArtifactStoreService(() => root)
    .list()
    .find((m) => m.type === 'markdown' && m.title === title)
  const result = writeMarkdownArtifact(root, title, briefDocument(brief), existing?.id)
  // The window shows artifacts of the open project only.
  if (root === getCurrentProjectPath()) {
    broadcast(ARTIFACT_OPEN_CHANNEL, {
      id: result.id,
      type: result.meta.type,
      title: result.meta.title,
      version: result.version
    })
  }
  return {
    projectRoot: root,
    id: result.id,
    version: result.version,
    title,
    changed: result.changed
  }
}

function runningHost(what: string): FamiliarHost {
  const host = getFamiliarHost()
  if (!host) throw new Error(`Familiar is off. Turn it on in Settings to ${what}.`)
  return host
}

/** The chat app's hub, while the squad runs (spec-familiar-squad §8). */
function connectorHub(): ConnectorHub {
  const hub = getSquadChatHub()
  if (!hub)
    throw new Error(
      'Familiars are off. Activate Familiars in Settings → Squad to use the chat app.'
    )
  return hub
}

/** A run and the project its branch lives in (its access's root, not the active repo). */
function runBranch(runId: string): RunBranchRef {
  const host = runningHost('work with its runs')
  const run = host.store.getRun(runId)
  if (!run) throw new Error(`No Familiar run ${runId}.`)
  const projectRoot = host.store.getAccess(run.accessId)?.projectRoot
  if (!projectRoot) throw new Error("This run's project access has no project.")
  return { run, projectRoot }
}

/** Board cards belong to the open PM root. */
function openProject(): string {
  const projectPath = getCurrentProjectPath()
  if (!projectPath) throw new Error('No project is open.')
  return projectPath
}
