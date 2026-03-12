import { useAppStore } from '../stores/app'
import { useChatStore } from '../stores/chat'
import { useSpecFiles } from './useSpecFiles'
import { useTerminalStore } from '../stores/terminal'
import type { AgentConfig, SpecDoc } from '@renderer/types'

type KickoffSource = 'spec' | 'chat'

interface KickoffOptions {
  agent: AgentConfig
  source?: KickoffSource
  specDoc?: SpecDoc | null
  /** Free-form prompt forwarded to the CLI when source is 'chat'. */
  prompt?: string
}

function escapeForShell(text: string, shell: 'powershell' | 'bash'): string {
  if (shell === 'powershell') {
    return "'" + text.replace(/'/g, "''") + "'"
  }
  return "'" + text.replace(/'/g, "'\\''") + "'"
}

function escapePathForShell(path: string, shell: 'powershell' | 'bash'): string {
  return escapeForShell(path.replace(/\\/g, '/'), shell)
}

export function useKickoff() {
  const appStore = useAppStore()
  const chatStore = useChatStore()
  const terminalStore = useTerminalStore()
  const { saveDoc } = useSpecFiles()
  const toast = useToast()

  async function kickoff(opts: KickoffOptions): Promise<string | null>
  /** @deprecated Use the options-object overload. */
  async function kickoff(
    agent: AgentConfig,
    specDoc: SpecDoc | null,
    source?: KickoffSource
  ): Promise<string | null>
  async function kickoff(
    agentOrOpts: AgentConfig | KickoffOptions,
    specDocArg?: SpecDoc | null,
    sourceArg?: KickoffSource
  ): Promise<string | null> {
    const isLegacy = 'cliCommand' in agentOrOpts
    const opts: KickoffOptions = isLegacy
      ? { agent: agentOrOpts as unknown as AgentConfig, specDoc: specDocArg, source: sourceArg }
      : (agentOrOpts as KickoffOptions)

    const { agent, specDoc = null, source = 'spec', prompt } = opts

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

    let command: string | null = null

    if (source === 'spec' && specDoc?.filepath) {
      if (agent.promptMode === 'inline-prompt') {
        // Pass file content via shell substitution to avoid PTY newline-splitting issues.
        // PowerShell: agent (Get-Content 'path' -Raw)
        // Bash:       agent "$(cat 'path')"
        const escapedPath = escapePathForShell(specDoc.filepath, agent.shell)
        if (agent.shell === 'powershell') {
          command = `${agent.cliCommand} (Get-Content ${escapedPath} -Raw)\r`
        } else {
          command = `${agent.cliCommand} "$(cat ${escapedPath})"\r`
        }
      } else {
        const escaped = escapePathForShell(specDoc.filepath, agent.shell)
        const args = (agent.flagFormat ?? '').replace('{path}', escaped)
        command = `${agent.cliCommand} ${args}\r`
      }
    } else if (source === 'chat' && prompt) {
      const escaped = escapeForShell(prompt, agent.shell)
      command = `${agent.cliCommand} ${escaped}\r`
    }

    if (command) {
      setTimeout(() => {
        window.api.terminalInput({ id: tabId, data: command! })
      }, 400)
    }

    if (source === 'chat') {
      chatStore.addMessage({
        id: crypto.randomUUID(),
        role: 'agent',
        content: 'Agent running — check the terminal for output.',
        agentLabel: agent.label,
        terminalId: tabId,
        timestamp: new Date().toISOString()
      })
    }

    return tabId
  }

  return { kickoff }
}
