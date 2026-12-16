import { computed, watch, type ComputedRef, type CSSProperties } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { stripReserved, useSpacesStrip } from './useSpacesStrip'
import { recentlyShown, warmSpaceIds } from './spaceGrids'

// 4.5rem = the strip's w-18 (72px, WS60-4 Option 2), which aligns under the
// header logo cell; 18.75rem = the Hub's Spaces column (w-75).
const STRIP_W = '4.5rem'
const COLUMN_W = '18.75rem'

export interface ShellLayout {
  /** What the left column shows: the Hub's Spaces list, the strip, or nothing. */
  columnContent: ComputedRef<'list' | 'strip' | null>
  columnStyle: ComputedRef<CSSProperties>
  /** Where a space's grid sits (beside the strip when it's reserved). */
  spaceStyle: ComputedRef<CSSProperties>
  hubStyle: ComputedRef<CSSProperties>
  /** Space ids whose grids stay mounted. */
  warmGrids: ComputedRef<string[]>
  /** The column's leave transition ended: give the strip's room back. */
  onColumnLeft: () => void
}

/**
 * The window shell's geometry around the Hub and the spaces: the Spaces
 * column/strip on the left, the Hub beside it, and the warm space grids.
 * Also keeps the strip in step with the open project and reports space
 * status to main.
 */
export function useShellLayout(): ShellLayout {
  const store = useAppStore()
  const settingsStore = useSettingsStore()
  const spacesStrip = useSpacesStrip()

  // The Hub follows the real project: none means home, one opened from outside
  // the Hub (startup, File > Open) means its space.
  watch(
    () => !!store.currentProject,
    (hasProject) => spacesStrip.syncToProject(hasProject),
    { immediate: true }
  )

  // Hub chats' `kleron_spaces_list` reads each live space's status from main
  // (WS35-23). Compared as JSON: the strip rebuilds on changes the report doesn't carry.
  watch(
    () => JSON.stringify(spacesStrip.statusReports.value),
    (reports) => window.api.setSpacesStatus(JSON.parse(reports)),
    { immediate: true }
  )

  // Whether the grid leaves room for the strip: taken as the strip opens (both
  // animate together; at startup too, since `hub.stripOpen` is remembered),
  // given back only after the strip's fade-out ends.
  watch(
    () => spacesStrip.open.value,
    (open) => {
      if (open) stripReserved.value = true
    },
    { immediate: true }
  )
  function onColumnLeft(): void {
    if (!spacesStrip.open.value) stripReserved.value = false
  }

  const columnContent = computed<'list' | 'strip' | null>(() => {
    if (spacesStrip.atHub.value) return spacesStrip.hubColumnExpanded.value ? 'list' : 'strip'
    return spacesStrip.open.value ? 'strip' : null
  })

  const columnStyle = computed(() => ({
    top: 'var(--ui-header-height)',
    bottom: store.currentProject && !spacesStrip.atHub.value ? '1.5rem' : '0px',
    width: spacesStrip.atHub.value
      ? spacesStrip.hubColumnExpanded.value
        ? COLUMN_W
        : STRIP_W
      : stripReserved.value
        ? STRIP_W
        : '0px'
  }))

  // The grids kept mounted: the shown space's and the most recently shown live
  // ones (`hub.warmSpaces`). One dropping out of the set unmounts, and is
  // rebuilt from its stores when its space is shown again.
  const warmGrids = computed(() =>
    warmSpaceIds(recentlyShown.value, store.liveSpaceIds, settingsStore.get('hub.warmSpaces'))
  )

  const spaceStyle = computed(() => ({
    top: 'var(--ui-header-height)',
    bottom: '1.5rem',
    left: stripReserved.value ? STRIP_W : '0px',
    right: '0px'
  }))

  const hubStyle = computed(() => ({
    top: 'var(--ui-header-height)',
    left: spacesStrip.hubColumnExpanded.value ? COLUMN_W : STRIP_W
  }))

  return { columnContent, columnStyle, spaceStyle, hubStyle, warmGrids, onColumnLeft }
}
