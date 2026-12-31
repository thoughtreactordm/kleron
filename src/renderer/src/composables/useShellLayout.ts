import { computed, watch, type ComputedRef, type CSSProperties } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { stripReserved, useSpacesStrip } from './useSpacesStrip'
import { recentlyShown, warmSpaceIds } from './spaceGrids'

// 4rem = the strip's w-16 (64px), which aligns under the header logo cell; 18.75rem = the Hub's
// Spaces column (w-75).
export const HUB_STRIP_PX = 64
export const HUB_COLUMN_PX = 300
const STRIP_W = '4rem'
const COLUMN_W = '18.75rem'

/**
 * Computes left/right stage insets for the full-viewport Hub so the reading column (including its
 * Chat Radar rail and scrollbar) stays locked to its own width at the viewport center — moving 0px
 * when the sidebar collapses or SideChat opens/resizes until an edge actually nears the column.
 */
export function computeHubStageInsets(
  viewportW: number,
  leftInset: number,
  rightInset: number,
  colMaxW = 1024
): { padLeft: number; padRight: number } {
  const safeViewport = Math.max(viewportW, 320)
  const availW = Math.max(320, safeViewport - leftInset - rightInset)
  const colW = Math.min(colMaxW, availW)
  const idealLeft = (safeViewport - colW) / 2
  const clampedLeft = Math.max(leftInset, Math.min(safeViewport - rightInset - colW, idealLeft))
  const clampedRight = Math.max(rightInset, safeViewport - clampedLeft - colW)
  return {
    padLeft: Math.round(clampedLeft),
    padRight: Math.round(clampedRight)
  }
}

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
 * The window shell's geometry around the Hub and the spaces: the Spaces column/strip on the left,
 * the Hub beside it, and the warm space grids. Also keeps the strip in step with the open project
 * and reports space status to main.
 */
export function useShellLayout(): ShellLayout {
  const store = useAppStore()
  const settingsStore = useSettingsStore()
  const spacesStrip = useSpacesStrip()

  // The Hub follows the real project: none means home, a newly opened or switched
  // project path (even when another space was already mounted behind the Hub) switches
  // into that space.
  watch(
    () => store.currentProject?.path ?? null,
    (projectPath, prevPath) => {
      if (!projectPath) {
        spacesStrip.syncToProject(false)
      } else if (prevPath === undefined || projectPath !== prevPath) {
        spacesStrip.syncToProject(true)
      }
    },
    { immediate: true }
  )

  // Hub chats' `kleron_spaces_list` reads each live space's status from main. Compared as JSON:
  // the strip rebuilds on changes the report doesn't carry.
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

  // The Hub spans full viewport width behind the fixed z-10 left column so collapsing the sidebar
  // or opening SideChat never forces the viewport-centered Hub reading column to jump horizontally.
  const hubStyle = computed(() => ({
    top: 'var(--ui-header-height)',
    left: '0px'
  }))

  return { columnContent, columnStyle, spaceStyle, hubStyle, warmGrids, onColumnLeft }
}
