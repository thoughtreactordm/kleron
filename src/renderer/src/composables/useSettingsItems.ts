import { nextTick, watch } from 'vue'
import { SETTINGS_METADATA, type SettingsSectionId } from '@shared/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'

/** Setting key → the collection row it lives in (`SettingMetadata.item`), per section. */
const ITEM_OF_KEY = new Map<string, { section: SettingsSectionId; item: string }>(
  SETTINGS_METADATA.filter((m) => m.item).map((m) => [
    m.key as string,
    { section: m.group, item: m.item as string }
  ])
)

/**
 * The search-entry id of a row discovered at run time (a widget, say), which has no
 * setting key. Search matches it by name like any entry; `itemsMatching` maps it back.
 */
export function itemEntryId(section: SettingsSectionId, item: string): string {
  return `item:${section}:${item}`
}

/** The element id a settings row carries, so a deep link can scroll it into view. */
export function settingRowId(key: string): string {
  return `setting-${key}`
}

/**
 * The rows of `section`'s collection that a search filter matched through one of their
 * keys or their run-time entry (`itemEntryId`), or null with no search (every row shows). Comes from metadata, because a closed
 * row's fields aren't rendered.
 */
export function itemsMatching(
  filter: Set<string> | null | undefined,
  section: SettingsSectionId
): Set<string> | null {
  if (!filter) return null
  const items = new Set<string>()
  const prefix = itemEntryId(section, '')
  for (const key of filter) {
    if (key.startsWith(prefix)) {
      items.add(key.slice(prefix.length))
      continue
    }
    const owner = ITEM_OF_KEY.get(key)
    if (owner?.section === section) items.add(owner.item)
  }
  return items
}

/**
 * Wires a settings tab's `InventoryList` to item navigation (WS45-3): an
 * `openSettingsAt({ section, item, key })` request opens that row and scrolls `key`
 * (or the row's panel) into view. Search mode renders every matching tab at once, so
 * requests wait for the normal, single-tab view.
 */
export function useSettingsItemTarget(
  section: SettingsSectionId,
  opts: {
    filter: () => Set<string> | null | undefined
    /** Opens the row; a drill page resolves once its detail view is in the DOM. */
    open: (item: string) => void | Promise<void>
  }
): void {
  const nav = useSettingsNavigationStore()
  watch(
    () => nav.requestedItem,
    async () => {
      if (opts.filter() || nav.requestedItem?.section !== section) return
      const target = nav.consumeItem(section)
      if (!target) return
      // The list mounts with the tab, and the panel renders a tick after it opens.
      await nextTick()
      await opts.open(target.item)
      await nextTick()
      const el =
        (target.key && document.getElementById(settingRowId(target.key))) ||
        document.querySelector(`[data-inventory-item="${CSS.escape(target.item)}"]`)
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    },
    { immediate: true }
  )
}
