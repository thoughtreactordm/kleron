// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowReactive } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import type { Segment } from '@renderer/composables/useMessageSegments'
import { useSettingsStore } from '@renderer/stores/settings'
import MessageParts from '../MessageParts.vue'

const text = (i: number): Segment => ({ kind: 'text', part: { type: 'text', text: `text ${i}` } })
const round = (i: number): Segment => ({
  kind: 'round',
  parts: [{ type: 'tool-use', toolName: 'Bash', callId: `c${i}`, summary: `Shell: ${i}` }]
})
const texts = (count: number): Segment[] => Array.from({ length: count }, (_, i) => text(i))

let w: VueWrapper

/** Mounts a reply; a change to the returned props re-renders it. */
function mountParts(segments: Segment[]): { segments: Segment[] } {
  const props = shallowReactive({
    segments,
    spacingClass: 'flex flex-col gap-3',
    renderedTextChunks: new Map(),
    isRoundCollapsed: false,
    streaming: true,
    runningThought: null,
    roundSummary: () => '',
    onMarkdownClick: () => {}
  })
  w = mountInApp(MessageParts, { props }).wrapper
  return props
}

const blocks = (): HTMLElement[] =>
  w.findAll<HTMLElement>('.chat-reply-block').map((b) => b.element)
const segs = (root: Element): number[] =>
  [...root.querySelectorAll<HTMLElement>('[data-chat-seg]')].map((e) => Number(e.dataset.chatSeg))
const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, i) => from + i)

describe('MessageParts: blocks of a reply', () => {
  beforeEach(() => {
    stubWindowApi({ settingsSet: vi.fn().mockResolvedValue(undefined) })
  })

  afterEach(() => {
    w.unmount()
  })

  it('holds 25 segments a block, numbered through the whole reply', async () => {
    mountParts(texts(60))
    await allMounted(60)
    expect(blocks().map(segs)).toEqual([range(0, 25), range(25, 50), range(50, 60)])
  })

  it('mounts only the newest of 1,000 segments at first', () => {
    mountParts(texts(1000))
    expect(segs(document.body)).toEqual(range(990, 1000))
    expect(blocks()).toHaveLength(1)
  })

  it('adds older segments to the front, in the blocks their numbers give', async () => {
    mountParts(texts(60))
    const last = blocks().at(-1)
    await allMounted(60)
    expect(blocks().at(-1)).toBe(last)
    expect(segs(document.body)).toEqual(range(0, 60))
  })

  it('only changes the last block when a segment is added', async () => {
    const props = mountParts(texts(50))
    await allMounted(50)
    const before = blocks()
    const children = before.map((b) => [...b.children])

    props.segments = texts(51)
    await nextTick()

    const after = blocks()
    expect(after).toHaveLength(3)
    expect(after.slice(0, 2)).toEqual(before)
    expect(after.slice(0, 2).map((b) => [...b.children])).toEqual(children)
    expect(segs(after[2])).toEqual([50])
  })

  it('draws nothing for a block of tool rounds in Quiet', async () => {
    mountParts([...range(0, 25).map(round), text(25)])
    await useSettingsStore().set('chat.verbosityMode', 'quiet')
    await allMounted(1)
    const [rounds, last] = blocks()
    expect(rounds.childElementCount).toBe(0)
    expect(rounds.textContent).toBe('')
    expect(segs(last)).toEqual([25])
  })

  it('keeps the space after a round when the text starts the next block', async () => {
    mountParts([...texts(24), round(24), text(25), text(26)])
    await allMounted(27)
    const spaced = w.findAll<HTMLElement>('.chat-after-round')
    expect(spaced.map((e) => e.element.dataset.chatSeg)).toEqual(['25'])
  })
})

async function allMounted(count: number): Promise<void> {
  await vi.waitFor(() => expect(segs(document.body)).toHaveLength(count))
}
