import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import { useSettingsStore } from '@renderer/stores/settings'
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
})
