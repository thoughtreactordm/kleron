// A Familiar's status badge and its header actions, shared by the strip peek
// (WS37-9, spec-familiar-squad U1) and the thread popover (WS37-10, U13); the
// domain file opener is the squad list's too (U7).
import { computed, type ComputedRef } from 'vue'
import type { SquadFamiliarStatus, SquadRosterEntry } from '@shared/familiar/squadThread'
import { useEditorPanel } from './useEditorPanel'
import { useSpacesStrip } from './useSpacesStrip'
import { openSettingsAt } from './openSettingsAt'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

export interface FamiliarAction {
  label: string
  icon: string
  run: () => Promise<void>
}

export interface FamiliarBadge {
  label: string
  color: 'success' | 'warning' | 'neutral'
}

export interface FamiliarControls {
  badge: ComputedRef<FamiliarBadge>
  /** Pause or Resume; null while it's switched off. */
  pause: ComputedRef<FamiliarAction | null>
  domainFile: ComputedRef<FamiliarAction>
  switchOnOff: ComputedRef<FamiliarAction>
  /** Its page in Settings → Squad (spec-settings-squad SQ9). */
  settings: ComputedRef<FamiliarAction>
}

/**
 * Open one of the squad's files (outside every repo, R21) in Kleron's editor:
 * a domain file or a memory entry. The editor is a space's panel, so from the
 * Hub this enters the space behind it first. Throws with why.
 */
export function useOpenSquadFile(): (file: string) => Promise<void> {
  const editor = useEditorPanel()
  const strip = useSpacesStrip()
  return async (file) => {
    if (strip.atHub.value) {
      const space = strip.currentId.value
      if (!space) throw new Error('Open a space first: the editor lives in a space.')
      // enterSpace reports its own failures.
      if (!(await strip.enterSpace(space))) return
    }
    await editor.openFile(file, { pin: true })
  }
}

/** Open a Familiar's domain file (the peek, the thread popover and the squad list). Throws with why. */
export function useOpenDomainFile(): (id: string) => Promise<void> {
  const squad = useSquadStatusStore()
  const openSquadFile = useOpenSquadFile()
  return async (id) => openSquadFile(await squad.domainFile(id))
}

export function useFamiliarControls(
  familiar: () => SquadRosterEntry,
  status: () => SquadFamiliarStatus | undefined,
  /** Its latest job just finished (the tile's happy face). */
  done: () => boolean
): FamiliarControls {
  const squad = useSquadStatusStore()
  const openDomainFile = useOpenDomainFile()

  function action(
    what: string,
    label: string,
    icon: string,
    run: () => Promise<void>
  ): FamiliarAction {
    return {
      label,
      icon,
      run: async (): Promise<void> => {
        try {
          await run()
        } catch (error) {
          notifyError({ title: `Couldn't ${what} ${familiar().name}`, error })
        }
      }
    }
  }

  const badge = computed((): FamiliarBadge => {
    if (done()) return { label: 'Just finished', color: 'success' }
    switch (status()?.state) {
      case 'working':
        return { label: 'Working', color: 'success' }
      case 'needs-you':
        return { label: 'Needs you', color: 'warning' }
      case 'waiting':
        return { label: 'Waiting', color: 'neutral' }
      case 'paused':
        return { label: 'Paused', color: 'neutral' }
      case 'off':
        return { label: 'Switched off', color: 'neutral' }
      default:
        return { label: 'Idle', color: 'neutral' }
    }
  })

  const pause = computed(() => {
    const f = familiar()
    if (!f.on) return null
    const paused = !!status()?.paused
    return action(
      paused ? 'resume' : 'pause',
      paused ? 'Resume' : 'Pause',
      paused ? 'i-tabler-player-play' : 'i-tabler-player-pause',
      () => (paused ? squad.requestResume(f.id) : squad.setPaused(f.id, true))
    )
  })

  const domainFile = computed(() =>
    action('open the domain file of', 'Domain file', 'i-tabler-file-pencil', () =>
      openDomainFile(familiar().id)
    )
  )

  const switchOnOff = computed(() => {
    const f = familiar()
    return action(
      f.on ? 'switch off' : 'switch on',
      f.on ? 'Switch off' : 'Switch on',
      'i-tabler-power',
      () => squad.setOn(f.id, !f.on)
    )
  })

  const settings = computed(() =>
    action('open the settings of', 'Settings', 'i-tabler-settings', async () => {
      openSettingsAt({ section: 'squad', item: familiar().id })
    })
  )

  return { badge, pause, domainFile, switchOnOff, settings }
}
