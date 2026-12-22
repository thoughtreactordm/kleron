import { defineStore } from 'pinia'
import { ref } from 'vue'

import {
  capabilityHint,
  type CapabilityId,
  type CapabilityMap,
  type CapabilityResult
} from '@shared/capabilities'
import { useSettingsStore } from './settings'
import { useKiroModels } from '@renderer/composables/useKiroModels'

/**
 * Runtime dependency availability (agent CLIs + bundled speech engines).
 *
 * Hydrated fire-and-forget at startup — detection spawns shells and can take
 * several seconds, so it must never block window paint. Consumers read
 * `isAvailable` reactively; pickers re-render once the map settles.
 *
 * APP-SCOPED — no project-close reset. This maps the ambient runtime (agent CLIs,
 * bundled speech engines) of the machine itself, which is identical whichever
 * project is open. Re-probing happens on explicit `refresh()`, not on switch.
 */
export const useCapabilitiesStore = defineStore('capabilities', () => {
  const _map = ref<Partial<CapabilityMap>>({})
  const isDetecting = ref(false)
  const hydrated = ref(false)

  async function load(refresh: boolean): Promise<void> {
    isDetecting.value = true
    try {
      // `?? {}` for the same reason as the catch below: over the remote gateway
      // a probe can answer null, and a null map throws in every `result()` read.
      _map.value =
        (refresh
          ? await window.api.capabilitiesRefresh()
          : await window.api.capabilitiesDetect()) ?? {}
    } catch {
      // Detection must never break startup — fail OPEN (empty map → all available).
      _map.value = {}
    } finally {
      isDetecting.value = false
      hydrated.value = true
    }
  }

  /** Initial probe (cached in main). */
  function hydrate(): Promise<void> {
    return load(false)
  }

  /**
   * Force a re-probe — e.g. after the user installs a CLI mid-session. Kiro's
   * catalog re-discovers with it, when Kiro was already in use (it has no
   * list command, so a capability refresh is its refresh point).
   */
  async function refresh(): Promise<void> {
    await load(true)
    useKiroModels().refreshIfLoaded()
  }

  /**
   * Reactive availability check. Fails OPEN: a not-yet-hydrated, unknown, or
   * detection-failed capability returns `true` so nothing is hidden on a
   * detection hiccup. Also short-circuits to `true` when the user has turned
   * off dependency gating (the escape hatch).
   */
  function isAvailable(id: CapabilityId): boolean {
    if (useSettingsStore().get('dependencies.gatingEnabled') === false) return true
    const result = _map.value[id]
    return result ? result.available : true
  }

  /** The raw probe result (version, outdated hint), or undefined before hydration. */
  function result(id: CapabilityId): CapabilityResult | undefined {
    return _map.value[id]
  }

  /** Remedy for an unavailable capability: the probe's own hint (e.g. "update") or the install hint. */
  function hintFor(id: CapabilityId): string {
    return capabilityHint(id, _map.value[id])
  }

  const codexModels = ref<import('@shared/streamEvents').StreamEvent['codexModels']>()
  return { codexModels, isDetecting, hydrated, hydrate, refresh, isAvailable, result, hintFor }
})
