import { computed, type Ref, type ComputedRef } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import type { SlashCommand } from '@renderer/stores/chat'
import { useTypeaheadMenu, type TypeaheadMenuReturn } from '@renderer/composables/useTypeaheadMenu'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'

/** A row of the mention menu: a Familiar to address (`!`, Hub chats, WS37-8), or a file (`@`). */
export type MentionItem =
  { kind: 'familiar'; familiar: SquadRosterEntry } | { kind: 'file'; path: string }

export interface UseChatTypeaheadsOptions {
  /** The chat prompt input model. */
  input: Ref<string>
  /** Project file paths used to populate the `@` file-mention menu. */
  projectFiles: Ref<string[]> | ComputedRef<string[]>
  /**
   * Familiars `!name` can address here, at the start of a message: switched-on
   * ones in a Hub chat, none elsewhere (spec-familiar-squad R12).
   */
  familiars?: ComputedRef<SquadRosterEntry[]>
  /** Agent-advertised commands for the active conversation (agent:commands), as menu rows. */
  agentCommands?: ComputedRef<SlashCommand[]>
  /**
   * Commands Kleron runs itself instead of sending them to the agent
   * (`/clear`, `/compact`, `/model`, `/effort`, `/rename`). Listed first, so an
   * agent's command of the same name doesn't replace the row.
   */
  builtinCommands?: ComputedRef<SlashCommand[]>
  /**
   * Active conversation's agent brand (`'claude'`, `'cursor'`, `'openai'`, …).
   * File-scanned commands carrying a `brand` only appear when this matches.
   */
  brand?: ComputedRef<string | undefined>
}

export interface UseChatTypeaheadsReturn {
  /** `/` slash-command typeahead menu. */
  slashMenu: TypeaheadMenuReturn<SlashCommand>
  /** The mention menu: `@` lists files, `!` at the start of a message lists Familiars. */
  mentionMenu: TypeaheadMenuReturn<MentionItem>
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
 * Wires the chat prompt's two typeahead menus (`/` slash commands and `@`
 * mentions: Familiars in a Hub chat, then files) on top of the shared `useTypeaheadMenu` primitive, plus the small
 * display/icon helpers their rows need. Extracted from Chat.vue verbatim so
 * behavior — filtering, selection text rewrite, Escape handling — is identical.
 */
export function useChatTypeaheads(options: UseChatTypeaheadsOptions): UseChatTypeaheadsReturn {
  const { input, projectFiles, familiars, agentCommands, builtinCommands, brand } = options
  const chatStore = useChatStore()

  const brandFileCommands = computed(() => {
    const activeBrand = brand?.value
    return chatStore.slashCommands.filter(
      (cmd) => !cmd.brand || !activeBrand || cmd.brand === activeBrand
    )
  })

  function resolveDisplayContent(text: string): string | undefined {
    const match = text.match(/^\/(\S+)/)
    if (!match) return undefined
    const cmd = brandFileCommands.value.find((c: SlashCommand) => c.name === match[1])
    return cmd?.displayText
  }

  const slashMenu = useTypeaheadMenu<SlashCommand>({
    input,
    trigger: '/',
    items: computed(() => {
      const merged: SlashCommand[] = []
      const builtinNames = new Set<string>()
      const fileIndexByName = new Map<string, number>()

      // 1. Kleron built-ins always lead and never yield to file or agent entries.
      for (const cmd of builtinCommands?.value ?? []) {
        const key = cmd.name.toLowerCase()
        if (builtinNames.has(key)) continue
        builtinNames.add(key)
        merged.push(cmd)
      }

      // 2. Brand-matching file-scanned commands/skills keep their frontmatter
      //    descriptions, argument hints, displayText, and skill icons.
      for (const cmd of brandFileCommands.value) {
        const key = cmd.name.toLowerCase()
        if (builtinNames.has(key) || fileIndexByName.has(key)) continue
        fileIndexByName.set(key, merged.length)
        merged.push(cmd)
      }

      // 3. Per-conversation agent commands (Claude init/commands_changed, ACP,
      //    Codex native review). Builtins always win; when matching a file entry,
      //    enrich only missing description/argumentHint without overwriting it.
      const seenAgent = new Set<string>()
      for (const cmd of agentCommands?.value ?? []) {
        const key = cmd.name.toLowerCase()
        if (builtinNames.has(key) || seenAgent.has(key)) continue
        seenAgent.add(key)
        const existingIdx = fileIndexByName.get(key)
        if (existingIdx !== undefined) {
          const existing = merged[existingIdx]
          const nextDesc = existing.description || cmd.description
          const nextHint = existing.argumentHint || cmd.argumentHint
          if (nextDesc !== existing.description || nextHint !== existing.argumentHint) {
            merged[existingIdx] = {
              ...existing,
              description: nextDesc,
              ...(nextHint ? { argumentHint: nextHint } : {})
            }
          }
          continue
        }
        merged.push(cmd)
      }

      return merged
    }),
    filter: (cmd, q) => {
      const needle = q.toLowerCase()
      return (
        cmd.name.toLowerCase().includes(needle) || cmd.description.toLowerCase().includes(needle)
      )
    },
    extractQuery: (val) => {
      if (!val.startsWith('/')) return null
      const m = val.match(/^\/(\S*)$/)
      return m ? m[1].toLowerCase() : null
    }
  })

  slashMenu.onSelect((cmd) => {
    // Always insert just the command name followed by a space.
    input.value = `/${cmd.name} `
  })

  function commandIcon(cmd: SlashCommand): string {
    if (cmd.source.includes('skill')) return 'i-tabler-sparkles'
    if (cmd.name.includes(':')) return 'i-tabler-sitemap'
    return 'i-tabler-slash'
  }

  /** `!name` is only ever the first word, and only where there are Familiars to address. */
  const addressing = computed(() => !!familiars?.value.length && /^\s*!\S*$/.test(input.value))

  const mentionItems = computed((): MentionItem[] =>
    addressing.value
      ? (familiars?.value ?? []).map((familiar) => ({ kind: 'familiar' as const, familiar }))
      : projectFiles.value.map((path) => ({ kind: 'file' as const, path }))
  )

  const mentionMenu = useTypeaheadMenu<MentionItem>({
    input,
    trigger: '@',
    items: mentionItems,
    filter: (item, q) => {
      const lower = q.toLowerCase()
      if (item.kind === 'file') return item.path.toLowerCase().includes(lower)
      // A Familiar by the start of its id or name, so `!or` finds Orin.
      return (
        item.familiar.id.startsWith(lower) || item.familiar.name.toLowerCase().startsWith(lower)
      )
    },
    extractQuery: (val) => {
      if (addressing.value) return /^\s*!(\S*)$/.exec(val)?.[1] ?? null
      const m = val.match(/(?:^|\s)@(\S*)$/)
      return m ? m[1] : null
    }
  })

  mentionMenu.onSelect((item) => {
    input.value =
      item.kind === 'familiar'
        ? `!${item.familiar.id} `
        : input.value.replace(/@\S*$/, `@${item.path} `)
  })

  function fileDisplayName(filePath: string): string {
    const parts = filePath.split('/')
    return parts[parts.length - 1]
  }

  function fileDisplayDir(filePath: string): string {
    const idx = filePath.lastIndexOf('/')
    return idx >= 0 ? filePath.slice(0, idx) : ''
  }

  const isAnyMenuOpen = computed(() => slashMenu.isOpen.value || mentionMenu.isOpen.value)

  // A key a menu handles stops *immediately*: the composer's own UChatPrompt
  // keydown sits on the same textarea and would otherwise still run after this
  // one, submitting on Enter (the picked `/cmd ` went straight out) and blurring
  // on Escape (focus fell to <body>). Pinned in Chat.dom.test.ts.
  function onTypeaheadKeydown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && mentionMenu.isOpen.value) {
      e.preventDefault()
      e.stopImmediatePropagation()
      input.value = input.value.replace(/[@!]\S*$/, '')
      return true
    }

    if (slashMenu.onKeydown(e)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return true
    }
    if (mentionMenu.onKeydown(e)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return true
    }

    return false
  }

  return {
    slashMenu,
    mentionMenu,
    isAnyMenuOpen,
    resolveDisplayContent,
    commandIcon,
    fileDisplayName,
    fileDisplayDir,
    onTypeaheadKeydown
  }
}
