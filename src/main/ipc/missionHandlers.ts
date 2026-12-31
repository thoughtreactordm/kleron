// Hub Mission IPC handlers and startup wiring. Runs boot recovery once when registered.

import type {
  AddMilestoneInput,
  CreateMissionInput,
  MissionSettlementRequest,
  UpdateMilestoneInput
} from '../../shared/missions'
import { setMissionDispatchHooks } from '../kleron-tools/hub'
import { listSpaceEntries, spacePmRoot } from '../kleron-tools/spaces'
import { missionService } from '../services/MissionService'
import { missionSettlementService } from '../services/MissionSettlementService'
import { getSpaceWorkspace } from '../services/projectState'
import { handleIpc } from './typedIpc'

function resolveSpaceRepoPath(spaceId: string): string | null {
  const ws = getSpaceWorkspace(spaceId)
  if (ws) {
    const repo = ws.activeRepo
    if (repo.kind === 'worktree') return repo.path
    const active = ws.folders.find((f) => f.id === repo.folderId && f.available)?.path
    if (active) return active
    const pm = ws.folders.find((f) => f.id === ws.pmRootId && f.available)?.path
    if (pm) return pm
  }
  const entry = listSpaceEntries().find((e) => e.id === spaceId)
  return entry ? spacePmRoot(entry) : null
}

export function registerMissionHandlers(): void {
  missionService.install()
  missionSettlementService.setSpaceRepoResolver(resolveSpaceRepoPath)
  setMissionDispatchHooks({
    resolveWorktreeBranch: (missionId, milestoneId, fallbackTitle) =>
      missionService.resolveWorktreeBranch(missionId, milestoneId, fallbackTitle),
    dispatchFamiliarMilestone: (input) => missionService.dispatchFamiliarMilestone(input),
    settleMilestone: (input) => missionSettlementService.settle(input)
  })

  handleIpc('mission:list', () => missionService.listMissions())
  handleIpc('mission:get', (_event, id: string) => missionService.getMission(id))
  handleIpc('mission:getByConversation', (_event, conversationId: string) =>
    missionService.getMissionByConversation(conversationId)
  )
  handleIpc('mission:create', (_event, input: CreateMissionInput) =>
    missionService.createMission(input)
  )
  handleIpc('mission:setAutoResume', (_event, missionId: string, autoResume: boolean) =>
    missionService.setAutoResume(missionId, autoResume)
  )
  handleIpc('mission:resume', (_event, missionId: string) =>
    missionService.resumeMission(missionId)
  )
  handleIpc('mission:addMilestone', (_event, input: AddMilestoneInput) =>
    missionService.addMilestone(input)
  )
  handleIpc('mission:updateMilestone', (_event, id: string, patch: UpdateMilestoneInput) =>
    missionService.updateMilestone(id, patch)
  )
  handleIpc('mission:settle', (_event, input: MissionSettlementRequest) =>
    missionSettlementService.settle(input)
  )
}
