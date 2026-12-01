<template>
  <div
    class="flex gap-1"
    :class="stacked ? 'flex-col items-stretch' : 'items-center flex-wrap'"
  >
    <UDropdownMenu
      v-if="!embedded && showCwdPicker"
      :items="cwdMenuItems"
      :modal="false"
      :content="{ align: 'start' }"
    >
      <UTooltip :text="cwdTooltip">
        <UButton
          icon="i-lucide-folder-git-2"
          :label="iconOnly ? undefined : cwdLabel"
          :aria-label="iconOnly ? 'Working directory' : undefined"
          :trailing-icon="iconOnly ? undefined : 'i-lucide-chevron-down'"
          variant="ghost"
          color="neutral"
          size="xs"
          :block="stacked"
          :ui="stacked ? { base: 'justify-start' } : undefined"
          :disabled="props.streaming"
        />
      </UTooltip>
    </UDropdownMenu>
    <UTooltip
      v-if="!embedded && chatStore.fafoAllowed"
      :text="fafoTooltip"
    >
      <div
        class="flex items-center gap-1.5 px-2 py-0.5 rounded-md ring-1 transition-all"
        :class="[
          composerFafo
            ? 'bg-error/15 ring-error/50 shadow-sm shadow-error/30 brightness-125'
            : 'ring-transparent',
          stacked ? 'justify-between' : ''
        ]"
      >
        <UIcon
          name="i-lucide-bomb"
          class="size-3.5 transition-colors"
          :class="composerFafo ? 'text-error' : 'text-muted'"
        />
        <span
          v-if="!iconOnly"
          class="text-xs leading-none select-none transition-colors"
          :class="composerFafo ? 'text-error font-semibold' : 'text-muted'"
          >FAFO</span
        >
        <USwitch
          v-model="composerFafo"
          color="error"
          size="xs"
          :disabled="props.streaming"
          aria-label="Toggle FAFO mode"
        />
      </div>
    </UTooltip>
    <UTooltip
      v-if="!embedded"
      :text="freshModeTooltip"
    >
      <div
        class="flex items-center gap-1.5 px-2 py-0.5 rounded-md ring-1 transition-all"
        :class="[
          composerFresh
            ? 'bg-primary/15 ring-primary/50 shadow-sm shadow-primary/30 brightness-125'
            : 'ring-transparent',
          stacked ? 'justify-between' : ''
        ]"
      >
        <UIcon
          name="i-lucide-sparkles"
          class="size-3.5 transition-colors"
          :class="composerFresh ? 'text-primary' : 'text-muted'"
        />
        <span
          v-if="!iconOnly"
          class="text-xs leading-none select-none transition-colors"
          :class="composerFresh ? 'text-primary font-semibold' : 'text-muted'"
          >Fresh</span
        >
        <USwitch
          v-model="composerFresh"
          size="xs"
          :disabled="props.streaming"
          aria-label="Toggle Fresh Mode"
        />
      </div>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import type { DropdownMenuItem } from '@nuxt/ui'

const props = defineProps<{
  /** The conversation this cluster drives — scopes every selection to its thread. */
  conversationId?: string | null
  /** Whether this panel's conversation is currently streaming. */
  streaming?: boolean
  /** Welcome-embed chat hides the FAFO/Fresh toggles. */
  embedded?: boolean
  /** Stacked layout for the overflow popover; inline for the wide bar. */
  stacked?: boolean
  /** Mid-width bar: drop the labels so the row fits without wrapping. */
  iconOnly?: boolean
}>()

const chatStore = useChatStore()
const workspaceStore = useWorkspaceStore()

const convId = computed(() => props.conversationId ?? null)
const composerFafo = computed<boolean>({
  get: () => chatStore.fafoFor(convId.value),
  set: (v) => chatStore.setFafoFor(convId.value, v)
})
const composerFresh = computed<boolean>({
  get: () => chatStore.freshFor(convId.value),
  set: (v) => chatStore.setFreshFor(convId.value, v)
})

const fafoTooltip = computed(() =>
  composerFafo.value
    ? 'FAFO ON — agent will run on your current branch with no worktree.'
    : 'FAFO — run without a worktree on the current branch.'
)

const freshModeTooltip = computed(() =>
  composerFresh.value
    ? 'Fresh Mode ON — every send starts a new conversation.'
    : 'Fresh Mode — start a new conversation with every send.'
)

// ── Working directory picker (WS19-14) ───────────────────────────────────
// The conversation pins a working directory at creation (default: the active
// repo). This chip shows it and lets the user retarget it among the workspace
// roots per conversation. A Picker switch never moves a running agent — this
// only changes where the next turn (or an unsent draft) runs.
const convCwd = computed(() => chatStore.cwdFor(convId.value))
const cwdRoots = computed(() => workspaceStore.displayRoots)
const showCwdPicker = computed(() => cwdRoots.value.length > 0 && !!convCwd.value)

const basename = (p: string): string =>
  p
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() || p
const cwdLabel = computed(() => (convCwd.value ? basename(convCwd.value) : 'cwd'))
const cwdTooltip = computed(
  () =>
    `Working directory — the agent runs here. Pinned at creation; a Picker switch won't move it.\n${convCwd.value ?? 'unset'}`
)
const cwdMenuItems = computed<DropdownMenuItem[][]>(() => [
  cwdRoots.value.map((r) => ({
    label: r.name,
    icon: convCwd.value === r.path ? 'i-lucide-check' : 'i-lucide-folder',
    onSelect: () => {
      chatStore.setConversationCwd(convId.value, r.path)
    }
  }))
])

/** Whether any secondary control is visible — lets the bar hide an empty popover. */
const hasControls = computed(() => showCwdPicker.value || !props.embedded)

defineExpose({ hasControls })
</script>
