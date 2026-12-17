// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import type { ChatMessagePart } from '@shared/chat'
import type { DiffCardFile } from '@shared/diffCard'
import { deriveLiveBusyStatus } from '@shared/chat/liveActivity'
import { buildSegments, type DiffSliceSegment } from '@renderer/composables/useMessageSegments'
import ChatDiffCard from '../ChatDiffCard.vue'

const toolUse: ChatMessagePart = {
  type: 'tool-use',
  callId: 'e1',
  toolName: 'Edit',
  summary: 'Edit: src/a.ts',
  filePath: 'src/a.ts',
  toolInput: { file_path: 'src/a.ts', old_string: 'const a = 1', new_string: 'const a = 2' }
}

const deniedResult: ChatMessagePart = {
  type: 'tool-result',
  callId: 'e1',
  isError: true,
  content: "The user doesn't want to proceed with this tool use."
}

const appliedResult: ChatMessagePart = {
  type: 'tool-result',
  callId: 'e1',
  isError: false,
  content: 'Updated src/a.ts'
}

const files: DiffCardFile[] = [
  {
    filePath: 'src/renderer/src/stores/chat.ts',
    patch: '@@ -1,2 +1,2 @@\n-const a = 1\n+const a = 2',
    additions: 8,
    deletions: 2
  }
]

describe('Rejected file edit diff card (WS21-22)', (): void => {
  beforeEach((): void => {
    stubWindowApi()
  })

  afterEach((): void => {
    document.body.innerHTML = ''
  })

  it('marks a denied Edit as a rejected diff-slice without an orphan round segment', (): void => {
    const segments = buildSegments([toolUse, deniedResult], false)
    const slice = segments.find((s): s is DiffSliceSegment => s.kind === 'diff-slice')
    expect(slice).toBeDefined()
    expect(slice?.rejected).toBe(true)
    expect(slice?.rejectionReason ?? '').toContain("The user doesn't want to proceed")
    expect(segments.some((s): boolean => s.kind === 'round')).toBe(false)
  })

  it('keeps an applied Edit as a non-rejected diff-slice', (): void => {
    const segments = buildSegments([toolUse, appliedResult], false)
    const slice = segments.find((s): s is DiffSliceSegment => s.kind === 'diff-slice')
    expect(slice).toBeDefined()
    expect(slice?.rejected).toBeUndefined()
  })

  it('renders the rejection note and hides the +/- counters for a rejected slice', (): void => {
    const { wrapper } = mountInApp(ChatDiffCard, {
      props: {
        variant: 'slice',
        rejected: true,
        rejectionReason: "The user doesn't want to proceed with this tool use.",
        files
      }
    })
    const text = wrapper.text()
    expect(text).toContain('Rejected')
    expect(text).toContain("The user doesn't want to proceed")
    expect(text).not.toContain('+8')
    expect(text).not.toContain('−2')
    const buttons = wrapper.findAll('button').filter((b): boolean => b.text() === 'Diff')
    expect(buttons).toHaveLength(0)
  })

  it('renders the +/- counters and no rejection note for an applied slice', (): void => {
    const { wrapper } = mountInApp(ChatDiffCard, {
      props: { variant: 'slice', rejected: false, files }
    })
    const text = wrapper.text()
    expect(text).toContain('+8')
    expect(text).toContain('−2')
    expect(text).not.toContain('Rejected')
  })

  it('derives waiting-permission status while an edit awaits approval', (): void => {
    const status = deriveLiveBusyStatus({
      parts: [
        {
          type: 'tool-use',
          callId: 'e1',
          toolName: 'Edit',
          summary: 'Edit: src/a.ts',
          filePath: 'src/a.ts'
        }
      ],
      hasPendingPermission: true,
      startedAt: 1000
    })
    expect(status.phase).toBe('waiting-permission')
    expect(status.label).toBe('Waiting for your approval…')
    expect(status.label).not.toBe('Editing files…')
  })

  it('does not mark an OS filesystem error (EACCES: permission denied) as a rejected diff-slice', (): void => {
    const osDeniedResult: ChatMessagePart = {
      type: 'tool-result',
      callId: 'e1',
      isError: true,
      content: 'EACCES: permission denied, open /protected/file.ts'
    }
    const segments = buildSegments([toolUse, osDeniedResult], false)
    const slice = segments.find((s): s is DiffSliceSegment => s.kind === 'diff-slice')
    expect(slice).toBeDefined()
    expect(slice?.rejected).toBeUndefined()
    expect(segments.some((s): boolean => s.kind === 'round')).toBe(true)
  })
})
