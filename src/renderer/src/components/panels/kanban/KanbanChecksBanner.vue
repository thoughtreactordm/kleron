<template>
  <UAlert
    v-if="showBanner"
    color="neutral"
    variant="subtle"
    orientation="horizontal"
    icon="i-tabler-list-check"
    title="Set up checks"
    :description="bannerDescription"
    :actions="bannerActions"
    class="rounded-none border-b border-default"
  />
  <ChecksSetupModal
    v-model:open="previewOpen"
    :suggestion="suggestion"
    :writing="writing"
    @accept="accept"
  />
</template>

<script setup lang="ts">
/**
 * The board's one-time "Set up checks" offer (WS43-3, spec-spec-to-ship K24).
 * Offers a 1-click preview when standard manifests auto-detect checks, and falls
 * back to agent-driven `.kleron/checks.json` generation for other projects
 * (e.g. Godot, .NET, custom toolchains, or open-ended folders).
 */
import { computed, ref, watch } from 'vue'
import type { ChecksSuggestion } from '@shared/checks'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChecksSetup } from '@renderer/composables/useChecksSetup'
import { notifyError } from '@renderer/utils/notifyError'
import ChecksSetupModal from '@renderer/components/shared/ChecksSetupModal.vue'

const appStore = useAppStore()
const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const { writing, generating, loadSuggestion, acceptSuggestion, generateChecksWithAgent } =
  useChecksSetup()

const suggestion = ref<ChecksSuggestion | null>(null)
const probed = ref(false)
const previewOpen = ref(false)
const dismissedLocally = ref(false)
let probeSeq = 0

watch(
  () => appStore.currentProject?.path,
  () => {
    dismissedLocally.value = false
  }
)

const bannerEligible = computed(() => {
  const root = appStore.currentProject?.path
  if (!root) return false
  if (kanban.snapshot?.checks.status !== 'missing') return false
  if (!settingsStore.get('kanban.suggestChecks')) return false
  if (dismissedLocally.value) return false
  const dismissed = settingsStore.get('kanban.checksSuggestionDismissed')
  return !Array.isArray(dismissed) || !dismissed.includes(root)
})

const showBanner = computed(() => bannerEligible.value && probed.value)

const bannerDescription = computed(() =>
  suggestion.value
    ? "Run this project's typecheck, lint and tests automatically when a card enters In Review."
    : 'No standard checks were auto-detected for this project. Have an agent inspect it and generate .kleron/checks.json.'
)

const bannerActions = computed(() => {
  if (suggestion.value) {
    return [
      {
        label: 'Set up checks',
        size: 'xs' as const,
        onClick: (): void => {
          previewOpen.value = true
        }
      },
      {
        label: 'Generate with agent',
        size: 'xs' as const,
        color: 'neutral' as const,
        variant: 'subtle' as const,
        icon: 'i-tabler-sparkles',
        loading: generating.value,
        onClick: (): void => {
          void generateChecksWithAgent()
        }
      },
      {
        label: 'Not now',
        size: 'xs' as const,
        color: 'neutral' as const,
        variant: 'ghost' as const,
        onClick: (): void => {
          void dismiss()
        }
      }
    ]
  }
  return [
    {
      label: 'Generate with agent',
      size: 'xs' as const,
      icon: 'i-tabler-sparkles',
      loading: generating.value,
      onClick: (): void => {
        void generateChecksWithAgent()
      }
    },
    {
      label: 'Not now',
      size: 'xs' as const,
      color: 'neutral' as const,
      variant: 'ghost' as const,
      onClick: (): void => {
        void dismiss()
      }
    }
  ]
})

async function probeSuggestion(): Promise<void> {
  const seq = ++probeSeq
  const next = await loadSuggestion()
  if (seq !== probeSeq) return
  suggestion.value = next
  probed.value = true
}

// Re-probe when the project changes, checks.json appears/disappears, or the setting flips.
watch(
  [bannerEligible, () => appStore.currentProject?.path] as const,
  ([eligible]) => {
    if (eligible) {
      void probeSuggestion()
    } else {
      probeSeq++
      suggestion.value = null
      probed.value = false
      previewOpen.value = false
    }
  },
  { immediate: true }
)

async function accept(): Promise<void> {
  if (await acceptSuggestion()) {
    previewOpen.value = false
    suggestion.value = null
  }
}

async function dismiss(): Promise<void> {
  try {
    await window.api.kanbanDismissChecksSuggestion()
    dismissedLocally.value = true
    suggestion.value = null
  } catch (error) {
    notifyError({ title: "Couldn't dismiss the checks suggestion", error })
  }
}
</script>
