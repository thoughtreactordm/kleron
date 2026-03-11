import { useAppStore } from '../stores/app'
import { useSpecFiles } from './useSpecFiles'
import { useTerminalStore } from '../stores/terminal'
import type { AgentConfig, SpecDoc } from '@renderer/types'

type KickoffSource = 'spec' | 'chat'

function escapePathForShell(path: string, shell: 'powershell' | 'bash'): string {
  const normalized = path.replace(/\\/g, '/')
  if (shell === 'powershell') {
    return "'" + normalized.replace(/'/g, "''") + "'"
  }
  return "'" + normalized.replace(/'/g, "'\\''") + "'"
}

export function useKickoff() {
  const appStore = useAppStore()
  const terminalStore = useTerminalStore()
  const { saveDoc } = useSpecFiles()
  const toast = useToast()

  async function kickoff(
    agent: AgentConfig,
    specDoc: SpecDoc | null,
    source: KickoffSource = 'spec'
  ): Promise<string | null> {
    const project = appStore.currentProject
    if (!project) {
      toast.add({
        title: 'No project open',
        description: 'Open a project folder first to run agents.',
        color: 'warning',
        icon: 'i-lucide-folder-open'
      })
      return null
    }

    if (source === 'spec') {
      if (!specDoc) {
        toast.add({
          title: 'No spec open',
          description: 'Open or create a spec document first.',
          color: 'warning',
          icon: 'i-lucide-file-text'
        })
        return null
      }

      if (specDoc.isDirty) {
        try {
          await saveDoc()
          toast.add({ title: 'Saved', color: 'success', icon: 'i-lucide-check' })
        } catch (err) {
          toast.add({
            title: 'Save failed',
            description: err instanceof Error ? err.message : 'Unknown error',
            color: 'error',
            icon: 'i-lucide-alert-circle'
          })
          return null
        }
      }

      if (!specDoc.filepath) {
        toast.add({
          title: 'Spec has no file path',
          color: 'error',
          icon: 'i-lucide-alert-circle'
        })
        return null
      }
    }

    const cwd = project.path
    const tabId = terminalStore.openTab({
      cwd,
      shell: agent.shell,
      agentId: agent.label
    })
    appStore.isTerminalPanelOpen = true

    if (source === 'spec' && specDoc) {
      const escaped = escapePathForShell(specDoc.filepath, agent.shell)
      const args = agent.flagFormat.replace('{path}', escaped)
      const command = `${agent.cliCommand} ${args}\r`
      setTimeout(() => {
        window.api.terminalInput({ id: tabId, data: command })
      }, 400)
    }

    return tabId
  }

  return { kickoff }
}
