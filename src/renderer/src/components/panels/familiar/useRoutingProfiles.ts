import { computed } from 'vue'
import type { RoutingProfiles } from '@shared/delegate/route'
import { useSettingsStore } from '@renderer/stores/settings'

/** USelect stand-in for "no profile": Reka selects can't hold an empty value. */
export const DEFAULT_PROFILE = '__default__'

/** Routing profile names and select items for an access's or directive's `routingProfile`. */
export function useRoutingProfiles(): {
  profileName: (id: string | null) => string
  profileItems: (current: string | null) => { label: string; value: string }[]
} {
  const settings = useSettingsStore()
  const profiles = computed(
    () => settings.get('agents.delegator.router.profiles') as RoutingProfiles
  )
  const defaultLabel = computed(() => {
    const active = profiles.value[settings.get('agents.delegator.router.activeProfile') as string]
    return active ? `Default (${active.name})` : 'Default profile'
  })

  /** Null routes through the default profile. */
  function profileName(id: string | null): string {
    if (!id) return defaultLabel.value
    return profiles.value[id]?.name ?? `${id} (deleted)`
  }

  /** Every profile, keeping `current` listed even if it was deleted. */
  function profileItems(current: string | null): { label: string; value: string }[] {
    const ids = Object.keys(profiles.value)
    if (current && !ids.includes(current)) ids.push(current)
    return [
      { label: defaultLabel.value, value: DEFAULT_PROFILE },
      ...ids.map((value) => ({ label: profileName(value), value }))
    ]
  }

  return { profileName, profileItems }
}
