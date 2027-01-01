import { watch } from 'vue'
import { openSettingsAt } from '../openSettingsAt'
import { useCommandRegistry } from '../useCommandRegistry'
import { useHubNewProject } from '../useHubNewProject'
import { useHubSideChat } from '../useHubSideChat'
import { useSpacesStrip } from '../useSpacesStrip'
import { saveCurrentSpaceAsBlueprint } from '../useSaveSpaceAsBlueprint'
import { useMissionsStore } from '@renderer/stores/missions'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'
import {
  spacesPaletteCommands,
  type SpacesMenuItemKind,
  type SpacesPaletteCommand
} from '@shared/spacesMenu'

const ICONS: Partial<Record<SpacesMenuItemKind, string>> = {
  hub: 'i-tabler-hexagon',
  back: 'i-tabler-arrow-back-up',
  strip: 'i-tabler-layout-sidebar',
  'needs-you': 'i-tabler-alert-circle',
  pinned: 'i-tabler-pin',
  suspended: 'i-tabler-circle-pause',
  suspend: 'i-tabler-player-pause',
  close: 'i-tabler-power'
}

/**
 * The palette's Spaces commands: Go to Hub or Back to <space>, the strip toggle, and Switch to
 * Space: <name>. They follow the Spaces menu's model, so labels swap with Hub ↔ space and the list
 * follows the registry.
 */
export function useSpacesCommands(): void {
  const { registerAction, registerCommand, unregisterCommand } = useCommandRegistry()
  const strip = useSpacesStrip()
  const sideChat = useHubSideChat()

  registerAction('hub:open-needs-you-queue', () => sideChat.openQueue())
  registerCommand(
    {
      id: 'hub:open-vault',
      label: 'Hub: Open Hub Vault',
      category: 'Spaces',
      icon: 'i-tabler-archive'
    },
    () => {
      strip.goHub()
      sideChat.openVault()
    }
  )
  registerAction('space:save-as-blueprint', () => void saveCurrentSpaceAsBlueprint())
  registerAction('hub:new-project', () => {
    strip.goHub()
    useHubNewProject().open()
  })
  registerAction('hub:start-mission', () => {
    strip.goHub()
    useHubNewProject().close()
    useMissionsStore().enterMissionDraftMode()
  })

  registerAction('familiars:open-brief', () => {
    const settings = useSettingsStore()
    const squadStatus = useSquadStatusStore()
    strip.goHub()
    strip.hubColumnExpanded.value = true
    if (!settings.get('familiar.enabled')) {
      notifyError({
        title: 'Familiars are off',
        description: "Activate Familiars to view Today's Brief.",
        reportable: false,
        actions: [{ label: 'Open settings', onClick: () => openSettingsAt({ section: 'squad' }) }]
      })
      return
    }
    squadStatus.ensureLoaded()
    squadStatus.requestOpenBrief()
  })

  registerAction('familiars:pause-all', () => {
    const squadStatus = useSquadStatusStore()
    void squadStatus.setSquadPaused(true).catch((error) => {
      notifyError({ title: "Couldn't pause Familiars", error })
    })
  })

  registerAction('familiars:resume-all', () => {
    const squadStatus = useSquadStatusStore()
    void squadStatus.requestResume().catch((error) => {
      notifyError({ title: "Couldn't resume Familiars", error })
    })
  })

  let registered = new Set<string>()

  // Compared as JSON: the menu is rebuilt on any strip change (a branch, an
  // icon), most of which leave these commands as they were.
  watch(
    () => JSON.stringify(spacesPaletteCommands(strip.menu.value)),
    (json) => {
      const entries: SpacesPaletteCommand[] = JSON.parse(json)
      const next = new Set<string>()
      for (const { id, label, action, kind } of entries) {
        next.add(id)
        // Re-registered rather than updated: registerCommand keeps an existing label.
        if (registered.has(id)) unregisterCommand(id)
        registerCommand(
          { id, label, category: 'Spaces', icon: ICONS[kind] ?? 'i-tabler-box' },
          () => strip.runMenuAction(action)
        )
      }
      for (const id of registered) {
        if (!next.has(id)) unregisterCommand(id)
      }
      registered = next
    },
    { immediate: true }
  )
}
