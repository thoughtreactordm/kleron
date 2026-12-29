import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { FamiliarLibraryItem } from '@shared/familiar/library'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const { mockAtHub, mockShownSpaceId, mockEnterSpace, mockOpenDoc, mockOpenArtifact, mockDeliver } =
  vi.hoisted(() => {
    const atHub = { value: false }
    const shownSpaceId = { value: 'space-a' as string | null }
    return {
      mockAtHub: atHub,
      mockShownSpaceId: shownSpaceId,
      mockEnterSpace: vi.fn(async (id: string) => {
        shownSpaceId.value = id
        atHub.value = false
        return true
      }),
      mockOpenDoc: vi.fn(),
      mockOpenArtifact: vi.fn(async () => {}),
      mockDeliver: vi.fn(async () => ({
        familiar: 'vivi',
        by: 'name' as const,
        threadId: 'thread-1',
        messageId: 'msg-1'
      }))
    }
  })

vi.mock('@renderer/composables/hubState', async () => {
  const { ref: vueRef } = await import('vue')
  const r = vueRef(mockAtHub.value)
  Object.defineProperty(mockAtHub, 'value', {
    get: () => r.value,
    set: (v: boolean) => {
      r.value = v
    }
  })
  return { atHub: r }
})

vi.mock('@renderer/composables/spaceScope', async () => {
  const { ref: vueRef } = await import('vue')
  const r = vueRef<string | null>(mockShownSpaceId.value)
  Object.defineProperty(mockShownSpaceId, 'value', {
    get: () => r.value,
    set: (v: string | null) => {
      r.value = v
    }
  })
  return { shownSpaceId: r }
})

vi.mock('@renderer/composables/useSpacesStrip', async () => {
  const { computed: vueComputed } = await import('vue')
  return {
    useSpacesStrip: () => ({
      spaces: vueComputed(() => [
        { id: 'space-a', name: 'Kleron' },
        { id: 'space-b', name: 'DocsRepo' }
      ]),
      enterSpace: mockEnterSpace
    })
  }
})

vi.mock('@renderer/composables/useWikiPanel', () => ({
  useWikiPanel: () => ({
    openDoc: mockOpenDoc,
    openWiki: vi.fn(),
    ensureVisible: vi.fn()
  })
}))

vi.mock('@renderer/composables/useArtifactPanel', () => ({
  useArtifactPanel: () => ({
    openArtifact: mockOpenArtifact
  })
}))

vi.mock('@renderer/composables/useSquadThreads', () => ({
  useSquadThreads: () => ({
    deliver: mockDeliver
  })
}))

import FamiliarLibraryView from '../FamiliarLibraryView.vue'

const FAMILIAR: SquadRosterEntry = {
  id: 'vivi',
  name: 'Vivi',
  avatar: { species: 'cat', color: 'slate' },
  outcome: 'Ship clean fixes',
  on: true,
  agent: null
}

function makeItem(overrides: Partial<FamiliarLibraryItem>): FamiliarLibraryItem {
  return {
    id: 'item-1',
    familiarId: 'vivi',
    scope: 'personal',
    spaceId: null,
    kind: 'wiki',
    refKey: 'triage-checklist',
    title: 'Triage Checklist',
    summary: 'Weekly bug triage steps',
    tags: ['triage'],
    pinned: false,
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides
  }
}

describe('FamiliarLibraryView (WS60-6)', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    mockAtHub.value = false
    mockShownSpaceId.value = 'space-a'
    mockEnterSpace.mockClear()
    mockOpenDoc.mockClear()
    mockOpenArtifact.mockClear()
    mockDeliver.mockClear()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  it('filters by All, Wikis, Artifacts, This Space, Personal, and search query', async () => {
    const items: FamiliarLibraryItem[] = [
      makeItem({
        id: 'p-wiki',
        scope: 'personal',
        spaceId: null,
        kind: 'wiki',
        refKey: 'triage-guide',
        title: 'Triage Guide'
      }),
      makeItem({
        id: 's-wiki-a',
        scope: 'space',
        spaceId: 'space-a',
        kind: 'wiki',
        refKey: 'architecture',
        title: 'Architecture Spec',
        tags: ['design']
      }),
      makeItem({
        id: 's-art-b',
        scope: 'space',
        spaceId: 'space-b',
        kind: 'artifact',
        refKey: '01abc-diagram',
        title: 'System Diagram'
      })
    ]

    stubWindowApi({
      squadLibraryList: vi.fn(async () => items)
    })

    const mounted = mountInApp(FamiliarLibraryView, {
      props: { familiar: FAMILIAR },
      global: { stubs: { MarkdownViewer: true, ArtifactSvgView: true, ArtifactMermaidView: true } }
    })
    wrapper = mounted.wrapper
    await settle()

    const visibleIds = (): string[] =>
      wrapper!.findAll('[data-library-item]').map((el) => el.attributes('data-library-item')!)

    expect(visibleIds()).toEqual(['p-wiki', 's-wiki-a', 's-art-b'])

    await wrapper.find('[data-library-filter="wiki"]').trigger('click')
    expect(visibleIds()).toEqual(['p-wiki', 's-wiki-a'])

    await wrapper.find('[data-library-filter="artifact"]').trigger('click')
    expect(visibleIds()).toEqual(['s-art-b'])

    // This Space filter (active space is space-a)
    await wrapper.find('[data-library-filter="space"]').trigger('click')
    expect(visibleIds()).toEqual(['s-wiki-a'])

    await wrapper.find('[data-library-filter="personal"]').trigger('click')
    expect(visibleIds()).toEqual(['p-wiki'])

    await wrapper.find('[data-library-filter="all"]').trigger('click')
    const input = wrapper.find('input[aria-label="Search library"]')
    await input.setValue('design')
    expect(visibleIds()).toEqual(['s-wiki-a'])
  })

  it('opens space wikis and artifacts via enterSpace + panel openers and emits close-popover', async () => {
    mockAtHub.value = true
    const spaceWiki = makeItem({
      id: 'sw-1',
      scope: 'space',
      spaceId: 'space-b',
      kind: 'wiki',
      refKey: 'release-notes',
      title: 'Release Notes'
    })
    const spaceArt = makeItem({
      id: 'sa-1',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'artifact',
      refKey: '01xyz-chart',
      title: 'Latency Chart'
    })

    stubWindowApi({
      squadLibraryList: vi.fn(async () => [spaceWiki, spaceArt])
    })

    const mounted = mountInApp(FamiliarLibraryView, {
      props: { familiar: FAMILIAR },
      global: { stubs: { MarkdownViewer: true, ArtifactSvgView: true, ArtifactMermaidView: true } }
    })
    wrapper = mounted.wrapper
    await settle()

    await wrapper.find('[data-library-open="sw-1"]').trigger('click')
    await settle()
    expect(mockEnterSpace).toHaveBeenCalledWith('space-b')
    expect(mockOpenDoc).toHaveBeenCalledWith('release-notes')
    expect(wrapper.findComponent(FamiliarLibraryView).emitted('close-popover')).toHaveLength(1)

    await wrapper.find('[data-library-open="sa-1"]').trigger('click')
    await settle()
    expect(mockEnterSpace).toHaveBeenCalledWith('space-a')
    expect(mockOpenArtifact).toHaveBeenCalledWith({ id: '01xyz-chart', title: 'Latency Chart' })
    expect(wrapper.findComponent(FamiliarLibraryView).emitted('close-popover')).toHaveLength(2)
  })

  it('previews personal wikis inline and promotes/copies them to the active space', async () => {
    const personalWiki = makeItem({
      id: 'pw-1',
      scope: 'personal',
      spaceId: null,
      kind: 'wiki',
      refKey: 'runbook',
      title: 'Personal Runbook'
    })
    const promoteSpy = vi.fn(async () =>
      makeItem({
        id: 'sw-promoted',
        scope: 'space',
        spaceId: 'space-a',
        kind: 'wiki',
        refKey: 'runbook',
        title: 'Personal Runbook'
      })
    )
    const readSpy = vi.fn(async () => ({
      item: personalWiki,
      body: '# Runbook\nCheck metrics.'
    }))

    stubWindowApi({
      squadLibraryList: vi.fn(async () => [personalWiki]),
      squadLibraryRead: readSpy,
      squadLibraryPromote: promoteSpy
    })

    const mounted = mountInApp(FamiliarLibraryView, {
      props: { familiar: FAMILIAR },
      global: {
        stubs: {
          MarkdownViewer: {
            props: ['content'],
            template: '<div data-stub-markdown>{{ content }}</div>'
          },
          ArtifactSvgView: true,
          ArtifactMermaidView: true
        }
      }
    })
    wrapper = mounted.wrapper
    await settle()

    await wrapper.find('[data-library-open="pw-1"]').trigger('click')
    await settle()
    expect(readSpy).toHaveBeenCalledWith('pw-1')
    expect(wrapper.find('[data-stub-markdown]').text()).toContain('Check metrics.')

    // Promote to active space (space-a)
    await wrapper.find('[data-library-preview-promote]').trigger('click')
    await settle()
    expect(promoteSpy).toHaveBeenCalledWith({ id: 'pw-1', spaceId: 'space-a' })

    await wrapper.find('[data-library-preview-back]').trigger('click')
    await settle()
    expect(wrapper.find('[data-library-item="pw-1"]').exists()).toBe(true)
  })

  it('stays on the list when an item finishes loading after going back', async () => {
    const item = makeItem({ id: 'pw-1' })
    let finishRead = (): void => {}
    stubWindowApi({
      squadLibraryList: vi.fn(async () => [item]),
      squadLibraryRead: () =>
        new Promise((resolve) => (finishRead = () => resolve({ item, body: '# Late' })))
    })
    wrapper = mountInApp(FamiliarLibraryView, { props: { familiar: FAMILIAR } }).wrapper
    await settle()

    await wrapper.find('[data-library-open="pw-1"]').trigger('click')
    await wrapper.find('[data-library-preview-back]').trigger('click')
    finishRead()
    await settle()

    expect(wrapper.find('[data-library-preview-back]').exists()).toBe(false)
    expect(wrapper.find('[data-library-item="pw-1"]').exists()).toBe(true)
  })

  it('supports menu actions (Pin, Ask Familiar to update) and missing-item one-click cleanup', async () => {
    const liveItem = makeItem({
      id: 'item-live',
      scope: 'personal',
      kind: 'wiki',
      refKey: 'living-doc',
      title: 'Living Doc'
    })
    const missingItem = makeItem({
      id: 'item-missing',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'wiki',
      refKey: 'deleted-doc',
      title: 'Deleted Doc',
      missing: true
    })

    let currentList = [liveItem, missingItem]
    const pinSpy = vi.fn(async ({ id, pinned }: { id: string; pinned: boolean }) => {
      currentList = currentList.map((i) => (i.id === id ? { ...i, pinned } : i))
      return currentList.find((i) => i.id === id)
    })
    const removeSpy = vi.fn(async ({ id }: { id: string }) => {
      currentList = currentList.filter((i) => i.id !== id)
      return { removed: true, deletedFile: false }
    })

    stubWindowApi({
      squadLibraryList: vi.fn(async () => currentList),
      squadLibraryPin: pinSpy,
      squadLibraryRemove: removeSpy
    })

    const mounted = mountInApp(FamiliarLibraryView, {
      props: { familiar: FAMILIAR },
      global: { stubs: { MarkdownViewer: true, ArtifactSvgView: true, ArtifactMermaidView: true } }
    })
    wrapper = mounted.wrapper
    await settle()

    expect(wrapper.find('[data-library-missing-badge]').exists()).toBe(true)
    await wrapper.find('[data-library-cleanup="item-missing"]').trigger('click')
    await settle()
    expect(removeSpy).toHaveBeenCalledWith({ id: 'item-missing' })
    expect(wrapper.find('[data-library-item="item-missing"]').exists()).toBe(false)

    await wrapper.find('[data-library-menu="item-live"]').trigger('click')
    await settle()
    const menuEls = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    const labels = menuEls.map((el) => el.textContent?.trim() ?? '')
    expect(labels).toContain('Open')
    expect(labels).toContain('Pin')
    expect(labels).toContain('Ask Vivi to update')
    expect(labels).toContain('Copy to space')
    expect(labels).toContain('Remove from library')

    menuEls.find((el) => el.textContent?.trim() === 'Pin')!.click()
    await settle()
    expect(pinSpy).toHaveBeenCalledWith({ id: 'item-live', pinned: true })

    await wrapper.find('[data-library-menu="item-live"]').trigger('click')
    await settle()
    const menuEls2 = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    menuEls2.find((el) => el.textContent?.trim() === 'Ask Vivi to update')!.click()
    await settle()
    expect(mockDeliver).toHaveBeenCalledWith(expect.stringContaining('living-doc'), 'vivi')
    expect(wrapper.findComponent(FamiliarLibraryView).emitted('ask-update')).toHaveLength(1)
  })
})
