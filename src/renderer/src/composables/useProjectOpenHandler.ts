// ---------------------------------------------------------------------------
// kleron:open-project → app store openProject (WS4-3)
// ---------------------------------------------------------------------------
// Called once from App.vue setup. Bridges the main-process MCP broadcast
// (`kleron:open-project` { path, name }, fired by the kleron_open_project /
// kleron_create_project tools) into the renderer's canonical project-open flow
// so the agent-driven open behaves exactly like a user picking the folder:
// projectSetPath, recent-projects bookkeeping, and the project lifecycle hooks
// all run through useAppStore.openProject.
//
// The preload bridge method `onKleronOpenProject` mirrors the
// `onKleronOpenDoc` / `onKleronOpenCard` pattern. The listener lives for the
// app's lifetime (App.vue is the root), so no teardown is wired.
// ---------------------------------------------------------------------------

import { useAppStore } from '../stores/app'

export function useProjectOpenHandler(): void {
  const appStore = useAppStore()

  window.api.onKleronOpenProject(({ path, name }) => {
    if (!path) return
    void appStore.openProject({ path, name: name || path }).then((ok) => {
      if (!ok) {
        useToast().add({
          title: 'Already open',
          description: 'That project is open in another Kleron window.',
          color: 'warning',
          icon: 'i-lucide-lock'
        })
      }
    })
  })
}
