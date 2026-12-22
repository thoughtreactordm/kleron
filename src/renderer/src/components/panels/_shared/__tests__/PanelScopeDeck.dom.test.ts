import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive, type Component } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import PanelScopeDeck from '@renderer/components/panels/_shared/PanelScopeDeck.vue'
import type { RecentEntry, RecentGroup } from '@renderer/composables/useRecentDiskFiles'
import { requestScopeDeck } from '@renderer/composables/useScopeDeck'
import { mountInApp, press, settle } from '@renderer/__tests__/mount'

function entryRow(key: string, label: string, detail?: string): RecentEntry<string> {
  return { key, icon: 'i-tabler-file', label, ...(detail ? { detail } : {}), value: key }
}

const RECENT: RecentGroup<string>[] = [
  {
    label: 'Recently opened',
    entries: [entryRow('/p/a.ts', 'a.ts', 'src'), entryRow('/p/b.ts', 'b.ts')]
  },
  { label: 'Recently modified', entries: [entryRow('/p/c.ts', 'c.ts')] }
]

const ALL = [...RECENT.flatMap((g) => g.entries), entryRow('/p/lib/zebra.ts', 'zebra.ts', 'lib')]

function input(): HTMLInputElement {
  const el = document.body.querySelector<HTMLInputElement>('input[placeholder="Search files…"]')
  expect(el).not.toBeNull()
  return el!
}

function optionTexts(): string[] {
  return [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].map(
    (el) => el.textContent ?? ''
  )
}

describe('PanelScopeDeck', () => {
  let wrapper: VueWrapper

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  function mount(extra: Record<string, unknown> = {}): VueWrapper {
    wrapper = mountInApp(PanelScopeDeck, {
      props: {
        deckId: 'editor-2',
        icon: 'i-tabler-compass',
        ariaLabel: 'Editor Scope Deck',
        placeholder: 'Search files…',
        searchLabel: 'Files',
        recentGroups: RECENT,
        items: ALL,
        ...extra
      }
    }).wrapper
    return wrapper
  }

  it('opens on its own request only, listing recent groups then actions', async () => {
    const onNew = vi.fn()
    mount({
      actions: [{ id: 'new', label: 'New file…', icon: 'i-tabler-plus', onSelect: onNew }]
    })
    await settle()

    requestScopeDeck('wiki')
    await settle()
    expect(document.body.querySelector('input[placeholder="Search files…"]')).toBeNull()

    requestScopeDeck('editor-2')
    await settle()
    const text = [...document.body.querySelectorAll<HTMLElement>('[role="group"]')]
      .map((g) => g.textContent ?? '')
      .join('\n')
    expect(text.indexOf('Recently opened')).toBeLessThan(text.indexOf('Recently modified'))
    expect(text.indexOf('Recently modified')).toBeLessThan(text.indexOf('New file…'))
    expect(optionTexts().some((t) => t.includes('zebra.ts'))).toBe(false)
  })

  it('quick-picks recents 1–9 across groups and emits their value', async () => {
    const onOpen = vi.fn()
    mount({ onOpen })
    await settle()
    requestScopeDeck('editor-2')
    await settle()

    input().dispatchEvent(
      new KeyboardEvent('keydown', { key: '3', bubbles: true, cancelable: true })
    )
    await settle()

    expect(onOpen).toHaveBeenCalledExactlyOnceWith('/p/c.ts')
  })

  it('searches every item by name and directory', async () => {
    mount()
    await settle()
    requestScopeDeck('editor-2')
    await settle()

    const el = input()
    el.value = 'lib/zeb'
    el.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    const options = optionTexts()
    expect(options).toHaveLength(1)
    expect(options[0]).toContain('zebra.ts')
  })

  it('holds its rows while recents change, and refreshes when items or loading do (WS69-4)', async () => {
    const live = reactive({ recentGroups: RECENT, items: ALL, loading: true })
    const Panel = defineComponent({
      setup: () => () =>
        h(PanelScopeDeck as Component, {
          deckId: 'editor-2',
          icon: 'i-tabler-compass',
          placeholder: 'Search files…',
          ...live
        })
    })
    wrapper = mountInApp(Panel).wrapper
    await settle()
    requestScopeDeck('editor-2')
    await settle(10)
    input().focus()
    press('ArrowDown', {}, input())
    press('ArrowDown', {}, input())
    await settle()
    const highlighted = (): string | null | undefined =>
      document.body.querySelector('[role="option"][data-highlighted]')?.textContent
    const row = highlighted()
    expect(row).toContain('c.ts')

    // An agent's write re-lists the recents.
    live.recentGroups = [{ label: 'Recently modified', entries: [entryRow('/p/new.ts', 'new.ts')] }]
    await new Promise((r) => setTimeout(r, 300))
    expect(highlighted()).toBe(row)
    expect(optionTexts()).toHaveLength(3)

    live.loading = false
    await new Promise((r) => setTimeout(r, 300))
    expect(optionTexts()).toHaveLength(1)
    expect(optionTexts()[0]).toContain('new.ts')

    live.recentGroups = RECENT
    live.items = [...ALL]
    await new Promise((r) => setTimeout(r, 300))
    expect(optionTexts()).toHaveLength(3)
  })
})
