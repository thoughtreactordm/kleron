// ---------------------------------------------------------------------------
// The board's Familiar controls for a workstream (spec-familiar-chains CH1,
// §4.8): whether Familiar owns it, and the Assign to Familiar… and Release
// items the Streams view's header menu and Manage Workstreams share. Hidden
// while `familiar.enabled` is off; Assign is disabled, with why, until the
// host is up and the board's project has an active mandate.
// ---------------------------------------------------------------------------

import { computed, type ComputedRef } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import type { WorkstreamOwnership } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useSettingsStore } from '@renderer/stores/settings'
import { useFamiliarActions } from './useFamiliarActions'
import { openFamiliarChains } from './useFamiliarCommands'

export function useWorkstreamFamiliar(): {
  visible: ComputedRef<boolean>
  ownership: (tag: string) => WorkstreamOwnership | undefined
  menuItems: (tag: string) => ContextMenuItem[]
} {
  const familiar = useFamiliarStore()
  const settings = useSettingsStore()
  const actions = useFamiliarActions()

  const visible = computed(() => settings.get('familiar.enabled') === true)
  const ownership = (tag: string): WorkstreamOwnership | undefined => familiar.ownershipFor(tag)

  function menuItems(tag: string): ContextMenuItem[] {
    if (!visible.value) return []
    const owned = ownership(tag)
    if (owned) {
      return [
        {
          label: 'Show chain',
          icon: 'i-lucide-link',
          onSelect: () => openFamiliarChains()
        },
        {
          label: `Release from ${familiar.name}`,
          icon: 'i-lucide-hand',
          onSelect: () => {
            void actions.releaseWorkstream(owned)
          }
        }
      ]
    }
    const reason = familiar.assignBlock
    return [
      {
        label: `Assign to ${familiar.name}…`,
        icon: 'i-lucide-cat',
        disabled: !!reason,
        ...(reason && { description: reason }),
        onSelect: () => {
          void actions.assignWorkstream(tag)
        }
      }
    ]
  }

  return { visible, ownership, menuItems }
}
