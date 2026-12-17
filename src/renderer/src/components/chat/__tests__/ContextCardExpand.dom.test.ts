// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import ContextCardPreview from '../ContextCardPreview.vue'
import ContextCardChip from '../ContextCardChip.vue'
import UserContextCardPart from '../UserContextCardPart.vue'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import type { ContextCard } from '@shared/contextCards'
import type { ChatMessagePart } from '../../../types'

// The expand modal must show raw text, never rendered markdown — a module mock
// with vi.fn() spies makes "renderMarkdown was never called" assertable.
vi.mock('@renderer/utils/markdown', () => ({
  renderMarkdown: vi.fn(),
  renderWikiMarkdown: vi.fn(),
  renderMarkdownPlain: vi.fn(),
  renderFamiliarMarkdown: vi.fn()
}))

import {
  renderMarkdown,
  renderWikiMarkdown,
  renderMarkdownPlain,
  renderFamiliarMarkdown
} from '@renderer/utils/markdown'

const FULL_CONTENT = 'Full paragraph one.\n\nFull paragraph two with **raw markdown** syntax.'

function makeCard(overrides: Partial<ContextCard> = {}): ContextCard {
  return {
    id: 'card-1',
    type: 'pasted-text',
    title: 'Pasted text',
    summary: 'A pasted paragraph',
    content: FULL_CONTENT,
    preview: 'Short preview...',
    source: { panelId: 'panel-1', metadata: {} },
    pinned: false,
    createdAt: 1_733_918_410_000,
    ...overrides
  }
}

describe('ContextCard expand flows', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-11T12:00:10.000Z'))
    stubWindowApi()
    vi.mocked(renderMarkdown).mockReset()
    vi.mocked(renderWikiMarkdown).mockReset()
    vi.mocked(renderMarkdownPlain).mockReset()
    vi.mocked(renderFamiliarMarkdown).mockReset()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  describe('ContextCardPreview', () => {
    it('renders the Expand button for a pasted-text card and emits expand when clicked', async () => {
      const card = makeCard({ type: 'pasted-text' })

      ;({ wrapper } = mountInApp(ContextCardPreview, { props: { card } }))
      await nextTick()

      const expandBtn = wrapper.find<HTMLButtonElement>('button[aria-label="Expand"]')
      expect(expandBtn.exists()).toBe(true)

      await expandBtn.trigger('click')
      // mountInApp wraps the target inside <UApp>/<TestHost>, so emitted events
      // live on the inner component, not on the outer wrapper.
      expect(wrapper.findComponent(ContextCardPreview).emitted('expand')).toHaveLength(1)
    })

    it('renders the Expand button for a text card too', async () => {
      const card = makeCard({ type: 'insight' })

      ;({ wrapper } = mountInApp(ContextCardPreview, { props: { card } }))
      await nextTick()

      expect(wrapper.find('button[aria-label="Expand"]').exists()).toBe(true)
    })

    it('does NOT render the Expand button for a file card', async () => {
      const card = makeCard({ type: 'file', title: 'notes.ts' })

      ;({ wrapper } = mountInApp(ContextCardPreview, { props: { card } }))
      await nextTick()

      expect(wrapper.find('button[aria-label="Expand"]').exists()).toBe(false)
    })

    it('does NOT render the Expand button for an image card', async () => {
      const card = makeCard({
        type: 'image',
        title: 'screenshot.png',
        content: 'data:image/png;base64,AAAA',
        source: { panelId: 'panel-1', metadata: { category: 'image' } }
      })

      ;({ wrapper } = mountInApp(ContextCardPreview, { props: { card } }))
      await nextTick()

      expect(wrapper.find('button[aria-label="Expand"]').exists()).toBe(false)
    })
  })

  describe('ContextCardChip -> PlainTextPreviewModal', () => {
    function openChipPreview(): VueWrapper {
      ;({ wrapper } = mountInApp(ContextCardChip, {
        props: { card: makeCard({ preview: 'Short preview...', content: FULL_CONTENT }) }
      }))
      return wrapper
    }

    // UPopover starts closed, so the preview (and its Expand button) isn't
    // rendered until the chip trigger button opens the popover.
    async function openPopover(): Promise<void> {
      const trigger = wrapper.find('button[aria-keyshortcuts="Delete Backspace"]')
      expect(trigger.exists()).toBe(true)
      await trigger.trigger('click')
      await vi.runAllTimersAsync()
      await nextTick()
    }

    it('opens the modal with the FULL card.content (not the truncated preview) when the preview emits expand', async () => {
      const chipWrapper = openChipPreview()
      await openPopover()

      // The chip renders the preview popover; its Expand button emits `expand`,
      // which the chip handles by opening the PlainTextPreviewModal.
      const expandBtn = document.body.querySelector<HTMLButtonElement>(
        'button[aria-label="Expand"]'
      )
      expect(expandBtn).not.toBeNull()
      expandBtn!.click()
      await nextTick()
      await nextTick()

      // UModal teleports to document.body in happy-dom.
      const pres = document.body.querySelectorAll('pre')
      expect(pres.length).toBeGreaterThan(0)
      const pre = pres[pres.length - 1]!
      expect(pre.classList.contains('whitespace-pre-wrap')).toBe(true)
      expect(pre.textContent).toContain(FULL_CONTENT)
      expect(pre.textContent).toContain('**raw markdown**')
      expect(pre.textContent).toContain('Full paragraph one.')
      expect(pre.textContent).toContain('Full paragraph two')
      expect(pre.textContent).not.toBe('Short preview...')
      expect(chipWrapper.exists()).toBe(true)
    })

    it('preserves literal raw markdown in the <pre> and NEVER calls the markdown renderers', async () => {
      openChipPreview()
      await openPopover()

      const expandBtn = document.body.querySelector<HTMLButtonElement>(
        'button[aria-label="Expand"]'
      )
      expect(expandBtn).not.toBeNull()
      expandBtn!.click()
      await nextTick()
      await nextTick()

      const pres = document.body.querySelectorAll('pre')
      expect(pres.length).toBeGreaterThan(0)
      const pre = pres[pres.length - 1]!
      expect(pre.textContent).toContain('**raw markdown**')
      expect(pre.querySelector('strong, em, code, pre')).toBeNull()

      expect(renderMarkdown).not.toHaveBeenCalled()
      expect(renderWikiMarkdown).not.toHaveBeenCalled()
      expect(renderMarkdownPlain).not.toHaveBeenCalled()
      expect(renderFamiliarMarkdown).not.toHaveBeenCalled()
    })
  })

  describe('UserContextCardPart', () => {
    function makePart(
      overrides: Partial<Extract<ChatMessagePart, { type: 'context-card' }>> = {}
    ): Extract<ChatMessagePart, { type: 'context-card' }> {
      return {
        type: 'context-card' as const,
        cardType: 'pasted-text' as const,
        title: 'Pasted excerpt',
        excerpt: 'Excerpt paragraph one.\n\nExcerpt paragraph two with **raw** syntax.',
        ...overrides
      }
    }

    it('renders the Expand button for a non-file part and opens the modal with part.excerpt', async () => {
      const part = makePart()

      ;({ wrapper } = mountInApp(UserContextCardPart, { props: { part } }))
      await nextTick()

      const expandBtn = wrapper.find<HTMLButtonElement>('button[aria-label="Expand"]')
      expect(expandBtn.exists()).toBe(true)

      await expandBtn.trigger('click')
      await nextTick()
      await nextTick()

      // UModal teleports to document.body in happy-dom.
      const pres = document.body.querySelectorAll('pre')
      expect(pres.length).toBeGreaterThan(0)
      const pre = pres[pres.length - 1]!
      expect(pre.textContent).toContain(part.excerpt!)
      expect(pre.textContent).toContain('**raw**')
      expect(pre.classList.contains('whitespace-pre-wrap')).toBe(true)
    })

    it('prefers part.fullText over truncated part.excerpt when opening the modal', async () => {
      const part = makePart({
        excerpt: 'Truncated preview…',
        fullText: FULL_CONTENT
      })

      ;({ wrapper } = mountInApp(UserContextCardPart, { props: { part } }))
      await nextTick()

      await wrapper.find<HTMLButtonElement>('button[aria-label="Expand"]').trigger('click')
      await nextTick()
      await nextTick()

      const pres = document.body.querySelectorAll('pre')
      const pre = pres[pres.length - 1]!
      expect(pre.textContent).toBe(FULL_CONTENT)
      expect(renderMarkdown).not.toHaveBeenCalled()
    })

    it('does NOT render the Expand button when filePath is set', async () => {
      const part = makePart({ filePath: '/repo/app/src/index.ts', line: 10 })

      ;({ wrapper } = mountInApp(UserContextCardPart, { props: { part } }))
      await nextTick()

      expect(wrapper.find('button[aria-label="Expand"]').exists()).toBe(false)
      expect(renderMarkdown).not.toHaveBeenCalled()
    })
  })
})
