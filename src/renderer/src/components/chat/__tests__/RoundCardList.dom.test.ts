// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import type { RoundInnerPart, ThinkingPart } from '@renderer/composables/useMessageSegments'
import RoundCardList from '../RoundCardList.vue'
import ThoughtRow from '../ThoughtRow.vue'

const thought = (text: string): ThinkingPart => ({ type: 'thinking', text })
const call = (callId: string): RoundInnerPart => ({
  type: 'tool-use',
  toolName: 'Bash',
  callId,
  summary: `Shell: ${callId}`
})
const result = (callId: string): RoundInnerPart => ({
  type: 'tool-result',
  callId,
  content: 'ok',
  isError: false
})

describe('RoundCardList: what animates while a reply streams', () => {
  beforeEach(() => {
    stubWindowApi()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shimmers only the thought being written', () => {
    const [old, live] = [thought('old'), thought('live')]
    const { wrapper } = mountInApp(RoundCardList, {
      props: { parts: [old, result('x'), live], streaming: true, runningThought: live }
    })
    const thoughts = wrapper.findAllComponents(ThoughtRow)
    expect(thoughts.map((t) => t.text())).toEqual(['Thought', 'Thinking…live'])
  })

  it('shows a thought before a delegate and one before a wait folded into its card', () => {
    const delegate = (callId: string, jobId: string): RoundInnerPart[] => [
      {
        type: 'tool-use',
        toolName: 'kleron_delegate',
        callId,
        summary: 'Delegate',
        toolInput: { prompt: 'Check the tests' }
      },
      { type: 'tool-result', callId, content: JSON.stringify({ jobId, status: 'started' }) }
    ]
    const { wrapper } = mountInApp(RoundCardList, {
      props: {
        parts: [
          thought('why delegate'),
          ...delegate('d1', 'dlg-1'),
          thought('why wait'),
          {
            type: 'tool-use',
            toolName: 'kleron_delegate_await',
            callId: 'w1',
            summary: 'Await',
            toolInput: { jobId: 'dlg-1' }
          },
          {
            type: 'tool-result',
            callId: 'w1',
            content: JSON.stringify({ success: true, result: 'done' })
          }
        ],
        streaming: false
      }
    })
    const thoughts = wrapper.findAllComponents(ThoughtRow).map((t) => t.props('parts'))
    expect(thoughts).toEqual([[thought('why delegate')], [thought('why wait')]])
  })

  it('collapses a thought when it ends, and keeps one the user opened open', async () => {
    vi.useFakeTimers()
    const [first, second] = [thought('read the file'), thought('next')]
    const props = reactive({
      parts: [first] as RoundInnerPart[],
      streaming: true,
      runningThought: first as ThinkingPart | null
    })
    const { wrapper } = mountInApp(RoundCardList, { props })
    const row = (i: number): string => wrapper.findAllComponents(ThoughtRow)[i]!.text()
    expect(row(0)).toContain('read the file')

    await vi.advanceTimersByTimeAsync(2000)
    props.parts = [first, call('a'), second]
    props.runningThought = second
    await vi.advanceTimersByTimeAsync(1000)
    expect(row(0)).toBe('Thought for 2 seconds')

    await wrapper.findAllComponents(ThoughtRow)[0]!.find('button').trigger('click')
    expect(row(0)).toContain('read the file')
    props.streaming = false
    props.runningThought = null
    await vi.advanceTimersByTimeAsync(1000)
    expect(row(0)).toContain('read the file')
    expect(row(1)).toBe('Thought for 1 second')
  })

  it('keeps a spinner on each call that has no result yet', () => {
    const { wrapper } = mountInApp(RoundCardList, {
      props: { parts: [call('a'), call('b'), call('c'), result('b')], streaming: true }
    })
    const running = wrapper.findAll('.chat-card').map((c) => c.text().includes('Running'))
    expect(running).toEqual([true, false, true])
  })
})
