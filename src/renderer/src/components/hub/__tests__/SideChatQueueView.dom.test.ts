// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import type { NeedsYouItem } from '@renderer/composables/useNeedsYou'
import { COMMAND_SEED } from '@shared/commands'
import type { PermissionRequest } from '@shared/streamEvents'

const mockNeedsYou = ref<NeedsYouItem[]>([])
const mockSendOrQueue = vi.fn(async () => true)
const mockAnswerQuestions = vi.fn()
const mockAllowPermission = vi.fn()
const mockDenyPermission = vi.fn()
const mockSetPermissionModeFor = vi.fn()
const mockRecordPermissionDecision = vi.fn()
const mockSetDraftFor = vi.fn()
const mockDecidePermission = vi.fn()
const mockPermissionsMap = new Map<string, PermissionRequest[]>()

vi.mock('@renderer/composables/useNeedsYou', () => ({
  useNeedsYou: () => mockNeedsYou
}))

vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({
    registry: {
      entries: ref([
        { id: 'space-a', name: 'kleron' },
        { id: 'space-b', name: 'oscine' }
      ])
    },
    enterSpace: vi.fn(async () => true)
  })
}))

vi.mock('@renderer/composables/useChatSend', () => ({
  useChatSend: () => ({
    sendOrQueue: mockSendOrQueue
  })
}))

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => ({
    getPermissionsFor: (convId: string) => mockPermissionsMap.get(convId) ?? [],
    spaceOfConversation: () => 'space-a',
    answerQuestions: mockAnswerQuestions,
    allowPermission: mockAllowPermission,
    denyPermission: mockDenyPermission,
    choosePermissionOption: vi.fn(async () => 'delivered'),
    decidePermission: mockDecidePermission,
    setPermissionModeFor: mockSetPermissionModeFor,
    recordPermissionDecision: mockRecordPermissionDecision,
    setDraftFor: mockSetDraftFor,
    addAlwaysAllowTool: vi.fn(),
    isHttpAgenticConv: () => false
  })
}))

import HubSideChat from '../HubSideChat.vue'

function makeQuestionItem(id: string, spaceId: string, question: string): NeedsYouItem {
  const req: PermissionRequest = {
    requestId: id,
    toolName: 'AskUserQuestion',
    toolInput: {
      questions: [
        {
          question,
          options: [
            { label: 'Option One', description: 'First choice' },
            { label: 'Option Two', description: 'Second choice' }
          ]
        }
      ]
    }
  }
  return {
    id,
    spaceId,
    kind: 'ask_user',
    inlineKind: 'question',
    label: question,
    actionText: question,
    createdAt: 100,
    context: 'Architecture chat',
    target: { kind: 'conversation', conversationId: `conv-${id}`, toolName: 'AskUserQuestion' },
    actions: ['answer'],
    permissionRequest: req
  }
}

function makePlanItem(id: string, spaceId: string): NeedsYouItem {
  const req: PermissionRequest = {
    requestId: id,
    toolName: 'ExitPlanMode',
    toolInput: { plan: '# Ship Hub 2.0\n\nBuild queue', planFilePath: 'plan.md' }
  }
  return {
    id,
    spaceId,
    kind: 'ask_user',
    inlineKind: 'plan',
    label: 'Claude has a plan for you to review',
    actionText: 'Review plan.md plan',
    createdAt: 200,
    context: 'Planning chat',
    target: { kind: 'conversation', conversationId: `conv-${id}`, toolName: 'ExitPlanMode' },
    actions: ['approve', 'reject'],
    permissionRequest: req
  }
}

function makePermissionItem(id: string, spaceId: string, command: string): NeedsYouItem {
  const req: PermissionRequest = {
    requestId: id,
    toolName: 'Bash',
    toolInput: { command }
  }
  return {
    id,
    spaceId,
    kind: 'permission',
    inlineKind: 'permission',
    label: `Claude wants to use Bash`,
    actionText: `Allow ${command}`,
    createdAt: 300,
    context: 'Build chat',
    target: { kind: 'conversation', conversationId: `conv-${id}`, toolName: 'Bash' },
    actions: ['allow', 'deny'],
    permissionRequest: req,
    command
  }
}

function dispatchKey(key: string, init: KeyboardEventInit = {}): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  )
}

describe('SideChatQueueView (WS73-3)', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    mockPermissionsMap.clear()
    mockNeedsYou.value = []
    useHubSideChat().close()
    mockAnswerQuestions.mockImplementation(async (_convId: string, requestId: string) => {
      mockNeedsYou.value = mockNeedsYou.value.filter((i) => i.id !== requestId)
      return 'delivered'
    })
    mockAllowPermission.mockImplementation(async (_convId: string, requestId: string) => {
      mockNeedsYou.value = mockNeedsYou.value.filter((i) => i.id !== requestId)
      return 'delivered'
    })
    mockDenyPermission.mockImplementation(async (_convId: string, requestId: string) => {
      mockNeedsYou.value = mockNeedsYou.value.filter((i) => i.id !== requestId)
      return 'delivered'
    })
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('auto-advances when the active item resolves and auto-closes when queue empties', async () => {
    const q1 = makeQuestionItem('q1', 'space-a', 'Pick storage format?')
    const p1 = makePlanItem('p1', 'space-b')
    mockNeedsYou.value = [q1, p1]

    const sideChat = useHubSideChat()
    sideChat.openQueue()
    ;({ wrapper } = mountInApp(HubSideChat, { props: { mode: 'docked' } }))
    await settle()

    expect(wrapper.find('[data-queue-counter]').text()).toBe('1 of 2')
    expect(wrapper.text()).toContain('Pick storage format?')
    expect(wrapper.findAll('[data-option-hotkey]').map((el) => el.text())).toEqual(['1', '2'])

    // Press `1` to pick Option One -> resolves q1 and auto-advances to p1.
    dispatchKey('1')
    await settle()

    expect(mockAnswerQuestions).toHaveBeenCalledWith(
      'conv-q1',
      'q1',
      { 'Pick storage format?': 'Option One' },
      undefined
    )
    expect(wrapper.find('[data-queue-counter]').text()).toBe('1 of 1')
    expect(wrapper.text()).toContain('oscine')
    expect(sideChat.isOpen.value).toBe(true)

    // Press `1` on plan -> approves p1 non-stickily and auto-closes SideChat on empty queue.
    dispatchKey('1')
    await settle()

    expect(mockAllowPermission).toHaveBeenCalledWith('conv-p1', 'p1')
    expect(mockSetPermissionModeFor).toHaveBeenCalledWith('conv-p1', 'auto', { sticky: false })
    expect(sideChat.isOpen.value).toBe(false)
    expect(wrapper.find('[data-hub-side-chat]').exists()).toBe(false)
  })

  it('does not jump when a different item is resolved elsewhere', async () => {
    const q1 = makeQuestionItem('q1', 'space-a', 'First question?')
    const q2 = makeQuestionItem('q2', 'space-b', 'Second question?')
    mockNeedsYou.value = [q1, q2]

    const sideChat = useHubSideChat()
    sideChat.openQueue('q2')
    ;({ wrapper } = mountInApp(HubSideChat, { props: { mode: 'docked' } }))
    await settle()

    expect(wrapper.find('[data-queue-counter]').text()).toBe('2 of 2')
    expect(wrapper.text()).toContain('Second question?')

    // Resolve q1 elsewhere: Queue stays pinned on q2 without jumping.
    mockNeedsYou.value = [q2]
    await settle()

    expect(wrapper.find('[data-queue-counter]').text()).toBe('1 of 1')
    expect(wrapper.text()).toContain('Second question?')
  })

  it('rotates skipped item to tail on S key and closes on Esc', async () => {
    const q1 = makeQuestionItem('q1', 'space-a', 'First question?')
    const q2 = makeQuestionItem('q2', 'space-b', 'Second question?')
    mockNeedsYou.value = [q1, q2]

    const sideChat = useHubSideChat()
    sideChat.openQueue()
    ;({ wrapper } = mountInApp(HubSideChat, { props: { mode: 'docked' } }))
    await settle()

    expect(wrapper.text()).toContain('First question?')

    dispatchKey('s')
    await settle()
    expect(wrapper.text()).toContain('Second question?')

    dispatchKey('Escape')
    await settle()
    expect(sideChat.isOpen.value).toBe(false)
  })

  it('does not trigger 1–4 on gated shell permissions, modifier combos, or focused inputs', async () => {
    const q1 = makeQuestionItem('q1', 'space-a', 'Pick framework?')
    const perm1 = makePermissionItem('perm-1', 'space-b', 'rm -rf dist')
    mockNeedsYou.value = [q1, perm1]

    const sideChat = useHubSideChat()
    sideChat.openQueue()
    ;({ wrapper } = mountInApp(HubSideChat, { props: { mode: 'docked' } }))
    await settle()

    // Modifier keys must NEVER trigger hotkeys.
    dispatchKey('1', { ctrlKey: true })
    dispatchKey('1', { metaKey: true })
    dispatchKey('s', { altKey: true })
    await settle()
    expect(mockAnswerQuestions).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Pick framework?')

    // Focused textarea (optional note box) must suppress 1–4, S, and Esc.
    const textarea = wrapper.find('textarea')
    expect(textarea.exists()).toBe(true)
    ;(textarea.element as HTMLTextAreaElement).focus()
    textarea.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true })
    )
    textarea.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true })
    )
    textarea.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    await settle()
    expect(mockAnswerQuestions).not.toHaveBeenCalled()
    expect(sideChat.isOpen.value).toBe(true)
    ;(textarea.element as HTMLTextAreaElement).blur()

    // Skip to shell permission item: pressing 1 must NOT auto-grant the shell command.
    dispatchKey('s')
    await settle()
    expect(wrapper.text()).toContain('rm -rf dist')

    dispatchKey('1')
    await settle()
    expect(mockAllowPermission).not.toHaveBeenCalled()
  })

  it('registers the Hub: Open Needs-You Queue command in COMMAND_SEED', () => {
    const cmd = COMMAND_SEED.find((c) => c.id === 'hub:open-needs-you-queue')
    expect(cmd).toEqual({
      id: 'hub:open-needs-you-queue',
      label: 'Hub: Open Needs-You Queue',
      category: 'Hub',
      icon: 'i-tabler-inbox'
    })
  })
})
