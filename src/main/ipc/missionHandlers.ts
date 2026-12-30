// Hub Mission IPC handlers and startup wiring. Runs boot recovery once when registered.

import type {
  AddMilestoneInput,
  CreateMissionInput,
  UpdateMilestoneInput
} from '../../shared/missions'
import { setMissionDispatchHooks } from '../kleron-tools/hub'
import { missionService } from '../services/MissionService'
import { handleIpc } from './typedIpc'

export function registerMissionHandlers(): void {
  missionService.install()
  setMissionDispatchHooks({
    resolveWorktreeBranch: (missionId, milestoneId, fallbackTitle) =>
      missionService.resolveWorktreeBranch(missionId, milestoneId, fallbackTitle),
    dispatchFamiliarMilestone: (input) => missionService.dispatchFamiliarMilestone(input)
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
}
