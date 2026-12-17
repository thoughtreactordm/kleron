// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { clipToolResult, TOOL_RESULT_MAX_CHARS } from '@shared/streamEvents'
import type { ChatMessagePart } from '@shared/chat'
import { buildSegments, groupRoundParts } from '@renderer/composables/useMessageSegments'
import ChatToolCard from '../ChatToolCard.vue'
import RoundGroupView from '../RoundGroupView.vue'
import ToolResultBody from '../ToolResultBody.vue'

describe('Background task attribution and failure tail', () => {
  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('clipToolResult with preferTail keeps the failing tail lines', () => {
    const clipped = clipToolResult(
      'vite warning line\n'.repeat(800) + 'error TS2339: Property foo does not exist\n',
      { preferTail: true }
    )
    expect(clipped.truncated).toBe(true)
    expect(clipped.content.length).toBeLessThanOrEqual(TOOL_RESULT_MAX_CHARS)
    expect(clipped.content).toContain('error TS2339: Property foo does not exist')
  })

  it('buildSegments + groupRoundParts reconcile backgrounded shell calls split by interim text', () => {
    const parts: ChatMessagePart[] = [
      { type: 'tool-use', callId: 'c1', toolName: 'Bash', summary: 'Shell: npx eslint' },
      {
        type: 'tool-result',
        callId: 'c1',
        content: 'Tool is running as a background task with task id: task-730'
      },
      { type: 'text', text: 'Waiting for build...' },
      {
        type: 'tool-result',
        callId: 'c2',
        content: 'Background task task-730 failed.\nCommand exited with code 2',
        isError: true,
        exitCode: 2
      }
    ]
    const segments = buildSegments(parts, false)
    const rounds = segments.filter((s) => s.kind === 'round')
    expect(rounds.length).toBe(1)
    const roundSeg = rounds[0]!
    if (roundSeg.kind !== 'round') throw new Error('expected a round segment')
    const groups = groupRoundParts(roundSeg.parts)
    expect(groups.length).toBe(1)
    expect(groups[0]!.kind).toBe('tool-card')
    const card = groups[0]!
    if (card.kind !== 'tool-card') throw new Error('expected a tool-card group')
    expect(card.result?.isError).toBe(true)
    expect(card.result?.taskId).toBe('task-730')
  })

  it('ChatToolCard transitions from pending Running pill to terminal headers', () => {
    const toolUse = {
      type: 'tool-use' as const,
      callId: 'c1',
      toolName: 'Bash',
      summary: 'Shell: npx eslint'
    }

    const pending = mountInApp(ChatToolCard, {
      props: {
        toolUse,
        result: {
          type: 'tool-result',
          callId: 'c1',
          content: 'Tool is running as a background task with task id: task-730'
        }
      }
    })
    expect(pending.wrapper.text()).toContain('Running')
    pending.wrapper.unmount()

    const failed = mountInApp(ChatToolCard, {
      props: {
        toolUse,
        result: {
          type: 'tool-result',
          callId: 'c1',
          content: 'Command exited with code 2',
          isError: true,
          exitCode: 2,
          taskId: 'task-730',
          durationMs: 52000
        }
      }
    })
    expect(failed.wrapper.text()).not.toContain('Running')
    expect(failed.wrapper.text()).toContain('Failed · exit 2 · 0:52')
    failed.wrapper.unmount()

    const done = mountInApp(ChatToolCard, {
      props: {
        toolUse,
        result: {
          type: 'tool-result',
          callId: 'c1',
          content: 'Command exited with code 0',
          isError: false,
          exitCode: 0,
          taskId: 'task-738',
          durationMs: 45000
        }
      }
    })
    expect(done.wrapper.text()).not.toContain('Running')
    expect(done.wrapper.text()).toContain('Done · 0:45')
    done.wrapper.unmount()
  })

  it('RoundGroupView renders an attributed header for a standalone background-task result', () => {
    const { wrapper } = mountInApp(RoundGroupView, {
      props: {
        group: {
          kind: 'tool-result',
          part: {
            type: 'tool-result',
            content: 'Command exited with code 2',
            isError: true,
            exitCode: 2,
            taskId: 'task-730',
            sourceSummary: 'Shell: npx eslint',
            durationMs: 52000
          }
        },
        streaming: false
      }
    })
    expect(wrapper.text()).toContain('Shell: npx eslint · task-730 · exit 2 · 0:52')
    wrapper.unmount()
  })

  it('ToolResultBody surfaces failing tail lines and exit code above long logs', () => {
    const lines: string[] = [
      ...Array.from({ length: 14 }, (_, i: number): string => 'vite warning ' + String(i)),
      'error TS2339: bad prop',
      'Command exited with code 2'
    ]
    const { wrapper } = mountInApp(ToolResultBody, {
      props: {
        blocks: [{ kind: 'text', text: lines.join('\n'), error: true }],
        isError: true,
        exitCode: 2
      }
    })
    const tail = wrapper.find('[data-testid="tool-result-failure-tail"]')
    expect(tail.exists()).toBe(true)
    expect(tail.text()).toContain('exit 2')
    expect(tail.text()).toContain('error TS2339: bad prop')
    wrapper.unmount()
  })
})
