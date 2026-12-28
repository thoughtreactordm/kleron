import { ref, type Ref } from 'vue'
import type { ChecksSuggestion } from '@shared/checks'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useChecksStore } from '@renderer/stores/checks'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useChatSend } from '@renderer/composables/useChatSend'
import { notifyError } from '@renderer/utils/notifyError'

export const GENERATE_CHECKS_DISPLAY_PROMPT = 'Inspect this project and set up .kleron/checks.json.'

export function buildGenerateChecksPrompt(): string {
  return [
    'Set up `.kleron/checks.json` for this project so Kleron can run automated checks (from the Checks panel and when cards enter In Review).',
    '',
    '1. Call `kleron_help({ topic: "checks" })` first to get the exact `.kleron/checks.json` schema, parsers, stages, and examples.',
    '2. Inspect the project files and toolchain (e.g. build, typecheck, lint, test, or engine CLI commands such as Godot, .NET, C++, scripts, etc.) and verify that any command you configure actually runs in this environment.',
    '3. If the project has clear, runnable checks, write `.kleron/checks.json` and summarize what each check runs. If this is an open-ended folder or the right checks are ambiguous (for example, multiple runners or no obvious automated checks), ask me what I want checked before writing the file.'
  ].join('\n')
}

export function useChecksSetup(): {
  writing: Ref<boolean>
  generating: Ref<boolean>
  loadSuggestion: (opts?: { ignoreDismissed?: boolean }) => Promise<ChecksSuggestion | null>
  acceptSuggestion: () => Promise<boolean>
  generateChecksWithAgent: () => Promise<boolean>
} {
  const appStore = useAppStore()
  const chatStore = useChatStore()
  const checksStore = useChecksStore()
  const kanbanStore = useKanbanStore()
  const layoutStore = useLayoutStore()
  const { sendOrQueue } = useChatSend()
  const toast = useToast()

  const writing = ref(false)
  const generating = ref(false)

  async function loadSuggestion(opts?: {
    ignoreDismissed?: boolean
  }): Promise<ChecksSuggestion | null> {
    if (typeof window.api?.kanbanGetChecksSuggestion !== 'function') return null
    try {
      return await window.api.kanbanGetChecksSuggestion(opts)
    } catch {
      // Passive probe for auto-detected checks; main logs handler failures centrally.
      return null
    }
  }

  async function acceptSuggestion(): Promise<boolean> {
    writing.value = true
    try {
      await kanbanStore.setUpChecks()
      void checksStore.hydrate()
      return true
    } catch (error) {
      notifyError({
        title: "Couldn't write .kleron/checks.json",
        error,
        description: 'Check that the project folder is writable, then try again.'
      })
      return false
    } finally {
      writing.value = false
    }
  }

  async function generateChecksWithAgent(): Promise<boolean> {
    const root = appStore.currentProject?.path
    if (!root) {
      notifyError({
        title: 'No project open',
        description: 'Open a project first before generating checks.'
      })
      return false
    }

    generating.value = true
    try {
      const convId = await chatStore.createConversation('Set up checks', { cwd: root })
      await layoutStore.openConversationPanel(convId)

      const agentPrompt = buildGenerateChecksPrompt()
      const agent = chatStore.agentConfigFor(convId)
      if (!agent) {
        chatStore.setDraftFor(convId, agentPrompt)
        chatStore.requestComposerFocus(convId)
        toast.add({
          title: 'Choose an agent to continue',
          description: 'Select an agent in Chat and send the prepared checks setup prompt.',
          icon: 'i-tabler-sparkles',
          color: 'warning'
        })
        return true
      }

      await sendOrQueue(convId, {
        id: crypto.randomUUID(),
        agentPrompt,
        text: GENERATE_CHECKS_DISPLAY_PROMPT,
        displayContent: GENERATE_CHECKS_DISPLAY_PROMPT,
        queuedAt: new Date().toISOString()
      })
      return true
    } catch (error) {
      notifyError({
        title: "Couldn't start checks setup chat",
        error,
        description: 'Try opening Chat manually and asking an agent to create .kleron/checks.json.'
      })
      return false
    } finally {
      generating.value = false
    }
  }

  return {
    writing,
    generating,
    loadSuggestion,
    acceptSuggestion,
    generateChecksWithAgent
  }
}
