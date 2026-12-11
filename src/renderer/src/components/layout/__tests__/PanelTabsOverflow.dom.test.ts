import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import PanelTabsOverflow, {
  type OverflowContainerApiLike,
  type OverflowGroupLike,
  type OverflowPanelLike
} from '@renderer/components/layout/PanelTabsOverflow.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

vi.mock('@renderer/composables/useLeaveChatGate', () => ({
  confirmLeaveChat: vi.fn(async () => true)
}))

function rect(left: number, right: number, top = 0, bottom = 36): DOMRect {
  return {
    left,
    right,
    top,
    bottom,
    width: right - left,
    height: bottom - top,
    x: left,
    y: top,
    toJSON: () => ({})
  }
}

function makePanel(id: string, title: string): OverflowPanelLike {
  return {
    id,
    api: {
      id,
      title,
      setActive: vi.fn(),
      close: vi.fn()
    }
  }
}

describe('PanelTabsOverflow', () => {
  let wrapper: VueWrapper
  let rafSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    stubWindowApi()
    rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0)
      return 1
    })
  })

  afterEach(() => {
    rafSpy?.mockRestore()
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountInHeader(
    panels: OverflowPanelLike[],
    tabRects: Array<[number, number]>,
    containerWidth = 200
  ): Promise<void> {
    const group: OverflowGroupLike = {
      id: 'g-1',
      panels,
      activePanel: panels[0]
    }
    const containerApi: OverflowContainerApiLike = {
      groups: [group]
    }

    const Harness = defineComponent({
      setup() {
        return () =>
          h('div', { class: 'dv-tabs-and-actions-container' }, [
            h(
              'div',
              { class: 'dv-tabs-container' },
              panels.map((p, idx) =>
                h('div', {
                  class: idx === 0 ? 'dv-tab dv-active-tab' : 'dv-tab dv-inactive-tab',
                  'data-panel-id': p.id
                })
              )
            ),
            h('div', { class: 'dv-right-actions-container' }, [
              h(PanelTabsOverflow, {
                containerApi,
                group,
                activePanel: panels[0]
              })
            ])
          ])
      }
    })

    // Stub bounding rects before mount triggers initial measurement via rAF.
    const origGetBoundingClientRect = Element.prototype.getBoundingClientRect
    const rectSpy = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        if (this.classList.contains('dv-tabs-container')) {
          return rect(0, containerWidth)
        }
        if (this.classList.contains('dv-tab')) {
          const id = this.getAttribute('data-panel-id')
          const idx = panels.findIndex((p) => p.id === id)
          if (idx >= 0 && tabRects[idx]) {
            return rect(tabRects[idx][0], tabRects[idx][1])
          }
        }
        return origGetBoundingClientRect.call(this)
      })

    try {
      ;({ wrapper } = mountInApp(Harness))
      await settle()
    } finally {
      rectSpy.mockRestore()
    }
  }

  it('stays hidden when all tabs fit inside the strip', async () => {
    const panels = [makePanel('editor', 'Editor'), makePanel('terminal', 'Terminal')]
    await mountInHeader(panels, [
      [0, 90],
      [92, 180]
    ])

    expect(document.querySelector('button[aria-label^="Show all"]')).toBeNull()
  })

  it('renders trigger with hidden count and activates or closes panels from the menu', async () => {
    const editor = makePanel('editor', 'Editor')
    const terminal = makePanel('terminal', 'Terminal')
    const wiki = makePanel('wiki', 'Wiki')

    await mountInHeader(
      [editor, terminal, wiki],
      [
        [0, 110],
        [112, 220],
        [222, 320]
      ],
      200
    )

    const trigger = document.querySelector<HTMLButtonElement>('button[aria-label^="Show all"]')
    expect(trigger).not.toBeNull()
    expect(trigger?.textContent?.trim()).toBe('2')

    trigger!.click()
    await settle()

    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    expect(items).toHaveLength(3)
    expect(items.map((el) => el.textContent?.trim())).toEqual(['Editor', 'Terminal', 'Wiki'])

    // Click close glyph on Wiki: closes without activating.
    const wikiClose = items[2].querySelector<HTMLElement>('[title="Close tab"]')
    expect(wikiClose).not.toBeNull()
    wikiClose!.click()
    await settle()
    expect(wiki.api.close).toHaveBeenCalledTimes(1)
    expect(wiki.api.setActive).not.toHaveBeenCalled()

    // Click Terminal item: activates it.
    items[1].click()
    await settle()
    expect(terminal.api.setActive).toHaveBeenCalledTimes(1)
  })
})
