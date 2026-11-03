// ---------------------------------------------------------------------------
// The board's Familiar controls for a workstream (spec-familiar-chains CH1,
// §4.8): whether Familiar owns it, and the Assign to Familiar… and Release
// items the Streams view's header menu, Manage Workstreams and a card's menu
// (for the card's own workstream) share. Hidden
// while `familiar.enabled` is off; Assign is disabled, with why, until the
// host is up and the board's project has an active project access.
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
  cardItem: (tag: string | undefined) => ContextMenuItem | null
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

  /**
   * A card's entry for its workstream: Assign <tag> to Familiar…, or once it's
   * owned, a <tag> chain submenu with Show chain and Release. Null for a card
   * with no workstream.
   */
  function cardItem(tag: string | undefined): ContextMenuItem | null {
    if (!tag) return null
    const items = menuItems(tag)
    if (!items.length) return null
    if (ownership(tag)) return { label: `${tag} chain`, icon: 'i-lucide-link', children: items }
    return { ...items[0], label: `Assign ${tag} to ${familiar.name}…`, icon: 'i-lucide-layers' }
  }

  return { visible, ownership, menuItems, cardItem }
}
