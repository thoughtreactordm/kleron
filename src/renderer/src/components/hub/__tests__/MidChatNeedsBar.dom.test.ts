// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import type { NeedsYouItem } from '@renderer/composables/useNeedsYou'
import type { PermissionRequest } from '@shared/streamEvents'

const mockNeedsYou = ref<NeedsYouItem[]>([])
const mockAnswerQuestions = vi.fn()
const mockAllowPermission = vi.fn()
const mockDenyPermission = vi.fn()
const mockSetPermissionModeFor = vi.fn()
const mockRecordPermissionDecision = vi.fn()
const mockSetDraftFor = vi.fn()
const mockSendOrQueue = vi.fn(async () => true)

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
    getPermissionsFor: () => [],
    spaceOfConversation: () => 'space-a',
    answerQuestions: mockAnswerQuestions,
    allowPermission: mockAllowPermission,
    denyPermission: mockDenyPermission,
    choosePermissionOption: vi.fn(async () => 'delivered'),
    decidePermission: vi.fn(async () => 'delivered'),
    setPermissionModeFor: mockSetPermissionModeFor,
    recordPermissionDecision: mockRecordPermissionDecision,
    setDraftFor: mockSetDraftFor,
    addAlwaysAllowTool: vi.fn(),
    isHttpAgenticConv: () => false
  })
}))

import MidChatNeedsBar from '../MidChatNeedsBar.vue'

function makeQuestionItem(
  id: string,
  spaceId: string,
  convId: string,
  question: string
): NeedsYouItem {
  const req: PermissionRequest = {
    requestId: id,
    toolName: 'AskUserQuestion',
    toolInput: {
      questions: [
        {
          question,
          options: [{ label: 'Yes' }, { label: 'No' }]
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
    context: 'Feature chat',
    target: { kind: 'conversation', conversationId: convId, toolName: 'AskUserQuestion' },
    actions: ['answer'],
    permissionRequest: req
  }
}

function makePermissionItem(
  id: string,
  spaceId: string,
  convId: string,
  command: string
): NeedsYouItem {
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
    label: 'Claude wants to use Bash',
    actionText: `Allow ${command}`,
    createdAt: 200,
    context: 'Build chat',
    target: { kind: 'conversation', conversationId: convId, toolName: 'Bash' },
    actions: ['allow', 'deny'],
    permissionRequest: req,
    command
  }
}

describe('MidChatNeedsBar (WS73-3)', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.clearAllMocks()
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
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('renders nothing when empty or when all items belong to excluded conversations/jobs', async () => {
    mockNeedsYou.value = [
      makeQuestionItem('q-self', 'space-a', 'conv-current', 'Own question'),
      {
        id: 'ask-inline',
        spaceId: 'space-a',
        kind: 'squad',
        inlineKind: 'familiar-ask',
        label: 'Mission inline ask',
        actionText: 'Mission inline ask',
        createdAt: 150,
        context: 'Pip',
        target: {
          kind: 'squad',
          ask: {
            id: 'ask-inline',
            ask: { kind: 'stuck', jobId: 'job-1', note: 'blocked' },
            familiar: { id: 'pip', name: 'Pip', avatar: { species: 'cat', color: 'slate' } },
            spaceId: 'space-a',
            label: 'Mission inline ask',
            job: { id: 'job-1', title: 'Docs', state: 'stuck', chatId: 'conv-job' } as never,
            options: [],
            createdAt: 150
          }
        },
        actions: []
      }
    ]

    ;({ wrapper } = mountInApp(MidChatNeedsBar, {
      props: {
        excludeConversationId: 'conv-current',
        excludeJobIds: ['job-1']
      }
    }))
    await settle()

    expect(wrapper.find('[data-mid-chat-needs-bar]').exists()).toBe(false)
  })

  it('shows collapsed 1-line bar, expands on Answer here, stays open until last item clears', async () => {
    mockNeedsYou.value = [
      makeQuestionItem('q1', 'space-a', 'conv-a', 'Choose storage format'),
      makePermissionItem('p1', 'space-b', 'conv-b', 'npm test')
    ]

    ;({ wrapper } = mountInApp(MidChatNeedsBar, {
      props: { excludeConversationId: 'conv-hub' }
    }))
    await settle()

    const collapsed = wrapper.find('[data-mid-chat-needs-bar="collapsed"]')
    expect(collapsed.exists()).toBe(true)
    expect(collapsed.text()).toContain('kleron')
    expect(collapsed.text()).toContain('Choose storage format')
    expect(wrapper.find('[data-mid-chat-more]').text()).toContain('(+1 more)')

    // Expand inline via Answer here
    await wrapper.find('[data-mid-chat-answer-here]').trigger('click')
    await settle()

    expect(wrapper.find('[data-mid-chat-needs-bar="expanded"]').exists()).toBe(true)
    expect(wrapper.find('[data-mid-chat-counter]').text()).toBe('1/2')

    // Answer the first item inline -> must stay expanded and advance to item 2!
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Yes')!
      .trigger('click')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Submit')!
      .trigger('click')
    await settle()

    expect(mockAnswerQuestions).toHaveBeenCalledWith(
      'conv-a',
      'q1',
      { 'Choose storage format': 'Yes' },
      undefined
    )
    expect(wrapper.find('[data-mid-chat-needs-bar="expanded"]').exists()).toBe(true)
    expect(wrapper.find('[data-mid-chat-counter]').text()).toBe('1/1')
    expect(wrapper.text()).toContain('oscine')
    expect(wrapper.text()).toContain('npm test')

    // Resolve the last remaining item -> bar collapses and disappears.
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Allow')!
      .trigger('click')
    await settle()

    expect(mockAllowPermission).toHaveBeenCalledWith('conv-b', 'p1')
    expect(wrapper.find('[data-mid-chat-needs-bar]').exists()).toBe(false)
  })

  it('hands off to SideChat Queue on Queue / Side queue click', async () => {
    mockNeedsYou.value = [makePermissionItem('p1', 'space-b', 'conv-b', 'npm run build')]
    const sideChat = useHubSideChat()

    ;({ wrapper } = mountInApp(MidChatNeedsBar, {
      props: { excludeConversationId: 'conv-hub' }
    }))
    await settle()

    await wrapper.find('[data-mid-chat-open-queue]').trigger('click')
    await settle()

    expect(sideChat.target.value).toEqual({
      kind: 'queue',
      currentKey: 'p1',
      skippedKeys: []
    })
  })
})
