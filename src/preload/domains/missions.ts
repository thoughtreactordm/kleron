import type {
  AddMilestoneInput,
  CreateMissionInput,
  MissionAutoResumeEvent,
  MissionChildEvent,
  MissionSettlementRequest,
  UpdateMilestoneInput
} from '@shared/missions'
import { invokeIpc, onIpc } from '../ipc'

export const missionsApi = {
  missionList: () => invokeIpc('mission:list'),
  missionGet: (id: string) => invokeIpc('mission:get', id),
  missionGetByConversation: (conversationId: string) =>
    invokeIpc('mission:getByConversation', conversationId),
  missionCreate: (input: CreateMissionInput) => invokeIpc('mission:create', input),
  missionSetAutoResume: (missionId: string, autoResume: boolean) =>
    invokeIpc('mission:setAutoResume', missionId, autoResume),
  missionResume: (missionId: string) => invokeIpc('mission:resume', missionId),
  missionAddMilestone: (input: AddMilestoneInput) => invokeIpc('mission:addMilestone', input),
  missionUpdateMilestone: (id: string, patch: UpdateMilestoneInput) =>
    invokeIpc('mission:updateMilestone', id, patch),
  missionSettle: (input: MissionSettlementRequest) => invokeIpc('mission:settle', input),
  onMissionChanged: (callback: () => void): (() => void) => onIpc('mission:changed', callback),
  onMissionEvent: (callback: (event: MissionChildEvent) => void): (() => void) =>
    onIpc('mission:event', callback),
  onMissionAutoResume: (callback: (event: MissionAutoResumeEvent) => void): (() => void) =>
    onIpc('mission:auto-resume', callback)
}
