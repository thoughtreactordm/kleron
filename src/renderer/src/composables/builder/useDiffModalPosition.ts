// Phase X — WS-D — Diff modal position persistence
// Debounced persistence of the single global diff modal position to settings.json.
// Reference: WS-D spec §Diff Modal UX, Charter §8b decision 5

import { type Ref, ref, onUnmounted } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'

const DEBOUNCE_MS = 300

interface DiffModalPositionReturn {
  position: Ref<{ x: number; y: number }>
  hasStoredPosition: () => boolean
  update: (x: number, y: number) => void
  flush: () => void
  reset: () => void
}

export function useDiffModalPosition(): DiffModalPositionReturn {
  const settingsStore = useSettingsStore()

  const position = ref(loadPosition())
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  function loadPosition(): { x: number; y: number } {
    const stored = settingsStore.get('builder.diffModal.position') as { x: number; y: number }
    // { x: -1, y: -1 } is the sentinel for "not yet set — center on next open"
    return stored
  }

  /** Whether position has been explicitly set (not the default sentinel). */
  function hasStoredPosition(): boolean {
    return position.value.x >= 0 && position.value.y >= 0
  }

  /** Update the position in memory and schedule a debounced persist. */
  function update(x: number, y: number): void {
    position.value = { x, y }
    schedulePersist()
  }

  function schedulePersist(): void {
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void settingsStore.set('builder.diffModal.position', { ...position.value })
    }, DEBOUNCE_MS)
  }

  /** Force an immediate persist (e.g. on modal close). */
  function flush(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
      void settingsStore.set('builder.diffModal.position', { ...position.value })
    }
  }

  /** Reset to the default sentinel (center on next open). */
  function reset(): void {
    position.value = { x: -1, y: -1 }
    void settingsStore.set('builder.diffModal.position', { x: -1, y: -1 })
  }

  onUnmounted(() => {
    flush()
  })

  return {
    position,
    hasStoredPosition,
    update,
    flush,
    reset
  }
}
