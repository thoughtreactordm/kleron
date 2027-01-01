import { beforeEach, describe, expect, it, vi } from 'vitest'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { PermissionRequest } from '@shared/streamEvents'

const mockAllowPermission = vi.fn()
const mockDenyPermission = vi.fn()
const mockAnswerQuestions = vi.fn()
const mockChoosePermissionOption = vi.fn()
const mockDecidePermission = vi.fn()
const mockSetPermissionModeFor = vi.fn()
const mockRecordPermissionDecision = vi.fn()
const mockSetDraftFor = vi.fn()
const mockAddAlwaysAllowTool = vi.fn()
const mockIsHttpAgenticConv = vi.fn(() => false)
const mockSpaceOfConversation = vi.fn(() => null as string | null)
const mockSendOrQueue = vi.fn(async () => true)
const mockNotifyError = vi.fn()

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => ({
    allowPermission: mockAllowPermission,
    denyPermission: mockDenyPermission,
    answerQuestions: mockAnswerQuestions,
    choosePermissionOption: mockChoosePermissionOption,
    decidePermission: mockDecidePermission,
    setPermissionModeFor: mockSetPermissionModeFor,
    recordPermissionDecision: mockRecordPermissionDecision,
    setDraftFor: mockSetDraftFor,
    addAlwaysAllowTool: mockAddAlwaysAllowTool,
    isHttpAgenticConv: mockIsHttpAgenticConv,
    spaceOfConversation: mockSpaceOfConversation
  })
}))

vi.mock('@renderer/composables/useChatSend', () => ({
  useChatSend: () => ({
    sendOrQueue: mockSendOrQueue
  })
}))

vi.mock('@renderer/utils/notifyError', () => ({
  notifyError: (...args: unknown[]) => mockNotifyError(...args)
}))

import {
  APPROVE_PLAN_TEXT,
  REJECT_PLAN_TEXT,
  useInlinePermissionResolve
} from '../useInlinePermissionResolve'

describe('useInlinePermissionResolve (WS73-3)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    atHub.value = false
    shownSpaceId.value = 'space-active'
    mockSpaceOfConversation.mockReturnValue('space-active')
    mockAllowPermission.mockResolvedValue('delivered')
    mockDenyPermission.mockResolvedValue('delivered')
    mockAnswerQuestions.mockResolvedValue('delivered')
    mockDecidePermission.mockResolvedValue('delivered')
    mockSendOrQueue.mockResolvedValue(true)
  })

  it('uses { sticky: false } when approving or rejecting a plan in a background live space', async () => {
    mockSpaceOfConversation.mockReturnValue('space-bg')
    const resolver = useInlinePermissionResolve()
    const planReq: PermissionRequest = {
      requestId: 'plan-1',
      toolName: 'ExitPlanMode',
      toolInput: { plan: 'Step 1' }
    }

    await resolver.approvePlan('conv-bg', planReq)
    expect(mockSetPermissionModeFor).toHaveBeenCalledWith('conv-bg', 'auto', { sticky: false })
    expect(mockRecordPermissionDecision).toHaveBeenCalledWith(
      'conv-bg',
      APPROVE_PLAN_TEXT,
      'approved'
    )

    mockSetPermissionModeFor.mockClear()
    await resolver.rejectPlan('conv-bg', planReq)
    expect(mockSetPermissionModeFor).toHaveBeenCalledWith('conv-bg', 'plan', { sticky: false })
    expect(mockRecordPermissionDecision).toHaveBeenCalledWith(
      'conv-bg',
      REJECT_PLAN_TEXT,
      'rejected'
    )
  })

  it('uses { sticky: false } when resolving a space plan from the Hub (atHub === true)', async () => {
    atHub.value = true
    mockSpaceOfConversation.mockReturnValue('space-active')
    const resolver = useInlinePermissionResolve()
    const planReq: PermissionRequest = {
      requestId: 'plan-2',
      toolName: 'ExitPlanMode',
      toolInput: { plan: 'Step 1' }
    }

    await resolver.approvePlan('conv-1', planReq)
    expect(mockSetPermissionModeFor).toHaveBeenCalledWith('conv-1', 'auto', { sticky: false })
  })

  it('keeps sticky permission mode update when resolving inside the currently active space', async () => {
    atHub.value = false
    shownSpaceId.value = 'space-active'
    mockSpaceOfConversation.mockReturnValue('space-active')
    const resolver = useInlinePermissionResolve()
    const planReq: PermissionRequest = {
      requestId: 'plan-3',
      toolName: 'ExitPlanMode',
      toolInput: { plan: 'Step 1' }
    }

    await resolver.approvePlan('conv-active', planReq)
    expect(mockSetPermissionModeFor).toHaveBeenCalledWith('conv-active', 'auto')
  })

  it('sends a resume turn via useChatSend().sendOrQueue when delivery is "resume"', async () => {
    mockAnswerQuestions.mockResolvedValue('resume')
    const resolver = useInlinePermissionResolve({ background: true })
    const qReq: PermissionRequest = {
      requestId: 'q-1',
      toolName: 'AskUserQuestion',
      toolInput: {
        questions: [{ question: 'Pick DB?', options: [{ label: 'SQLite' }] }]
      }
    }

    const delivery = await resolver.submitQuestionAnswers(
      'conv-bg',
      qReq,
      [{ question: 'Pick DB?', options: [{ label: 'SQLite' }] }],
      { 0: ['SQLite'] },
      {}
    )

    expect(delivery).toBe('resume')
    expect(mockSendOrQueue).toHaveBeenCalledWith(
      'conv-bg',
      expect.objectContaining({
        text: 'Answers to your questions:\n\n**Pick DB?**\nSQLite'
      })
    )
    expect(mockRecordPermissionDecision).not.toHaveBeenCalled()
  })

  it('saves draft and notifies user when delivery is "lost" (never silently drops)', async () => {
    mockAllowPermission.mockResolvedValue('lost')
    const resolver = useInlinePermissionResolve({ background: true })
    const planReq: PermissionRequest = {
      requestId: 'plan-lost',
      toolName: 'ExitPlanMode',
      toolInput: { plan: 'Do work' }
    }

    const delivery = await resolver.approvePlan('conv-bg', planReq)

    expect(delivery).toBe('lost')
    expect(mockSetDraftFor).toHaveBeenCalledWith('conv-bg', APPROVE_PLAN_TEXT)
    expect(mockNotifyError).toHaveBeenCalledTimes(1)
    expect(mockRecordPermissionDecision).not.toHaveBeenCalled()
  })

  it('falls back to draft + toast if sendOrQueue rejects during resume', async () => {
    mockAllowPermission.mockResolvedValue('resume')
    mockSendOrQueue.mockRejectedValueOnce(new Error('session closed'))
    const resolver = useInlinePermissionResolve({ background: true })
    const toolReq: PermissionRequest = {
      requestId: 'tool-1',
      toolName: 'Bash',
      toolInput: { command: 'npm test' }
    }

    await resolver.decideTool('conv-bg', toolReq, true)

    expect(mockSetDraftFor).toHaveBeenCalledWith(
      'conv-bg',
      expect.stringContaining('Approved `Bash`')
    )
    expect(mockNotifyError).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't resume the agent" })
    )
  })
})
