import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { effectScope } from 'vue'
import { setupHarness, streamTerminal, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import {
  buildNeedsYouActionText,
  extractPlanSummary,
  parseNeedsYouQuestions,
  useNeedsYou,
  useNeedsYouBySpace
} from '../useNeedsYou'
import type { ConversationSummary } from '@shared/chatDb'
import type { SquadAskView } from '@shared/familiar/squadThread'
import type { PermissionRequest } from '@shared/streamEvents'

const summary = (
  id: string,
  title = id,
  origin?: ConversationSummary['origin']
): ConversationSummary =>
  ({ id, title, pinned: false, updatedAt: 1, messageCount: 0, origin }) as ConversationSummary

describe('useNeedsYou (WS73-3)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let app: ReturnType<typeof useAppStore>
  let squad: ReturnType<typeof useSquadStatusStore>

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z'))
    h = setupHarness()
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({})
    await useSettingsStore().hydrate()
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub'
        ? [
            summary('hub-active', 'Hub main'),
            summary('hub-vivi', 'Vivi', { kind: 'squad', familiar: 'vivi' })
          ]
        : [summary('conv-a', 'Landing page')]
    )
    ;(h.api.squadAsks as Mock).mockResolvedValue([])
    app = useAppStore()
    chat = useChatStore()
    squad = useSquadStatusStore()
    await app.openProject({ path: '/projects/alpha', name: 'alpha' })
    await chat.loadConversations()
    atHub.value = true
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('produces structured inline payloads for AskUserQuestion, ExitPlanMode, permissions, and Familiar asks', async () => {
    const scope = effectScope()
    const items = scope.run(() => useNeedsYou())!

    vi.setSystemTime(new Date('2026-12-30T10:00:01.000Z'))
    const questionReq: PermissionRequest = {
      requestId: 'req-q',
      toolName: 'AskUserQuestion',
      toolInput: {
        questions: [
          {
            question: 'Choose mission storage format',
            header: 'Storage',
            options: [
              { label: 'SQLite', description: 'Local Hub database' },
              { label: 'JSON', description: 'Flat files' }
            ]
          }
        ]
      }
    }
    chat.ingestPermissionRequest(streamTerminal('conv-a'), questionReq)

    vi.setSystemTime(new Date('2026-12-30T10:00:02.000Z'))
    const bashReq: PermissionRequest = {
      requestId: 'req-bash',
      toolName: 'Bash',
      toolInput: { command: 'npm run build' }
    }
    chat.ingestPermissionRequest(streamTerminal('conv-a'), bashReq)

    vi.setSystemTime(new Date('2026-12-30T10:00:03.000Z'))
    const policyReq: PermissionRequest = {
      requestId: 'req-denied',
      toolName: 'Bash',
      toolInput: { command: 'rm -rf /' },
      policyDenied: { reason: 'Blocked by command policy' }
    }
    chat.ingestPermissionRequest(streamTerminal('conv-a'), policyReq)

    const famAsk: SquadAskView = {
      id: 'ask-1',
      ask: { kind: 'delete', jobId: 'job-1', what: 'old draft', target: 'old-draft.md' },
      familiar: { id: 'pip', name: 'Pip', avatar: { species: 'cat', color: 'violet' } },
      spaceId: shownSpaceId.value,
      label: 'Delete old-draft.md?',
      job: null,
      options: [],
      createdAt: new Date('2026-12-30T10:00:00.500Z').getTime()
    }
    ;(h.api.squadAsks as Mock).mockResolvedValue([famAsk])
    await squad.refresh()

    // Oldest-first across Familiar asks + space blockers.
    expect(items.value.map((i) => i.id)).toEqual(['ask-1', 'req-q', 'req-bash', 'req-denied'])

    const [first, second, third, fourth] = items.value
    expect(first).toMatchObject({
      id: 'ask-1',
      kind: 'squad',
      inlineKind: 'familiar-ask',
      actionText: 'Delete old-draft.md?',
      familiarAsk: famAsk,
      actions: []
    })

    expect(second).toMatchObject({
      id: 'req-q',
      kind: 'ask_user',
      inlineKind: 'question',
      actionText: 'Choose mission storage format',
      actions: ['answer'],
      questions: [
        {
          question: 'Choose mission storage format',
          header: 'Storage',
          options: [
            { label: 'SQLite', description: 'Local Hub database' },
            { label: 'JSON', description: 'Flat files' }
          ]
        }
      ]
    })
    expect(second.permissionRequest?.requestId).toBe('req-q')

    expect(third).toMatchObject({
      id: 'req-bash',
      kind: 'permission',
      inlineKind: 'permission',
      command: 'npm run build',
      actionText: 'Allow npm run build',
      actions: ['allow', 'deny']
    })

    expect(fourth).toMatchObject({
      id: 'req-denied',
      kind: 'permission',
      inlineKind: 'permission',
      actionText: 'Blocked Bash',
      actions: []
    })

    scope.stop()
  })

  it('produces structured plan payload for ExitPlanMode with approve/reject actions', () => {
    const scope = effectScope()
    const items = scope.run(() => useNeedsYou())!

    chat.ingestPermissionRequest(streamTerminal('conv-a'), {
      requestId: 'req-plan',
      toolName: 'ExitPlanMode',
      toolInput: {
        plan: '# Migrate Hub shell\n\n1. Update view\n2. Add tests',
        planFilePath: 'docs/hub-plan.md'
      }
    })

    expect(items.value).toHaveLength(1)
    expect(items.value[0]).toMatchObject({
      id: 'req-plan',
      kind: 'ask_user',
      inlineKind: 'plan',
      planSummary: 'Migrate Hub shell',
      planFilePath: 'docs/hub-plan.md',
      actionText: 'Review hub-plan.md plan',
      actions: ['approve', 'reject']
    })
    expect(items.value[0].permissionRequest?.requestId).toBe('req-plan')

    scope.stop()
  })

  it('breaks identical timestamps deterministically by id', () => {
    const scope = effectScope()
    const items = scope.run(() => useNeedsYou())!

    // Same timestamp -> sorted alphabetically by id.
    chat.ingestPermissionRequest(streamTerminal('conv-a'), {
      requestId: 'req-z',
      toolName: 'Edit',
      toolInput: {}
    })
    chat.ingestPermissionRequest(streamTerminal('conv-a'), {
      requestId: 'req-a',
      toolName: 'Write',
      toolInput: {}
    })

    expect(items.value.map((i) => i.id)).toEqual(['req-a', 'req-z'])
    scope.stop()
  })

  it('suppresses the active center Hub chat while exposing Familiar and background Hub blockers', () => {
    const scope = effectScope()
    const items = scope.run(() => useNeedsYou())!
    const bySpace = scope.run(() => useNeedsYouBySpace())!

    chat.currentConversationId = 'hub-active'

    chat.ingestPermissionRequest(streamTerminal('hub-active'), {
      requestId: 'req-hub-self',
      toolName: 'Bash',
      toolInput: { command: 'echo self' }
    })
    chat.ingestPermissionRequest(streamTerminal('hub-vivi'), {
      requestId: 'req-vivi',
      toolName: 'Bash',
      toolInput: { command: 'git status' }
    })

    // Active center Hub chat is hidden while on Hub, but Familiar Hub thread is exposed.
    expect(items.value.map((i) => i.id)).toEqual(['req-vivi'])
    expect(items.value[0].spaceId).toBe('')
    expect(items.value[0].context).toBe('Vivi')
    // Hub-only blocker does not light an unrelated space tile.
    expect(bySpace.value.size).toBe(0)

    // Once the user enters a space (!atHub), even hub-active is off-screen and surfaced.
    atHub.value = false
    expect(items.value.map((i) => i.id)).toEqual(['req-hub-self', 'req-vivi'])

    scope.stop()
  })

  it('parses helper utilities defensively', () => {
    expect(
      parseNeedsYouQuestions({
        requestId: 'q',
        toolName: 'AskUserQuestion',
        toolInput: {
          questions: [
            null,
            {
              question: '  Pick one  ',
              multiSelect: true,
              options: [{ label: 'A' }, { label: '' }]
            }
          ]
        }
      })
    ).toEqual([{ question: 'Pick one', multiSelect: true, options: [{ label: 'A' }] }])

    expect(
      extractPlanSummary({
        requestId: 'p',
        toolName: 'ExitPlanMode',
        toolInput: { plan: '\n\n## Build Queue\nDetails' }
      })
    ).toBe('Build Queue')

    expect(
      buildNeedsYouActionText(
        { requestId: 'p', toolName: 'ExitPlanMode', toolInput: {} },
        'Claude',
        [],
        'Build Queue'
      )
    ).toBe('Review plan: Build Queue')
  })
})
