import { describe, expect, it } from 'vitest'
import { describeLiveToolActivity as describeFamiliarLiveToolActivity } from '../familiar/liveActivity'
import {
  deriveLiveBusyStatus,
  describeLiveToolActivity,
  formatElapsedTimer,
  toolPartToLiveEvent
} from '../chat/liveActivity'
import type { ChatMessagePart } from '../chat'
import type { BackgroundTask } from '../streamEvents'

const START = 1_700_000_000_000

function delegateTask(id: string, overrides: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    id,
    taskType: 'delegate',
    label: `Delegate ${id}`,
    startedAt: START,
    status: 'running',
    subagent: {
      source: 'kleron-delegate',
      role: 'Researcher',
      model: 'claude:sonnet-4-6'
    },
    ...overrides
  }
}

describe('describeLiveToolActivity (Familiar re-export)', () => {
  it('describes git commit with subject when present', () => {
    expect(
      describeFamiliarLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'bash',
        toolInput: { command: 'git commit -m "feat(squad): add resize handles"' }
      })
    ).toEqual({
      icon: 'i-tabler-git-commit',
      text: 'Committing “feat(squad): add resize handles” to git now…'
    })
  })

  it('describes git push, PR creation, tests, and checks', () => {
    expect(
      describeFamiliarLiveToolActivity({
        type: 'agent:shell-cmd',
        message: 'git push -u origin ws43/popover-resize'
      })?.text
    ).toBe('Now pushing the branch…')

    expect(
      describeFamiliarLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'run_command',
        toolInput: { CommandLine: 'npx vitest run foo.test.ts' }
      })?.text
    ).toBe('Running tests now…')

    expect(
      describeFamiliarLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'mcp_kleron_kleron_run_checks'
      })?.text
    ).toBe('Running project checks and tests…')
  })

  it('describes file edits, reads, searches, and memory writes', () => {
    expect(
      describeFamiliarLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'edit_file',
        toolInput: { Path: '/repo/src/components/FamiliarThreadPopover.vue' }
      })?.text
    ).toBe("I'm editing FamiliarThreadPopover.vue…")

    expect(
      describeFamiliarLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'grep',
        toolInput: { pattern: 'usePopoverResize' }
      })?.text
    ).toBe('Searching for “usePopoverResize”…')

    expect(
      describeFamiliarLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'kleron_squad_propose_edit',
        toolInput: { target: 'playbook' }
      })?.text
    ).toBe('Proposing a playbook edit…')

    expect(
      describeFamiliarLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'kleron_squad_propose_edit',
        toolInput: { target: 'you' }
      })?.text
    ).toBe('Proposing an update to About you…')
  })

  it('returns null for non-tool events without toolName', () => {
    expect(describeFamiliarLiveToolActivity({ type: 'agent:thinking' })).toBeNull()
  })
})

describe('describeLiveToolActivity (neutral chat voice)', () => {
  it('produces crisp neutral labels for edits, reads, searches, and MCP tools', () => {
    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'Edit',
        toolInput: { file_path: '/repo/src/components/WikiEditView.vue' }
      })
    ).toEqual({
      icon: 'i-tabler-file-pencil',
      text: 'Editing WikiEditView.vue…'
    })

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'Read',
        toolInput: { file_path: 'src/renderer/src/stores/layout.ts' }
      })
    ).toEqual({
      icon: 'i-tabler-file-text',
      text: 'Reading layout.ts…'
    })

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'Grep',
        toolInput: { pattern: 'useChatStore' }
      })
    ).toEqual({
      icon: 'i-tabler-file-search',
      text: 'Searching “useChatStore”…'
    })

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'mcp__kleron__kleron_kanban_list_cards'
      })
    ).toEqual({
      icon: 'i-tabler-layout-kanban',
      text: 'Checking Kanban board…'
    })

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'mcp__kleron__kleron_wiki_update'
      })
    ).toEqual({
      icon: 'i-tabler-book',
      text: 'Updating wiki…'
    })

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'mcp__nuxt-ui-remote__get-component'
      })
    ).toEqual({
      icon: 'i-tabler-tool',
      text: 'Calling get-component…'
    })
  })

  it('tells board reads and wiki writes apart in the Familiar voice too', () => {
    const say = (tool: string): string | undefined =>
      describeLiveToolActivity(
        { type: 'agent:tool-use', toolName: `mcp__kleron__${tool}` },
        { voice: 'familiar' }
      )?.text
    expect(say('kleron_kanban_get_board')).toBe('Checking the kanban board…')
    expect(say('kleron_kanban_move_card')).toBe('Updating the kanban board…')
    expect(say('kleron_wiki_read')).toBe('Reading the project wiki…')
    expect(say('kleron_wiki_update')).toBe('Updating the project wiki…')
  })

  it('adapts message tool-use parts via toolPartToLiveEvent', () => {
    const event = toolPartToLiveEvent({
      toolName: 'Edit',
      filePath: '/repo/src/stores/chat.ts',
      summary: 'Edit chat.ts'
    })
    expect(describeLiveToolActivity(event)).toEqual({
      icon: 'i-tabler-file-pencil',
      text: 'Editing chat.ts…'
    })

    const shellEvent = toolPartToLiveEvent({
      toolName: 'Bash',
      summary: '$ npm run lint'
    })
    expect(describeLiveToolActivity(shellEvent)).toEqual({
      icon: 'i-tabler-sparkles',
      text: 'Running linter…'
    })
  })
})

describe('deriveLiveBusyStatus', () => {
  it('returns connecting before the first stream chunk', () => {
    expect(deriveLiveBusyStatus({ parts: [], startedAt: START })).toEqual({
      phase: 'connecting',
      icon: 'i-tabler-loader-2',
      label: 'Connecting…',
      startedAt: START
    })
  })

  it('returns thinking when thinking is streaming or after a completed tool result', () => {
    const thinking: ChatMessagePart[] = [{ type: 'thinking', text: 'Working out the steps' }]
    expect(deriveLiveBusyStatus({ parts: thinking, startedAt: START })).toMatchObject({
      phase: 'thinking',
      icon: 'i-tabler-sparkles',
      label: 'Thinking…'
    })

    const afterTool: ChatMessagePart[] = [
      {
        type: 'tool-use',
        toolName: 'Read',
        callId: 'c1',
        summary: 'Read layout.ts',
        filePath: 'src/stores/layout.ts'
      },
      { type: 'tool-result', callId: 'c1', content: 'ok' }
    ]
    expect(deriveLiveBusyStatus({ parts: afterTool, startedAt: START })).toMatchObject({
      phase: 'thinking',
      label: 'Thinking…'
    })
  })

  it('returns specific tool activity for the latest uncompleted tool-use part', () => {
    const parts: ChatMessagePart[] = [
      {
        type: 'tool-use',
        toolName: 'Read',
        callId: 'c1',
        summary: 'Read a.ts',
        filePath: 'a.ts'
      },
      { type: 'tool-result', callId: 'c1', content: 'contents' },
      {
        type: 'tool-use',
        toolName: 'Edit',
        callId: 'c2',
        summary: 'Edit GeneratingIndicator.vue',
        filePath: 'src/renderer/src/components/chat/GeneratingIndicator.vue'
      }
    ]
    expect(deriveLiveBusyStatus({ parts, startedAt: START })).toEqual({
      phase: 'tool',
      icon: 'i-tabler-file-pencil',
      label: 'Editing GeneratingIndicator.vue…',
      startedAt: START
    })
  })

  it('handles positional tool-use without callId', () => {
    const openParts: ChatMessagePart[] = [
      { type: 'tool-use', toolName: 'Grep', summary: 'Grep', toolInput: { pattern: 'LiveBusy' } }
    ]
    expect(deriveLiveBusyStatus({ parts: openParts, startedAt: START })).toMatchObject({
      phase: 'tool',
      label: 'Searching “LiveBusy”…'
    })

    const closedParts: ChatMessagePart[] = [
      ...openParts,
      { type: 'tool-result', content: 'matched' }
    ]
    expect(deriveLiveBusyStatus({ parts: closedParts, startedAt: START })).toMatchObject({
      phase: 'thinking',
      label: 'Thinking…'
    })
  })

  it('derives delegating from running background tasks after kleron_delegate returns immediately', () => {
    const parts: ChatMessagePart[] = [
      {
        type: 'tool-use',
        toolName: 'mcp__kleron__kleron_delegate',
        callId: 'd1',
        summary: 'Delegate research'
      },
      { type: 'tool-result', callId: 'd1', content: '{"jobId":"j1","status":"running"}' }
    ]

    const one = deriveLiveBusyStatus({
      parts,
      runningTasks: [delegateTask('j1')],
      startedAt: START
    })
    expect(one).toEqual({
      phase: 'delegating',
      icon: 'i-tabler-robot',
      label: 'Waiting on 1 delegate…',
      detail: 'Researcher · sonnet-4-6',
      startedAt: START
    })

    const two = deriveLiveBusyStatus({
      parts,
      runningTasks: [delegateTask('j1'), delegateTask('j2')],
      startedAt: START
    })
    expect(two).toEqual({
      phase: 'delegating',
      icon: 'i-tabler-robot',
      label: 'Waiting on 2 delegates…',
      startedAt: START
    })
  })

  it('omits placeholder models from single-delegate detail hints', () => {
    const res = deriveLiveBusyStatus({
      parts: [],
      runningTasks: [
        delegateTask('j1', {
          subagent: { source: 'antigravity-native', role: 'Auditor', model: 'inherit' }
        })
      ],
      startedAt: START
    })
    expect(res.detail).toBe('Auditor')
  })

  it('shows active tool ahead of background delegates, then returns to delegating', () => {
    const parts: ChatMessagePart[] = [
      {
        type: 'tool-use',
        toolName: 'Read',
        callId: 'r1',
        summary: 'Read chat.ts',
        filePath: 'src/stores/chat.ts'
      }
    ]
    expect(
      deriveLiveBusyStatus({
        parts,
        runningTasks: [delegateTask('j1')],
        startedAt: START
      })
    ).toMatchObject({
      phase: 'tool',
      label: 'Reading chat.ts…'
    })
  })

  it('prioritizes waiting-permission for pending permissions and ask_user tool calls', () => {
    expect(
      deriveLiveBusyStatus({
        parts: [{ type: 'thinking', text: 'waiting' }],
        runningTasks: [delegateTask('j1')],
        hasPendingPermission: true,
        startedAt: START
      })
    ).toEqual({
      phase: 'waiting-permission',
      icon: 'i-tabler-help-circle',
      label: 'Waiting for your approval…',
      startedAt: START
    })

    expect(
      deriveLiveBusyStatus({
        parts: [{ type: 'tool-use', toolName: 'kleron_ask_user', callId: 'q1', summary: 'Ask' }],
        startedAt: START
      })
    ).toMatchObject({
      phase: 'waiting-permission',
      label: 'Waiting for your response…'
    })
  })

  it('returns writing when text tokens are streaming', () => {
    expect(
      deriveLiveBusyStatus({
        parts: [{ type: 'text', text: 'Here is the summary' }],
        startedAt: START
      })
    ).toEqual({
      phase: 'writing',
      icon: 'i-tabler-pencil',
      label: 'Writing reply…',
      startedAt: START
    })

    expect(
      deriveLiveBusyStatus({
        parts: [],
        content: 'Plain streamed chunk',
        startedAt: START
      })
    ).toMatchObject({
      phase: 'writing',
      label: 'Writing reply…'
    })
  })

  it('derives background-task activity for non-delegate local_bash tasks', () => {
    const bashTask = (id: string, label: string): BackgroundTask => ({
      id,
      taskType: 'local_bash',
      label,
      startedAt: START,
      status: 'running'
    })

    expect(
      deriveLiveBusyStatus({
        parts: [{ type: 'text', text: 'Installing deps now…' }],
        runningTasks: [bashTask('agy-log:task-631', 'task-631 · Building bundle (12 KB)')],
        startedAt: START
      })
    ).toEqual({
      phase: 'tool',
      icon: 'i-tabler-terminal-2',
      label: 'Running background task…',
      detail: 'task-631 · Building bundle (12 KB)',
      startedAt: START
    })

    expect(
      deriveLiveBusyStatus({
        parts: [],
        runningTasks: [bashTask('agy-log:task-1', 'task-1'), bashTask('agy-log:task-2', 'task-2')],
        startedAt: START
      })
    ).toEqual({
      phase: 'tool',
      icon: 'i-tabler-terminal-2',
      label: 'Running 2 background tasks…',
      startedAt: START
    })
  })
})

describe('formatElapsedTimer', () => {
  it('formats seconds, minutes, and hours with zero-padded digits', () => {
    expect(formatElapsedTimer(-500)).toBe('0:00')
    expect(formatElapsedTimer(Number.NaN)).toBe('0:00')
    expect(formatElapsedTimer(0)).toBe('0:00')
    expect(formatElapsedTimer(4_200)).toBe('0:04')
    expect(formatElapsedTimer(72_000)).toBe('1:12')
    expect(formatElapsedTimer(3_725_000)).toBe('1:02:05')
  })
})
