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
 * What the language servers are doing for this file — but only when that is
 * something the user would want to know.
 *
 * A running server says nothing: "TypeScript ✓" on every tab is chrome nobody
 * reads. The badge exists for the states where intelligence is missing and the
 * reason is actionable — rust-analyzer not installed, a server crashed out of
 * its restart budget, one still starting on a cold repository. That is the
 * "degrades cleanly" half of WS15-8: no errors, no silence either.
 */

import { computed } from 'vue'
// Reached directly rather than through `@renderer/codemirror`, which
// deliberately re-exports only the two LSP seams a panel needs — status is the
// rest of the surface, and this is the "whoever needs it next" it names.
import { lspEnabledForLanguage, statusFor } from '@renderer/codemirror/lsp'

const props = defineProps<{ languageId: string }>()

/**
 * Human names for the three builtin ids, which are spelled for machines.
 *
 * Only the builtins live here. Catalog and user servers carry their own
 * `displayName` in the status payload, because this file cannot know the id of
 * a server someone declared in their own `lsp.json`.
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
        icon: 'i-lucide-plug-zap',
        tone: 'text-warning'
      }
    case 'restarting':
      return {
        label: `${name} restarting`,
        detail: current.message ?? `${name} stopped unexpectedly and is being restarted.`,
        icon: 'i-lucide-refresh-cw',
        tone: 'text-warning'
      }
    case 'starting':
      return {
        label: `${name} starting`,
        detail: `${name} is indexing ${current.root || 'this workspace'}. Results improve once it finishes.`,
        icon: 'i-lucide-loader-circle',
        tone: 'text-muted animate-spin'
      }
    case 'waiting':
      // A server we connect to rather than spawn, whose port is not open yet.
      // Neutral, not a warning: nothing is broken, we are just waiting for it —
      // so a muted plug, not the amber of a crash.
      return {
        label: `${name} waiting`,
        detail: current.message
          ? `${current.message}. Intelligence resumes once it is reachable.`
          : `Waiting for ${name} to become reachable.`,
        icon: 'i-lucide-plug',
        tone: 'text-muted'
      }
    // `unavailable` (nothing serves this language), `stopped` (idle) and
    // `running` are all the editor working as intended.
    default:
      return null
  }
})
</script>
