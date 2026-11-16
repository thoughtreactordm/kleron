// ---------------------------------------------------------------------------
// Familiar palette commands (spec-familiar §5.10, WS31-13): open the inbox,
// focus Tell Familiar… (spec-familiar-summary S8), hand the selection to
// Familiar (spec-familiar-sidekick §4.2), write the brief now (WS31-19), pause or resume every project access, draft
// a new directive, assign a workstream, show the chains (spec-familiar-chains §4.8)
// and the schedules (spec-familiar-p3 §4.3).
// "Run now…" and "Assign card…" pick a board card, so they live with the
// board's commands (useKanbanCommands).
// ---------------------------------------------------------------------------

import { nextTick } from 'vue'
import { errorMessage } from '@shared/errorStrategy'
import { useAppStore } from '@renderer/stores/app'
import { atHub } from '@renderer/composables/hubState'
import { useFamiliarStore, type FamiliarTab } from '@renderer/stores/familiar'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { useCommandRegistry } from './useCommandRegistry'
import { useFamiliarActions } from './useFamiliarActions'
import {
  openChatAppSettings,
  pairChatApp,
  sendChatAppTest,
  unpairChatApp
} from './useFamiliarConnector'
import { useHandToFamiliar } from './useHandToFamiliar'
import { openSettingsAt } from './openSettingsAt'

/** Show the FamiliarPanel on `tab`. False (and says why) when it can't open. */
export function openFamiliar(tab: FamiliarTab): boolean {
  const familiar = useFamiliarStore()
  if (!useSettingsStore().get('familiar.enabled')) {
    notifyError({
      title: `${familiar.name} is off`,
      description: 'Turn Familiar on in Settings to see its inbox, runs and directives.',
      icon: 'i-lucide-cat',
      actions: [
        {
          label: 'Open Settings',
          icon: 'i-lucide-settings',
          onClick: () => openSettingsAt({ section: 'familiar' })
        }
      ]
    })
    return false
  }
  // In the Hub, the right column is Familiar: the inbox there, other tabs in its slideover.
  if (atHub.value) {
    familiar.tab = tab
    return true
  }
  if (!useAppStore().currentProject) {
    notifyError({
      title: `Can't show ${familiar.name}'s panel`,
      description: 'Panels need an open project. Open one, then try again.',
      icon: 'i-lucide-cat'
    })
    return false
  }
  familiar.tab = tab
  useLayoutStore().ensurePanel('familiar')
  return true
}

/** Show one feed card in the Inbox, scrolled into view once the panel has drawn it. */
export function openFamiliarCard(cardId: string): void {
  if (!openFamiliar('inbox')) return
  void nextTick(() =>
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-card-id="${CSS.escape(cardId)}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    )
  )
}

/** The "open the inbox" shortcut and palette entry. */
export function openFamiliarInbox(): void {
  openFamiliar('inbox')
}

/** The Tell Familiar… shortcut and palette entry: the Inbox with its prompt bar focused. */
export function openTellFamiliar(): void {
  if (openFamiliar('inbox')) useFamiliarStore().tellFamiliar()
}

/** The Brief tab on the newest brief ("brief ready" toasts). */
export function openFamiliarBrief(): void {
  if (openFamiliar('brief')) useFamiliarStore().showBrief()
}

/** The Runs tab's list, where the Chains section sits on top. */
export function openFamiliarChains(): void {
  if (openFamiliar('runs')) useFamiliarStore().selectedRunId = null
}

/** The Runs tab's list, scrolled to the Schedules section under Chains (spec-familiar-p3 §4.3). */
export function openFamiliarSchedules(): void {
  if (!openFamiliar('runs')) return
  useFamiliarStore().selectedRunId = null
  void nextTick(() =>
    requestAnimationFrame(() =>
      document
        .getElementById('familiar-schedules')
        ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    )
  )
}

export function useFamiliarCommands(): void {
  const { registerAction } = useCommandRegistry()
  const familiar = useFamiliarStore()
  const actions = useFamiliarActions()
  const hand = useHandToFamiliar()
  const toast = useToast()

  registerAction('familiar:open-inbox', openFamiliarInbox)
  registerAction('familiar:tell', openTellFamiliar)
  registerAction('familiar:hand-selection', () => void hand.handSelection())

  registerAction('familiar:generate-brief', async () => {
    if (!openFamiliar('brief')) return
    try {
      const brief = await familiar.generateBrief()
      familiar.showBrief(brief.day)
    } catch (error) {
      notifyError({
        title: `Couldn't write ${familiar.name}'s brief`,
        error,
        description: `${errorMessage(error)} Try again from the Brief tab.`
      })
    }
  })

  registerAction('familiar:refresh-catalog', async () => {
    try {
      const { changes, inUse, failed } = await familiar.refreshCatalog()
      toast.add({
        title: changes
          ? `Model catalog: ${changes} ${changes === 1 ? 'change' : 'changes'}`
          : 'Model catalog: no changes',
        description:
          [
            inUse ? `${inUse} affect models you use; see the notice.` : '',
            changes ? 'They are in the next brief.' : '',
            failed.length ? `Couldn't read ${failed.join(', ')}; kept their last list.` : ''
          ]
            .filter(Boolean)
            .join(' ') || undefined,
        color: failed.length ? 'warning' : 'neutral',
        icon: 'i-lucide-refresh-cw'
      })
    } catch (error) {
      notifyError({
        title: "Couldn't refresh the model catalog",
        error,
        description: `${errorMessage(error)} It runs again on Monday morning, or try again from the palette.`
      })
    }
  })

  // A new directive goes under the open project's access, else the personal one.
  registerAction('familiar:new-directive', () => {
    if (!openFamiliar('directives')) return
    const access =
      familiar.activeAccessFor(familiar.pmRoot) ??
      familiar.accesses.find((a) => a.kind === 'personal')
    if (access) familiar.editDirective(access.id)
    else familiar.editAccess('new')
  })

  registerAction('familiar:edit-project-access', () => {
    if (!openFamiliar('directives')) return
    const root = familiar.pmRoot?.replace(/[\\/]+$/, '')
    const access = familiar.accesses.find(
      (a) => a.kind === 'project' && a.projectRoot?.replace(/[\\/]+$/, '') === root
    )
    familiar.editAccess(access ?? 'new')
  })

  // The form's first field picks the workstream; the board's menus preselect it.
  registerAction('familiar:assign-workstream', () => {
    if (!useAppStore().currentProject) {
      notifyError({
        title: `Can't assign a workstream to ${familiar.name}`,
        description: 'Workstreams live on a project board. Open a project, then try again.'
      })
      return
    }
    void actions.assignWorkstream()
  })

  registerAction('familiar:show-chains', openFamiliarChains)
  registerAction('familiar:show-schedules', openFamiliarSchedules)

  registerAction('familiar:change-avatar', () =>
    openSettingsAt({ section: 'familiar', anchor: 'familiar-avatar' })
  )

  // spec-familiar-connectors §5: Pair shows its code in Settings → Familiar → Chat app.
  registerAction('familiar:connector-pair', async () => {
    if (await pairChatApp()) openChatAppSettings()
  })
  registerAction('familiar:connector-test', () => void sendChatAppTest())
  registerAction('familiar:connector-unpair', () => void unpairChatApp())

  // §7: pausing stops new runs; a run already going finishes or parks.
  registerAction('familiar:pause-all', async () => {
    try {
      const paused = await familiar.pauseAccesses()
      toast.add({
        title: paused.length
          ? `Paused ${paused.length} ${paused.length === 1 ? 'project' : 'projects'}`
          : 'Nothing active to pause',
        description: paused.length
          ? 'Nothing new starts. A run already going finishes or parks.'
          : undefined,
        color: 'neutral',
        icon: 'i-lucide-pause'
      })
    } catch (error) {
      notifyError({
        title: `Couldn't pause ${familiar.name}`,
        error,
        description: `${errorMessage(error)} Pause each project access on the Directives tab.`
      })
    }
  })

  registerAction('familiar:resume-all', async () => {
    const wasPaused = familiar.accesses.filter((a) => a.status === 'paused').length
    try {
      const resumed = await familiar.resumeAccesses()
      const skipped = wasPaused - resumed.length
      toast.add({
        title: resumed.length
          ? `Resumed ${resumed.length} ${resumed.length === 1 ? 'project' : 'projects'}`
          : 'Nothing resumed',
        description:
          skipped > 0
            ? `${skipped} stayed paused: another access is already active for that project.`
            : resumed.length
              ? undefined
              : 'No project access is paused.',
        color: resumed.length ? 'success' : 'neutral',
        icon: 'i-lucide-circle-play'
      })
    } catch (error) {
      notifyError({
        title: `Couldn't resume ${familiar.name}`,
        error,
        description: `${errorMessage(error)} Resume each project access on the Directives tab.`
      })
    }
  })
}
