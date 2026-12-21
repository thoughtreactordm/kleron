import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import AgentSelectorBar from '@renderer/components/chat/AgentSelectorBar.vue'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { MODEL_PICKER_SETTING_KEYS } from '@shared/models/pickerPrefs'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

function findOptionByLabel(text: string): HTMLElement | undefined {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find((el) =>
    el.textContent?.includes(text)
  )
}

function findStarButton(modelId: string): HTMLButtonElement | null {
  return document.body.querySelector<HTMLButtonElement>(`button[data-favorite-id="${modelId}"]`)
}

function findGroupHeadings(): string[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="group"]')).map((group) => {
    const labelId = group.getAttribute('aria-labelledby')
    const heading = labelId ? document.getElementById(labelId) : null
    return heading?.textContent?.trim() ?? ''
  })
}

describe('AgentSelector — Quick page, inline star, and recent recording (WS58-2)', () => {
  const activeWrappers: Array<{ unmount: () => void }> = []

  function mountSelector(
    pinia: ReturnType<typeof createPinia>,
    props: Record<string, unknown>
  ): ReturnType<typeof mountInApp>['wrapper'] {
    const { wrapper } = mountInApp(AgentSelector, { pinia, props })
    activeWrappers.push(wrapper)
    return wrapper
  }

  beforeEach(() => {
    stubWindowApi({
      settingsSet: vi.fn(async () => ({ ok: true }))
    })
  })

  afterEach(() => {
    while (activeWrappers.length > 0) {
      activeWrappers.pop()?.unmount()
    }
    document.body.innerHTML = ''
  })

  it('defaults to the selected model brand when Favorites and Recent are empty, with Quick pinned above divider', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)

    mountSelector(pinia, {
      selectedId: 'codex-gpt-6.3-astra',
      open: true
    })
    await settle()

    // Quick rail item is pinned in its own nav above the Providers nav
    const quickNav = document.body.querySelector('nav[aria-label="Quick access"]')
    const providersNav = document.body.querySelector('nav[aria-label="Providers"]')
    expect(quickNav).not.toBeNull()
    expect(providersNav).not.toBeNull()
    expect(quickNav?.textContent).toContain('Quick')

    // Lands on selected model's brand (OpenAI), not Quick
    expect(findOptionByLabel('GPT 6.3 Astra')).toBeDefined()
    expect(findGroupHeadings()).not.toContain('Favorites')
    expect(findGroupHeadings()).not.toContain('Recent')

    // Clicking Quick when empty shows the dedicated empty state
    const quickBtn = quickNav?.querySelector<HTMLButtonElement>('button')
    quickBtn?.click()
    await settle()
    expect(document.body.textContent).toContain('No favorites or recent models yet')
  })

  it('defaults to Quick page when quickCount > 0, renders Favorites and deduplicated Recent with brand suffix', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set(MODEL_PICKER_SETTING_KEYS.favorites, ['claude-opus-5.5'])
    // Overlap claude-opus-5.5 in recent as well — it must NOT duplicate under Recent
    await settings.set(MODEL_PICKER_SETTING_KEYS.recent, [
      'claude-opus-5.5',
      'codex-gpt-6.3-astra',
      'cursor-composer-2.5'
    ])

    mountSelector(pinia, {
      selectedId: 'codex-gpt-6.3-astra',
      open: true
    })
    await settle()

    const headings = findGroupHeadings()
    expect(headings).toEqual(['Favorites', 'Recent'])

    // Every item rendered once — claude-opus-5.5 appears ONLY in Favorites, not Recent
    const options = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
    const opusRows = options.filter((el) => el.textContent?.includes('Opus 5.5'))
    expect(opusRows).toHaveLength(1)

    // Cross-brand suffix labels appear on Quick page
    expect(opusRows[0]?.textContent).toContain('Claude')
    const astraRow = findOptionByLabel('GPT 6.3 Astra')
    expect(astraRow?.textContent).toContain('OpenAI')
    const composerRow = findOptionByLabel('Composer 2.5')
    expect(composerRow?.textContent).toContain('Cursor')
  })

  it('falls back to brand page when brands filter excludes all favorites and recents', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    // Favorite is OpenAI, but picker is restricted to Claude only
    await settings.set(MODEL_PICKER_SETTING_KEYS.favorites, ['codex-gpt-6.3-astra'])

    mountSelector(pinia, {
      brands: ['claude'],
      selectedId: 'claude-opus-5.5',
      open: true
    })
    await settle()

    expect(findGroupHeadings()).not.toContain('Favorites')
    expect(findOptionByLabel('Opus 5.5')).toBeDefined()
  })

  it('shows a hidden-brand cue when selected model brand is hidden and Quick is empty, and Show unhides it', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, ['openai'])

    mountSelector(pinia, {
      selectedId: 'codex-gpt-6.3-astra',
      open: true
    })
    await settle()

    // Falls back to first visible brand (Claude) with a status cue for hidden OpenAI
    expect(findOptionByLabel('Opus 5.5')).toBeDefined()
    const cue = document.body.querySelector<HTMLElement>('[role="status"]')
    expect(cue?.textContent).toContain('Current model is from hidden brand')
    expect(cue?.textContent).toContain('OpenAI')

    const showBtn = cue?.querySelector<HTMLButtonElement>('button')
    expect(showBtn?.textContent?.trim()).toBe('Show')
    showBtn?.click()
    await settle()

    expect(settings.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands)).toEqual([])
    expect(document.body.querySelector('[role="status"]')).toBeNull()
    expect(findOptionByLabel('GPT 6.3 Astra')).toBeDefined()
  })

  it('toggles inline star without closing or selecting, and updates aria-label / aria-pressed', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    const onSelect = vi.fn()
    const openState = ref(true)

    mountSelector(pinia, {
      selectedId: 'claude-opus-5.5',
      open: openState.value,
      'onUpdate:open': (v: boolean) => {
        openState.value = v
      },
      onSelect
    })
    await settle()

    const starBtn = findStarButton('claude-sonnet-5.5')
    expect(starBtn).not.toBeNull()
    expect(starBtn?.getAttribute('aria-label')).toBe('Favorite model')
    expect(starBtn?.getAttribute('aria-pressed')).toBe('false')
    expect(starBtn?.className).toContain('group-focus-within:opacity-100')
    expect(starBtn?.className).toContain('focus-visible:opacity-100')

    // Click star — must NOT select or close
    starBtn?.click()
    await settle()

    expect(onSelect).not.toHaveBeenCalled()
    expect(openState.value).toBe(true)
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.favorites)).toEqual(['claude-sonnet-5.5'])

    const updatedStarBtn = findStarButton('claude-sonnet-5.5')
    expect(updatedStarBtn?.getAttribute('aria-label')).toBe('Remove from favorites')
    expect(updatedStarBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(updatedStarBtn?.className).toContain('opacity-100')

    // Space keydown on the focused star button must not bubble up to select the row
    updatedStarBtn?.focus()
    press(' ', {}, updatedStarBtn)
    await settle()
    expect(onSelect).not.toHaveBeenCalled()

    // Click again to unstar
    updatedStarBtn?.click()
    await settle()

    expect(onSelect).not.toHaveBeenCalled()
    expect(openState.value).toBe(true)
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.favorites)).toEqual([])
    expect(findStarButton('claude-sonnet-5.5')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('toggles favorite on the highlighted row via Ctrl+D / Cmd+D without closing', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    const onSelect = vi.fn()
    const openState = ref(true)

    mountSelector(pinia, {
      selectedId: 'claude-opus-5.5',
      open: openState.value,
      'onUpdate:open': (v: boolean) => {
        openState.value = v
      },
      onSelect
    })
    await settle()

    const searchInput = document.body.querySelector<HTMLInputElement>('input')
    expect(searchInput).not.toBeNull()
    searchInput?.focus()
    // Move highlight to an item via ArrowDown
    press('ArrowDown', {}, searchInput)
    await settle()

    const highlightedOption = document.body.querySelector<HTMLElement>(
      '[role="option"][data-highlighted]'
    )
    const highlightedId = highlightedOption
      ?.querySelector<HTMLElement>('[data-favorite-id]')
      ?.getAttribute('data-favorite-id')
    expect(highlightedId).toBeTruthy()

    // Press Ctrl+D to star the highlighted row
    press('d', { ctrlKey: true }, searchInput)
    await settle()

    expect(onSelect).not.toHaveBeenCalled()
    expect(openState.value).toBe(true)
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.favorites)).toEqual([highlightedId])

    // Press Meta+D to unstar it
    press('d', { metaKey: true }, searchInput)
    await settle()

    expect(onSelect).not.toHaveBeenCalled()
    expect(openState.value).toBe(true)
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.favorites)).toEqual([])
  })

  it('records selected models into models.recent (MRU, capped at 5) and emits select', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set(MODEL_PICKER_SETTING_KEYS.recent, [
      'claude-opus-5',
      'claude-opus-4.8',
      'claude-opus-4.7',
      'claude-opus-4.6',
      'claude-haiku'
    ])

    const onSelect = vi.fn()
    const openState = ref(true)

    mountSelector(pinia, {
      selectedId: 'claude-opus-5.5',
      open: openState.value,
      'onUpdate:open': (v: boolean) => {
        openState.value = v
      },
      onSelect
    })
    await settle()

    // Switch to Anthropic rail tab so we can pick Sonnet 5.5
    const anthropicBtn = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('nav[aria-label="Providers"] button')
    ).find((b) => b.textContent?.includes('Anthropic'))
    expect(anthropicBtn).toBeDefined()
    anthropicBtn?.click()
    await settle()

    const sonnetRow = findOptionByLabel('Sonnet 5.5')
    expect(sonnetRow).toBeDefined()
    sonnetRow?.click()
    await settle()

    expect(onSelect).toHaveBeenCalledWith('claude-sonnet-5.5')
    expect(openState.value).toBe(false)
    // Prepended and capped at 5 (oldest `claude-haiku` dropped)
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.recent)).toEqual([
      'claude-sonnet-5.5',
      'claude-opus-5',
      'claude-opus-4.8',
      'claude-opus-4.7',
      'claude-opus-4.6'
    ])
  })

  it('keeps starred hidden-brand models in Favorites with hidden tag while excluding hidden-brand recents', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, ['openai'])
    await settings.set(MODEL_PICKER_SETTING_KEYS.favorites, ['codex-gpt-6.3-astra'])
    await settings.set(MODEL_PICKER_SETTING_KEYS.recent, ['codex-gpt-5.4', 'claude-haiku'])

    mountSelector(pinia, {
      selectedId: 'claude-opus-5.5',
      open: true
    })
    await settle()

    // Starred hidden-brand model stays visible in Favorites with hidden cue
    const astraRow = findOptionByLabel('GPT 6.3 Astra')
    expect(astraRow).toBeDefined()
    expect(astraRow?.textContent).toContain('OpenAI · hidden')

    // Non-starred hidden-brand recent is excluded, while visible-brand recent stays
    expect(findOptionByLabel('GPT 5.4')).toBeUndefined()
    expect(findOptionByLabel('Haiku')).toBeDefined()
  })

  it('keeps the highlighted row (and scroll) when an unrelated settings broadcast lands', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set(MODEL_PICKER_SETTING_KEYS.favorites, ['claude-opus-5.5'])
    await settings.set(MODEL_PICKER_SETTING_KEYS.recent, ['codex-gpt-6.3-astra', 'claude-haiku'])

    mountSelector(pinia, { selectedId: 'claude-opus-5.5', open: true })
    await settle()

    const searchInput = document.body.querySelector<HTMLInputElement>('input')
    searchInput?.focus()
    press('ArrowDown', {}, searchInput)
    press('ArrowDown', {}, searchInput)
    await settle()
    const highlightedBefore = document.body
      .querySelector<HTMLElement>('[role="option"][data-highlighted]')
      ?.querySelector('[data-favorite-id]')
      ?.getAttribute('data-favorite-id')
    expect(highlightedBefore).toBeTruthy()
    expect(highlightedBefore).not.toBe('claude-opus-5.5')

    // Any settings write makes main broadcast the whole snapshot back, so every
    // array-valued key arrives with a fresh identity but the same contents.
    // Re-highlighting the first row here is what yanked the list to the top.
    settings._applyChanged(JSON.parse(JSON.stringify(settings._data)))
    await settle()

    const highlightedAfter = document.body
      .querySelector<HTMLElement>('[role="option"][data-highlighted]')
      ?.querySelector('[data-favorite-id]')
      ?.getAttribute('data-favorite-id')
    expect(highlightedAfter).toBe(highlightedBefore)
  })
})

function findRailTiles(): HTMLElement[] {
  return Array.from(
    document.body.querySelectorAll<HTMLElement>('nav[aria-label="Providers"] [data-rail-brand]')
  )
}

function railBrandOrder(): string[] {
  return findRailTiles().map((el) => el.getAttribute('data-rail-brand') ?? '')
}

function findRailTile(brand: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(
    `nav[aria-label="Providers"] [data-rail-brand="${brand}"]`
  )
}

function createDragEvent(type: string, dataTransfer: Record<string, unknown>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  return event
}

function openBrandContextMenu(brand: string): void {
  const tile = findRailTile(brand)
  expect(tile).not.toBeNull()
  tile?.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 40,
      clientY: 40
    })
  )
}

function findMenuItem(label: string): HTMLElement | undefined {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (el) => el.textContent?.trim() === label
  )
}

function setSearchInput(value: string): HTMLInputElement {
  const input = document.body.querySelector<HTMLInputElement>('input')
  expect(input).not.toBeNull()
  input!.value = value
  input!.dispatchEvent(new Event('input', { bubbles: true }))
  return input!
}

/** UCommandPalette throttles Fuse results by 16ms via `refThrottled(..., 16, true)`. */
async function settleSearch(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
  await settle()
}

describe('AgentSelector — Rail drag-reorder, hide context menu & hidden-brand search cue (WS58-3)', () => {
  const activeWrappers: Array<{ unmount: () => void }> = []

  function mountSelector(
    pinia: ReturnType<typeof createPinia>,
    props: Record<string, unknown>
  ): ReturnType<typeof mountInApp>['wrapper'] {
    const { wrapper } = mountInApp(AgentSelector, { pinia, props })
    activeWrappers.push(wrapper)
    return wrapper
  }

  beforeEach(() => {
    stubWindowApi({
      settingsSet: vi.fn(async () => ({ ok: true }))
    })
  })

  afterEach(() => {
    while (activeWrappers.length > 0) {
      activeWrappers.pop()?.unmount()
    }
    document.body.innerHTML = ''
  })

  it('makes brand rail tiles draggable (never Quick), preserves search focus without blocking dragstart, and persists models.brandOrder on drop', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()

    mountSelector(pinia, {
      selectedId: 'claude-opus-5.5',
      open: true
    })
    await settle()

    // Quick rail item must never be draggable
    const quickNav = document.body.querySelector('nav[aria-label="Quick access"]')
    expect(quickNav?.querySelector('[draggable="true"]')).toBeNull()

    const initialOrder = railBrandOrder()
    expect(initialOrder.slice(0, 3)).toEqual(['claude', 'openai', 'cursor'])

    // Every provider tile is draggable and mousedown is NOT prevented (so HTML5 dragstart works)
    const cursorTile = findRailTile('cursor')!
    const claudeTile = findRailTile('claude')!
    expect(cursorTile.getAttribute('draggable')).toBe('true')

    const mousedownEvent = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    cursorTile.dispatchEvent(mousedownEvent)
    expect(mousedownEvent.defaultPrevented).toBe(false)

    // Clicking a brand tile switches brand and returns focus to the search input
    const searchInput = document.body.querySelector<HTMLInputElement>('input')!
    const cursorBtn = cursorTile.querySelector<HTMLButtonElement>('button')!
    cursorBtn.focus()
    cursorBtn.click()
    await settle()
    expect(document.activeElement).toBe(searchInput)

    // Drag cursor before claude via HTML5 DnD events
    const dataTransfer = {
      effectAllowed: 'none',
      dropEffect: 'none',
      setData: vi.fn(),
      getData: vi.fn()
    }
    cursorTile.dispatchEvent(createDragEvent('dragstart', dataTransfer))
    await settle()
    claudeTile.dispatchEvent(createDragEvent('dragover', dataTransfer))
    await settle()
    claudeTile.dispatchEvent(createDragEvent('drop', dataTransfer))
    cursorTile.dispatchEvent(createDragEvent('dragend', dataTransfer))
    await settle()

    const nextOrder = railBrandOrder()
    expect(nextOrder.slice(0, 3)).toEqual(['cursor', 'claude', 'openai'])
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.brandOrder)).toEqual(nextOrder)
    expect(document.activeElement).toBe(searchInput)
  })

  it('provides Move up, Move down, Hide <Brand>, and Manage brands… via UContextMenu and guards hiding the last visible brand', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set('experience.mode', 'advanced')
    const openState = ref(true)

    mountSelector(pinia, {
      brands: ['claude', 'openai'],
      selectedId: 'claude-opus-5.5',
      open: openState.value,
      'onUpdate:open': (v: boolean) => {
        openState.value = v
      }
    })
    await settle()

    expect(railBrandOrder()).toEqual(['claude', 'openai'])

    // Context menu on first brand: Move up disabled, Move down enabled, Hide Anthropic enabled
    openBrandContextMenu('claude')
    await settle()

    const moveUp = findMenuItem('Move up')
    const moveDown = findMenuItem('Move down')
    const hideAnthropic = findMenuItem('Hide Anthropic')
    const manageBrands = findMenuItem('Manage brands…')
    expect(moveUp).toBeDefined()
    expect(moveDown).toBeDefined()
    expect(hideAnthropic).toBeDefined()
    expect(manageBrands).toBeDefined()
    expect(moveUp?.getAttribute('aria-disabled')).toBe('true')
    expect(moveDown?.getAttribute('aria-disabled')).not.toBe('true')
    expect(hideAnthropic?.getAttribute('aria-disabled')).not.toBe('true')

    // Move down swaps claude below openai and persists models.brandOrder
    moveDown?.click()
    await settle()
    expect(railBrandOrder()).toEqual(['openai', 'claude'])
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.brandOrder)).toEqual(['openai', 'claude'])

    // Hide OpenAI via context menu
    openBrandContextMenu('openai')
    await settle()
    findMenuItem('Hide OpenAI')?.click()
    await settle()

    expect(settings.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands)).toEqual(['openai'])
    expect(railBrandOrder()).toEqual(['claude'])

    // Last visible brand guard: Hide Anthropic must be disabled and must not hide claude
    openBrandContextMenu('claude')
    await settle()
    const hideLast = findMenuItem('Hide Anthropic')
    expect(hideLast).toBeDefined()
    expect(hideLast?.getAttribute('aria-disabled')).toBe('true')
    hideLast?.click()
    await settle()

    expect(settings.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands)).toEqual(['openai'])
    expect(railBrandOrder()).toEqual(['claude'])

    // Manage brands… closes the picker and opens Settings -> Providers
    openBrandContextMenu('claude')
    await settle()
    findMenuItem('Manage brands…')?.click()
    await settle()

    const settingsNav = useSettingsNavigationStore()
    expect(openState.value).toBe(false)
    expect(settingsNav.requestedSection).toBe('providers')
    expect(settingsNav.isOpen).toBe(true)
  })

  it('shows a bottom +N hidden trigger on the rail that opens a quick unhide popover', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, ['openai', 'cursor'])
    const openState = ref(true)

    mountSelector(pinia, {
      brands: ['claude', 'openai', 'cursor'],
      selectedId: 'claude-opus-5.5',
      open: openState.value,
      'onUpdate:open': (v: boolean) => {
        openState.value = v
      }
    })
    await settle()

    const hiddenTrigger = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="rail-hidden-trigger"]'
    )
    expect(hiddenTrigger).not.toBeNull()
    expect(hiddenTrigger?.textContent?.trim()).toBe('+2 hidden')

    // Click to open quick unhide popover
    hiddenTrigger?.click()
    await settle()

    expect(document.body.textContent).toContain('Hidden brands')
    const showOpenAi = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Show OpenAI"]'
    )
    expect(showOpenAi).not.toBeNull()

    // Unhiding OpenAI removes it from hiddenBrands, updates badge to +1 hidden, and keeps picker open
    showOpenAi?.click()
    await settle()

    expect(openState.value).toBe(true)
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands)).toEqual(['cursor'])
    expect(railBrandOrder()).toEqual(['claude', 'openai'])
    expect(
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="rail-hidden-trigger"]')
        ?.textContent?.trim()
    ).toBe('+1 hidden')
  })

  it('shows hidden-brand search match count in #empty and supports ephemeral Show hidden for this search', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, ['openai'])

    const wrapper = mountSelector(pinia, {
      brands: ['claude', 'openai'],
      selectedId: 'claude-opus-5.5',
      open: true
    })
    await settle()

    // Search for a model family present only in hidden OpenAI
    setSearchInput('GPT')
    await settleSearch()

    expect(findOptionByLabel('GPT 6.3 Astra')).toBeUndefined()
    expect(document.body.textContent).toMatch(/No visible matches — \d+ matches in hidden brands/)

    const showHiddenBtn = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('button')
    ).find((b) => b.textContent?.trim() === 'Show hidden for this search')
    expect(showHiddenBtn).toBeDefined()

    // Clicking toggles hidden results into this search without modifying models.hiddenBrands
    showHiddenBtn?.click()
    await settleSearch()

    const astraRow = findOptionByLabel('GPT 6.3 Astra')
    expect(astraRow).toBeDefined()
    expect(astraRow?.textContent).toContain('OpenAI · hidden')
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands)).toEqual(['openai'])

    // Ephemeral: closing and reopening resets the toggle
    const triggerBtn = wrapper.find<HTMLButtonElement>('button')
    await triggerBtn.trigger('click')
    await settle()
    expect(document.body.querySelector('input')).toBeNull()

    await triggerBtn.trigger('click')
    await settle()

    setSearchInput('GPT')
    await settleSearch()

    expect(findOptionByLabel('GPT 6.3 Astra')).toBeUndefined()
    expect(document.body.textContent).toMatch(/No visible matches — \d+ matches in hidden brands/)
  })

  it('cycles effort options and permission modes in the tuning strip to match the active rail brand', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const chatStore = useChatStore()
    const settings = useSettingsStore()
    await settings.set('chat.showEffortPicker', true)

    // Start committed on Claude with Ultracode effort
    const { getAgentById } = useAgentConfig()
    chatStore.setComposerAgent(null, getAgentById('claude-opus-5.5') ?? null)
    chatStore.setComposerEffort(null, 'ultracode')

    const { wrapper } = mountInApp(AgentSelectorBar, { pinia })
    activeWrappers.push(wrapper)
    await settle()

    // Open the picker via trigger button
    const triggerBtn = wrapper.find<HTMLButtonElement>('button')
    await triggerBtn.trigger('click')
    await settle()

    const effortTabLabels = (): string[] =>
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="tab"]')).map(
        (el) => el.textContent?.trim() ?? ''
      )
    const defaultModeTab = (): HTMLButtonElement | undefined => {
      const tabs = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      return tabs.filter((el) => el.textContent?.trim() === 'Default').at(-1)
    }

    // On Claude: Ultracode & Max are offered, and Default permission mode is enabled
    expect(effortTabLabels()).toContain('Ultracode')
    expect(effortTabLabels()).toContain('Max')
    expect(defaultModeTab()?.disabled).toBe(false)

    // Switch rail to OpenAI: Ultracode disappears; Codex on App Server offers Default (sandboxed asks)
    const openAiBtn = findRailTile('openai')?.querySelector<HTMLButtonElement>('button')
    expect(openAiBtn).toBeDefined()
    openAiBtn?.click()
    await settle()

    expect(effortTabLabels()).not.toContain('Ultracode')
    expect(effortTabLabels()).toContain('XHigh')
    expect(defaultModeTab()?.disabled).toBe(false)
    // Committed Claude effort itself was not mutated while browsing
    expect(chatStore.effortFor(null)).toBe('ultracode')

    // Switch rail to Cursor (no effort support): Effort row disappears completely
    const cursorBtn = findRailTile('cursor')?.querySelector<HTMLButtonElement>('button')
    expect(cursorBtn).toBeDefined()
    cursorBtn?.click()
    await settle()

    expect(effortTabLabels()).not.toContain('Ultracode')
    expect(effortTabLabels()).not.toContain('XHigh')
    expect(effortTabLabels()).not.toContain('Low')

    // Switch rail back to Anthropic: Claude's Ultracode & Default permission mode return
    const claudeBtn = findRailTile('claude')?.querySelector<HTMLButtonElement>('button')
    expect(claudeBtn).toBeDefined()
    claudeBtn?.click()
    await settle()

    expect(effortTabLabels()).toContain('Ultracode')
    expect(effortTabLabels()).toContain('Max')
    expect(defaultModeTab()?.disabled).toBe(false)
  })

  // Q2 (spec-0-30-0-qol-and-fixes): picking a Favorite or Recent rebuilds the
  // Quick list (the active row moves, Recent reorders) and UCommandPalette
  // re-highlights row one. The strip followed that highlight, so the effort row
  // flashed to row one's provider and toggles landed on the wrong model.
  describe('tuning strip across Favorites and Recent picks', () => {
    const effortTabLabels = (): string[] =>
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="tab"]')).map(
        (el) => el.textContent?.trim() ?? ''
      )
    /** Reka tabs activate on a primary-button mousedown, not on click. */
    const pickTab = (label: string): void => {
      const tab = Array.from(
        document.body.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      ).find((el) => el.textContent?.trim() === label)
      expect(tab).toBeDefined()
      tab?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    }

    async function mountBar(
      favorites: string[],
      recent: string[],
      committed: string
    ): Promise<ReturnType<typeof useChatStore>> {
      const pinia = createPinia()
      setActivePinia(pinia)
      const chatStore = useChatStore()
      const settings = useSettingsStore()
      await settings.set('chat.showEffortPicker', true)
      await settings.set(MODEL_PICKER_SETTING_KEYS.favorites, favorites)
      await settings.set(MODEL_PICKER_SETTING_KEYS.recent, recent)
      const { getAgentById } = useAgentConfig()
      chatStore.setComposerAgent(null, getAgentById(committed) ?? null)

      const { wrapper } = mountInApp(AgentSelectorBar, {
        pinia,
        props: {
          // As Chat.vue does: the pick becomes the composer's agent.
          onAgentChange: (id: string) => chatStore.setComposerAgent(null, getAgentById(id) ?? null)
        }
      })
      activeWrappers.push(wrapper)
      await settle()
      await wrapper.find<HTMLButtonElement>('button').trigger('click')
      await settle()
      return chatStore
    }

    it('follows a cross-provider favorite pick (Codex → Claude) and keeps Claude-only efforts', async () => {
      const chatStore = await mountBar(
        ['codex-gpt-6.3-astra', 'claude-opus-5.5'],
        [],
        'codex-gpt-6.3-astra'
      )
      expect(findGroupHeadings()).toContain('Favorites')
      expect(effortTabLabels()).not.toContain('Ultracode')

      findOptionByLabel('Opus 5.5')?.click()
      await settle()

      expect(chatStore.agentConfigFor(null)?.id).toBe('claude-opus-5.5')
      expect(effortTabLabels()).toContain('Ultracode')
      expect(effortTabLabels()).toContain('Max')

      // The row stays toggleable and the pick lands on the committed model.
      pickTab('Ultracode')
      await settle()
      expect(chatStore.effortFor(null)).toBe('ultracode')
      expect(effortTabLabels()).toContain('Ultracode')
    })

    it('follows a recent pick back to another provider and drops Claude-only efforts', async () => {
      const chatStore = await mountBar(
        [],
        ['claude-opus-5.5', 'codex-gpt-6.3-astra'],
        'claude-opus-5.5'
      )
      expect(effortTabLabels()).toContain('Ultracode')

      findOptionByLabel('GPT 6.3 Astra')?.click()
      await settle()

      expect(chatStore.agentConfigFor(null)?.id).toBe('codex-gpt-6.3-astra')
      // Astra lists Max itself; Ultracode stays Claude-only.
      expect(effortTabLabels()).not.toContain('Ultracode')
      expect(effortTabLabels()).toContain('XHigh')
    })

    it('follows a same-provider favorite pick', async () => {
      const chatStore = await mountBar(
        ['claude-opus-5.5', 'claude-sonnet-5.5'],
        [],
        'claude-opus-5.5'
      )
      findOptionByLabel('Sonnet 5.5')?.click()
      await settle()
      expect(chatStore.agentConfigFor(null)?.id).toBe('claude-sonnet-5.5')
      pickTab('High')
      await settle()
      expect(chatStore.effortFor(null)).toBe('high')
    })
  })
})
