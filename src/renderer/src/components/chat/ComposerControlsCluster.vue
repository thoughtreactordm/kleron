<template>
  <div
    class="flex gap-1"
    :class="stacked ? 'flex-col items-stretch' : 'items-center flex-wrap'"
  >
    <WorkspaceRootPicker
      v-if="!embedded && showCwdPicker"
      :roots="cwdRoots"
      :selected-path="convCwd"
      :label="cwdLabel"
      :tooltip="cwdTooltip"
      :icon-only="iconOnly"
      :block="stacked"
      :disabled="props.streaming"
      @select="chatStore.setConversationCwd(convId, $event)"
    />
    <UTooltip
      v-if="!embedded && placement"
      :text="placementTooltip"
    >
      <div
        class="flex items-center gap-1.5 px-2 py-0.5 text-xs leading-none select-none"
        :class="placementMoves ? 'text-warning' : 'text-muted'"
      >
        <UIcon
          :name="placementIcon"
          class="size-3.5 shrink-0"
        />
        <span
          v-if="!iconOnly"
          class="max-w-40 truncate"
          >{{ placementText }}</span
        >
      </div>
    </UTooltip>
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
          name="i-tabler-bomb"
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
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { inWorktree, placementLabel } from '@shared/chatPlacement'
import WorkspaceRootPicker from '../shared/WorkspaceRootPicker.vue'

const props = defineProps<{
  /** The conversation this cluster drives — scopes every selection to its thread. */
  conversationId?: string | null
  /** Whether this panel's conversation is currently streaming. */
  streaming?: boolean
  /** Welcome-embed chat hides the FAFO toggle. */
  embedded?: boolean
  /** Stacked layout for the overflow popover; inline for the wide bar. */
  stacked?: boolean
  /** Mid-width bar: drop the labels so the row fits without wrapping. */
  iconOnly?: boolean
}>()

const chatStore = useChatStore()
const workspaceStore = useWorkspaceStore()
const worktreesStore = useWorktreesStore()

const convId = computed(() => props.conversationId ?? null)
const composerFafo = computed<boolean>({
  get: () => chatStore.fafoFor(convId.value),
  set: (v) => chatStore.setFafoFor(convId.value, v)
})

const fafoTooltip = computed(() =>
  composerFafo.value
    ? 'FAFO ON — agent will run on your current branch with no worktree.'
    : 'FAFO — run without a worktree on the current branch.'
)

// ── Where the chat runs now ──────────────────────────────────────────────
// The FAFO switch is what the user asked for next; this is where the agent last
// ran. They differ until the next message, which is when a chat moves.
const placement = computed(() => chatStore.placementFor(convId.value))
const placementMoves = computed(() => {
  const p = placement.value
  if (!p) return false
  return composerFafo.value ? inWorktree(p) : p.reason === 'fafo'
})
const placementIcon = computed(() =>
  placement.value && inWorktree(placement.value) ? 'i-tabler-git-branch' : 'i-tabler-folder'
)
const placementText = computed(() => {
  const p = placement.value
  if (!p) return ''
  if (placementMoves.value) return 'Moves on next message'
  const label = placementLabel(p)
  return label.charAt(0).toUpperCase() + label.slice(1)
})
const placementTooltip = computed(() => {
  const p = placement.value
  if (!p) return ''
  const live = p.worktreeId ? worktreesStore.byId(p.worktreeId) : undefined
  const branch = live?.branch ?? p.branch
  const where = `This chat is working in ${placementLabel(p)}${branch ? `, on ${branch}` : ''}.`
  const next = composerFafo.value ? 'your checkout' : 'a worktree'
  return `${where}${placementMoves.value ? ` Your next message moves it to ${next}.` : ''}\n${p.cwd}`
})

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

/** Whether any secondary control is visible — lets the bar hide an empty popover. */
const hasControls = computed(
  () => showCwdPicker.value || (!props.embedded && (chatStore.fafoAllowed || !!placement.value))
)

defineExpose({ hasControls })
</script>
