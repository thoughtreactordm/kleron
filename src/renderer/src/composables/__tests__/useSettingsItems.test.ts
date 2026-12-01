import { effectScope, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SETTINGS_METADATA } from '@shared/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { PROVIDER_BRANDS } from '@renderer/utils/providerBrands'
import {
  itemEntryId,
  itemsMatching,
  settingRowId,
  useSettingsItemTarget
} from '../useSettingsItems'
import { useSettingsSearch, type SearchableEntry } from '../useSettingsSearch'

const h = vi.hoisted(() => ({ ensurePanel: vi.fn() }))
vi.mock('@renderer/stores/onboarding', () => ({
  useOnboardingStore: () => ({ requireMode: () => true })
}))
vi.mock('@renderer/stores/app', () => ({ useAppStore: () => ({ currentProject: null }) }))
vi.mock('@renderer/stores/layout', () => ({
  useLayoutStore: () => ({ ensurePanel: h.ensurePanel })
}))
vi.mock('@renderer/composables/hubState', () => ({ atHub: { value: true } }))

const { openSettingsAt } = await import('../openSettingsAt')

/** Flush the watcher, its nextTick and the panel's nextTick. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await nextTick()
}

describe('settings item targets (WS45-3)', () => {
  const scrolled: string[] = []
  const el = (id: string): { scrollIntoView: () => void } => ({
    scrollIntoView: () => scrolled.push(id)
  })
  let present: Set<string>

  beforeEach(() => {
    setActivePinia(createPinia())
    scrolled.length = 0
    present = new Set()
    vi.stubGlobal('CSS', { escape: (s: string) => s })
    vi.stubGlobal('document', {
      getElementById: (id: string) => (present.has(id) ? el(id) : null),
      querySelector: (sel: string) => (present.has(sel) ? el(sel) : null)
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('every item-tagged key sits in a section that hosts the row', () => {
    const tagged = SETTINGS_METADATA.filter((m) => m.item)
    expect(tagged.map((m) => `${m.key}→${m.item}`)).toContain(
      'wellbeing.posture.intervalMinutes→posture'
    )
    // Providers' brand pages gather keys from several namespaces (chat.claude*,
    // usage.readLogin.*), so their rows are the brands themselves.
    const brands = new Set<string>(PROVIDER_BRANDS.filter((b) => !b.linksTo).map((b) => b.brand))
    for (const m of tagged) {
      if (m.group === 'providers') expect(brands.has(m.item as string)).toBe(true)
      // The Squad tab's Discord page holds the familiar.connector.* keys (SQ6).
      else if (m.group === 'squad') expect(m.item).toBe('discord')
      else expect(m.key.startsWith(`${m.group}.`)).toBe(true)
    }
  })

  it('searching "pair" or "token" lists the Discord row (WS45-25)', () => {
    for (const term of ['pair', 'token']) {
      const { matchedEntries } = useSettingsSearch(ref(term))
      expect(itemsMatching(matchedEntries.value, 'squad')).toEqual(new Set(['discord']))
    }
    const { matchedEntries } = useSettingsSearch(ref('pairing'))
    expect(matchedEntries.value?.has('squad.discord.pairing')).toBe(true)
  })

  it('openSettingsAt opens the Discord page (WS45-25)', async () => {
    present.add('[data-inventory-item="discord"]')
    const open = vi.fn()
    const scope = effectScope()
    scope.run(() => useSettingsItemTarget('squad', { filter: () => null, open }))
    openSettingsAt({ section: 'squad', item: 'discord' })
    await settle()

    expect(useSettingsNavigationStore().requestedSection).toBe('squad')
    expect(open).toHaveBeenCalledWith('discord')
    expect(scrolled).toEqual(['[data-inventory-item="discord"]'])
    scope.stop()
  })

  it('openSettingsAt with an item asks for the section and the row', () => {
    openSettingsAt({
      section: 'wellbeing',
      item: 'posture',
      key: 'wellbeing.posture.intervalMinutes'
    })
    const nav = useSettingsNavigationStore()
    expect(nav.requestedSection).toBe('wellbeing')
    expect(nav.requestedItem).toEqual({
      section: 'wellbeing',
      item: 'posture',
      key: 'wellbeing.posture.intervalMinutes'
    })
    expect(nav.isOpen).toBe(true)
  })

  it('keeps section, query and anchor requests working', () => {
    openSettingsAt({ section: 'preview', query: '@customized', anchor: 'familiar-avatar' })
    const nav = useSettingsNavigationStore()
    expect(nav.consumeSection()).toBe('preview')
    expect(nav.consumeQuery()).toBe('@customized')
    expect(nav.consumeAnchor()).toBe('familiar-avatar')
    expect(nav.requestedItem).toBeNull()
  })

  it('only the requested section consumes the item', () => {
    const nav = useSettingsNavigationStore()
    nav.requestItem({ section: 'wellbeing', item: 'posture' })
    expect(nav.consumeItem('preview')).toBeNull()
    expect(nav.consumeItem('wellbeing')).toEqual({ section: 'wellbeing', item: 'posture' })
    expect(nav.requestedItem).toBeNull()
  })

  it('the tab opens the row and scrolls the key into view', async () => {
    present.add(settingRowId('wellbeing.posture.intervalMinutes'))
    const open = vi.fn()
    const scope = effectScope()
    scope.run(() => useSettingsItemTarget('wellbeing', { filter: () => null, open }))

    openSettingsAt({
      section: 'wellbeing',
      item: 'posture',
      key: 'wellbeing.posture.intervalMinutes'
    })
    await settle()

    expect(open).toHaveBeenCalledWith('posture')
    expect(scrolled).toEqual([settingRowId('wellbeing.posture.intervalMinutes')])
    expect(useSettingsNavigationStore().requestedItem).toBeNull()
    scope.stop()
  })

  it('a request made before the tab mounts is picked up when it does', async () => {
    present.add('[data-inventory-item="getUp"]')
    openSettingsAt({ section: 'wellbeing', item: 'getUp' })
    const open = vi.fn()
    const scope = effectScope()
    scope.run(() => useSettingsItemTarget('wellbeing', { filter: () => null, open }))
    await settle()

    expect(open).toHaveBeenCalledWith('getUp')
    expect(scrolled).toEqual(['[data-inventory-item="getUp"]'])
    scope.stop()
  })

  it('a drill page is scrolled only once its detail view has slid in (WS45-11)', async () => {
    const key = 'wellbeing.posture.intervalMinutes'
    let slidIn!: () => void
    const open = vi.fn(() => new Promise<void>((r) => (slidIn = r)))
    const scope = effectScope()
    scope.run(() => useSettingsItemTarget('wellbeing', { filter: () => null, open }))

    openSettingsAt({ section: 'wellbeing', item: 'posture', key })
    await settle()
    expect(open).toHaveBeenCalledWith('posture')
    expect(scrolled).toEqual([])

    present.add(settingRowId(key))
    slidIn()
    await settle()
    expect(scrolled).toEqual([settingRowId(key)])
    scope.stop()
  })

  it('a tab rendered for search results leaves the request alone', async () => {
    const open = vi.fn()
    const scope = effectScope()
    scope.run(() => useSettingsItemTarget('wellbeing', { filter: () => new Set(), open }))
    openSettingsAt({ section: 'wellbeing', item: 'posture' })
    await settle()

    expect(open).not.toHaveBeenCalled()
    expect(useSettingsNavigationStore().requestedItem).not.toBeNull()
    scope.stop()
  })

  it('searching "posture interval" lists the Posture row', () => {
    const { matchedEntries } = useSettingsSearch(ref('posture interval'))
    expect(itemsMatching(matchedEntries.value, 'wellbeing')).toEqual(new Set(['posture']))
  })

  it('no search shows every row', () => {
    expect(itemsMatching(null, 'wellbeing')).toBeNull()
  })

  it('a run-time row is found by its name (WS45-6)', () => {
    const widgets = (): SearchableEntry[] => [
      {
        id: itemEntryId('widgets', 'clock'),
        section: 'widgets' as const,
        label: 'Clock',
        description: 'by Kleron'
      },
      {
        id: itemEntryId('widgets', 'skipped:weather'),
        section: 'widgets' as const,
        label: 'Weather',
        description: 'weather'
      }
    ]
    const { matchedEntries, matchedSections } = useSettingsSearch(ref('weather'), widgets)
    expect(matchedSections.value).toEqual(new Set(['widgets']))
    expect(itemsMatching(matchedEntries.value, 'widgets')).toEqual(new Set(['skipped:weather']))
    // Another section's run-time rows never leak in.
    expect(itemsMatching(matchedEntries.value, 'wellbeing')).toEqual(new Set())
  })
})
