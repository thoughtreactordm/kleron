import { computed, type Ref, type ComputedRef } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import type { SlashCommand } from '@renderer/stores/chat'
import { useTypeaheadMenu, type TypeaheadMenuReturn } from '@renderer/composables/useTypeaheadMenu'

export interface UseChatTypeaheadsOptions {
  /** The chat prompt input model. */
  input: Ref<string>
  /** Project file paths used to populate the `@` file-mention menu. */
  projectFiles: Ref<string[]> | ComputedRef<string[]>
}

export interface UseChatTypeaheadsReturn {
  /** `/` slash-command typeahead menu. */
  slashMenu: TypeaheadMenuReturn<SlashCommand>
  /** `@` file-mention typeahead menu. */
  fileMenu: TypeaheadMenuReturn<string>
  /** True while either menu is open (used to gate prompt keydown handling). */
  isAnyMenuOpen: ComputedRef<boolean>
  /** Resolve the `displayText` override for a `/command` submission, if any. */
  resolveDisplayContent: (text: string) => string | undefined
  /** Icon for a slash command row. */
  commandIcon: (cmd: SlashCommand) => string
  /** File basename for a file-mention row. */
  fileDisplayName: (filePath: string) => string
  /** File directory (everything before the basename) for a file-mention row. */
  fileDisplayDir: (filePath: string) => string
  /**
   * Handle Escape/menu-navigation keydowns shared by both menus. Applies the
   * event side-effects (preventDefault / stopPropagation) exactly as the
   * original inline handler did and returns true when the event was consumed.
   */
  onTypeaheadKeydown: (e: KeyboardEvent) => boolean
}

/**
 * Wires the chat prompt's two typeahead menus (`/` slash commands and `@` file
 * mentions) on top of the shared `useTypeaheadMenu` primitive, plus the small
 * display/icon helpers their rows need. Extracted from Chat.vue verbatim so
 * behavior — filtering, selection text rewrite, Escape handling — is identical.
 */
export function useChatTypeaheads(options: UseChatTypeaheadsOptions): UseChatTypeaheadsReturn {
  const { input, projectFiles } = options
  const chatStore = useChatStore()

  function resolveDisplayContent(text: string): string | undefined {
    const match = text.match(/^\/(\S+)/)
    if (!match) return undefined
    const cmd = chatStore.slashCommands.find((c: SlashCommand) => c.name === match[1])
    return cmd?.displayText
  }

  const slashMenu = useTypeaheadMenu<SlashCommand>({
    input,
    trigger: '/',
    items: computed(() => chatStore.slashCommands),
    filter: (cmd, q) => cmd.name.includes(q) || cmd.description.toLowerCase().includes(q),
    extractQuery: (val) => {
      if (!val.startsWith('/')) return null
      const m = val.match(/^\/(\S*)$/)
      return m ? m[1].toLowerCase() : null
    }
  })

  slashMenu.onSelect((cmd) => {
    input.value = `/${cmd.name} `
  })

  function commandIcon(cmd: SlashCommand): string {
    if (cmd.source.includes('skill')) return 'i-lucide-sparkles'
    if (cmd.name.includes(':')) return 'i-lucide-workflow'
    return 'i-lucide-slash'
  }

  const fileMenu = useTypeaheadMenu<string>({
    input,
    trigger: '@',
    items: projectFiles,
    filter: (filePath, q) => filePath.toLowerCase().includes(q.toLowerCase()),
    extractQuery: (val) => {
      const m = val.match(/(?:^|\s)@(\S*)$/)
      return m ? m[1] : null
    }
  })

  fileMenu.onSelect((filePath) => {
    input.value = input.value.replace(/@\S*$/, `@${filePath} `)
  })

  function fileDisplayName(filePath: string): string {
    const parts = filePath.split('/')
    return parts[parts.length - 1]
  }

  function fileDisplayDir(filePath: string): string {
    const idx = filePath.lastIndexOf('/')
    return idx >= 0 ? filePath.slice(0, idx) : ''
  }

  const isAnyMenuOpen = computed(() => slashMenu.isOpen.value || fileMenu.isOpen.value)

  function onTypeaheadKeydown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && fileMenu.isOpen.value) {
      e.preventDefault()
      input.value = input.value.replace(/@\S*$/, '')
      return true
    }

    if (slashMenu.onKeydown(e)) {
      e.preventDefault()
      e.stopPropagation()
      return true
    }
    if (fileMenu.onKeydown(e)) {
      e.preventDefault()
      e.stopPropagation()
      return true
    }

    return false
  }

  return {
    slashMenu,
    fileMenu,
    isAnyMenuOpen,
    resolveDisplayContent,
    commandIcon,
    fileDisplayName,
    fileDisplayDir,
    onTypeaheadKeydown
  }
}
