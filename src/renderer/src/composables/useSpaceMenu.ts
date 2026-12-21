// A space's actions menu, shared by the Hub's Spaces column (its cards' `…`
// and right-click) and the folded Spaces strip (right-click on a tile), so
// every setting is reachable in either layout.
import type { ContextMenuItem } from '@nuxt/ui'
import { movePin, pinnedIds } from '@shared/spaces'
import { fileManagerName } from '@renderer/composables/useExplorerFileOps'
import { useSpacesStrip, type StripSpace } from '@renderer/composables/useSpacesStrip'

export interface SpaceMenuActions {
  /** Go to it, opening it first when it isn't live. */
  open: () => void
  /** Rename in place; the strip's tiles have nowhere to edit, so they leave it out. */
  rename?: () => void
}

export function useSpaceMenu(): {
  items: (space: StripSpace, actions: SpaceMenuActions) => ContextMenuItem[][]
} {
  const strip = useSpacesStrip()
  const registry = strip.registry

  function reorder(ids: string[]): void {
    void registry.reorderPins(ids)
  }

  /**
   * The switch for Familiars' automatic runs: schedule slots and Agent To Do
   * pickups. Sending one here yourself still works. No git greys it out; git
   * is checked for live spaces (and remembered), so a closed one may not know yet.
   */
  function familiarsItem(space: StripSpace, familiarsOff: boolean): ContextMenuItem {
    const noGit = space.familiarsSkip === 'no-git'
    return {
      type: 'checkbox',
      label: 'Familiars work here',
      icon: 'i-tabler-paw',
      description: noGit
        ? "Not a git repo: there's no worktree to work in."
        : 'Scheduled runs and Agent To Do cards.',
      disabled: noGit,
      checked: !noGit && !familiarsOff,
      onUpdateChecked: (on: boolean) => void registry.setFamiliarsOff(space.id, !on)
    }
  }

  function items(space: StripSpace, actions: SpaceMenuActions): ContextMenuItem[][] {
    const entry = registry.entries.value.find((e) => e.id === space.id)
    if (!entry) return []
    const live = space.live
    const order = pinnedIds(registry.entries.value)
    const slot = order.indexOf(entry.id)
    const pinItems: ContextMenuItem[] = entry.pinned
      ? [
          {
            label: 'Unpin',
            icon: 'i-tabler-pin-off',
            onSelect: () => void registry.setPinned(entry.id, false)
          },
          ...(slot > 0
            ? [
                {
                  label: 'Move up',
                  icon: 'i-tabler-arrow-up',
                  onSelect: () =>
                    reorder(movePin(registry.entries.value, entry.id, order[slot - 1]))
                }
              ]
            : []),
          ...(slot < order.length - 1
            ? [
                {
                  label: 'Move down',
                  icon: 'i-tabler-arrow-down',
                  onSelect: () =>
                    reorder(movePin(registry.entries.value, entry.id, order[slot + 2] ?? null))
                }
              ]
            : [])
        ]
      : [
          {
            label: 'Pin',
            icon: 'i-tabler-pin',
            onSelect: () => void registry.setPinned(entry.id, true)
          }
        ]
    const { rename } = actions
    return [
      [
        {
          label: live ? 'Go to space' : space.suspended ? 'Resume' : 'Open',
          icon: 'i-tabler-arrow-right',
          onSelect: actions.open
        }
      ],
      // H24: Suspend keeps the strip tile, Close drops it here. Each reports its own failures.
      ...(live
        ? [
            [
              {
                label: 'Suspend',
                description: 'Stops it and keeps its tile in the strip.',
                icon: 'i-tabler-player-pause',
                onSelect: () => void strip.suspend(entry.id)
              },
              {
                label: 'Close',
                description: 'Stops it.',
                icon: 'i-tabler-power',
                onSelect: () => void strip.close(entry.id)
              }
            ]
          ]
        : space.suspended
          ? [
              [
                {
                  label: 'Close',
                  description: 'Drops its tile from the strip.',
                  icon: 'i-tabler-power',
                  onSelect: () => void strip.close(entry.id)
                }
              ]
            ]
          : []),
      // On every space, so one can be switched off before it next opens.
      [familiarsItem(space, entry.familiarsOff === true)],
      [
        ...pinItems,
        ...(rename ? [{ label: 'Rename…', icon: 'i-tabler-pencil', onSelect: rename }] : [])
      ],
      [
        {
          label: `Reveal in ${fileManagerName()}`,
          icon: 'i-tabler-folder-search',
          onSelect: () => void registry.reveal(entry.id)
        }
      ],
      // The open space would come straight back on its next open, so it can't be removed.
      ...(live
        ? []
        : [
            [
              {
                label: 'Remove from Spaces',
                description: 'Its files are untouched.',
                icon: 'i-tabler-playlist-x',
                onSelect: () => void registry.remove(entry.id)
              }
            ]
          ])
    ]
  }

  return { items }
}
