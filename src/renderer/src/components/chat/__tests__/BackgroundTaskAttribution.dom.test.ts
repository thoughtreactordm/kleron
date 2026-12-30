// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { clipToolResult, TOOL_RESULT_MAX_CHARS } from '@shared/streamEvents'
import type { ChatMessagePart } from '@shared/chat'
import { buildSegments, groupRoundParts } from '@renderer/composables/useMessageSegments'
import {
  extractBackgroundTaskId,
  isBackgroundPendingResult
} from '@renderer/utils/toolResultAttribution'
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

  it('ChatToolCard transitions from pending Running pill to unified non-duplicated terminal headers', () => {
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
    const failedText = failed.wrapper.text()
    expect(failedText).not.toContain('Running')
    expect(failedText).not.toContain('Shell:')
    expect(failedText).toContain('npx eslint')
    expect(failedText).toContain('52s')
    // Exit code appears once — never doubled as `exit 2` + `Failed · exit 2`.
    expect(failedText.match(/exit 2/g)).toHaveLength(1)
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
    const doneText = done.wrapper.text()
    expect(doneText).not.toContain('Running')
    expect(doneText).not.toContain('Done')
    expect(doneText).toContain('45s')
    expect(done.wrapper.find('[aria-label="Succeeded"]').exists()).toBe(true)
    done.wrapper.unmount()

    const fastDone = mountInApp(ChatToolCard, {
      props: {
        toolUse: {
          type: 'tool-use' as const,
          callId: 'c2',
          toolName: 'command_execution',
          summary: 'Shell: "C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powersh…',
          toolInput: {
            command:
              '"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -NoProfile -Command "git status --short"'
          }
        },
        result: {
          type: 'tool-result',
          callId: 'c2',
          content: 'M src/app.ts',
          isError: false,
          exitCode: 0,
          durationMs: 240
        }
      }
    })
    const fastText = fastDone.wrapper.text()
    expect(fastText).toContain('git status --short')
    expect(fastText).not.toContain('WindowsPowerShell')
    expect(fastText).not.toContain('0:00')
    expect(fastText).not.toContain('0s')
    expect(fastText).not.toContain('M src/app.ts')
    fastDone.wrapper.unmount()
  })

  it('marks a finished shell call once, even when its output mentions a background task', () => {
    const content = [
      'one',
      'two',
      'three',
      'Tool is running as a background task with task id: task-730'
    ].join('\n')
    expect(extractBackgroundTaskId(content)).toBeNull()
    expect(isBackgroundPendingResult({ content })).toBe(false)

    const { wrapper } = mountInApp(ChatToolCard, {
      props: {
        toolUse: { type: 'tool-use', callId: 'c1', toolName: 'Bash', summary: 'Shell: cat x' },
        // Saved by an older version, which read the id out of the output.
        result: { type: 'tool-result', callId: 'c1', content, taskId: 'task-730' }
      }
    })
    expect(wrapper.text()).not.toContain('Running')
    expect(wrapper.text()).not.toContain('Done')
    expect(wrapper.findAll('[aria-label="Succeeded"]')).toHaveLength(1)
    wrapper.unmount()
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
