<template>
  <UTooltip
    v-if="status"
    :text="status.detail"
  >
    <div
      class="flex items-center gap-1 rounded-full bg-elevated/80 px-2 py-0.5 text-xs text-muted backdrop-blur-sm"
    >
      <UIcon
        :name="status.icon"
        :class="['size-3 shrink-0', status.tone]"
      />
      <span class="truncate">{{ status.label }}</span>
    </div>
  </UTooltip>
</template>

<script setup lang="ts">
/**
 * Shown only when the server's state needs the user: not installed, crashed out of its restart
 * budget, or still starting on a cold repository. A running server stays silent, since a status on
 * every tab is chrome nobody reads.
 */

import { computed } from 'vue'
// Imported directly rather than through @renderer/codemirror, which re-exports only the two LSP
// seams a panel needs. Status sits outside those seams.
import { lspEnabledForLanguage, statusFor } from '@renderer/codemirror/lsp'

const props = defineProps<{ languageId: string }>()

/**
 * Display names for the three builtin server ids. Catalog and user servers carry their own
 * displayName in the status payload, since this file cannot know the id of a server declared in a
 * user's lsp.json.
 */
const SERVER_NAMES: Record<string, string> = {
  typescript: 'TypeScript',
  vue: 'Vue (Volar)',
  'rust-analyzer': 'rust-analyzer'
}

interface Presentation {
  label: string
  detail: string
  icon: string
  tone: string
}

const status = computed<Presentation | null>(() => {
  // A language the user switched off is not a problem to report — they know.
  if (!lspEnabledForLanguage(props.languageId)) return null

  const current = statusFor(props.languageId)
  if (!current) return null

  const name = current.displayName ?? SERVER_NAMES[current.serverId] ?? current.serverId

  switch (current.state) {
    case 'failed':
      return {
        label: `${name} unavailable`,
        detail: current.message ?? `${name} could not be started.`,
        icon: 'i-tabler-plug-connected',
        tone: 'text-warning'
      }
    case 'restarting':
      return {
        label: `${name} restarting`,
        detail: current.message ?? `${name} stopped unexpectedly and is being restarted.`,
        icon: 'i-tabler-refresh',
        tone: 'text-warning'
      }
    case 'starting':
      return {
        label: `${name} starting`,
        detail: `${name} is indexing ${current.root || 'this workspace'}. Results improve once it finishes.`,
        icon: 'i-tabler-loader-2',
        tone: 'text-muted animate-spin'
      }
    case 'waiting':
      // A server the editor connects to rather than spawns, whose port is not open yet. Neutral
      // rather than a warning: nothing is broken, the editor is only waiting.
      return {
        label: `${name} waiting`,
        detail: current.message
          ? `${current.message}. Intelligence resumes once it is reachable.`
          : `Waiting for ${name} to become reachable.`,
        icon: 'i-tabler-plug',
        tone: 'text-muted'
      }
    // `unavailable` (nothing serves this language), `stopped` (idle) and
    // `running` are all the editor working as intended.
    default:
      return null
  }
})
</script>
