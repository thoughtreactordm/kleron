<template>
  <UPopover
    :open="open"
    :content="{ align: 'start' }"
    @update:open="open = $event"
  >
    <!-- Compact branch trigger — switches branch/worktree without leaving the panel -->
    <button
      type="button"
      class="flex items-center gap-1 min-w-0 rounded px-1 py-0.5 text-xs hover:bg-elevated transition-colors cursor-pointer"
      aria-label="Switch branch or worktree"
    >
      <UIcon
        name="i-lucide-git-branch"
        class="size-3.5 text-muted shrink-0"
      />
      <span class="font-medium truncate">{{ branchLabel }}</span>
      <UIcon
        name="i-lucide-chevron-down"
        class="size-3 text-muted shrink-0"
      />
    </button>

    <template #content>
      <div class="w-72 flex flex-col max-h-[70vh]">
        <div class="flex-1 min-h-0 overflow-y-auto py-1.5">
          <PickerBranchesSection
            :active="open"
            @close="open = false"
          />
          <div class="mt-1 border-t border-default pt-1.5">
            <PickerWorktreesSection
              :active="open"
              @close="open = false"
            />
          </div>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import PickerBranchesSection from '../picker/PickerBranchesSection.vue'
import PickerWorktreesSection from '../picker/PickerWorktreesSection.vue'

const gitStore = useGitStore()
const open = ref(false)

// Detached HEAD reads as `HEAD` off git; show the short SHA instead.
const detachedSha = ref<string | null>(null)
const branchLabel = computed(() => {
  if (!gitStore.branch) return 'HEAD'
  if (gitStore.branch === 'HEAD') return detachedSha.value ?? 'detached'
  return gitStore.branch
})

watch(
  () => gitStore.branch,
  (b) => {
    if (b !== 'HEAD') {
      detachedSha.value = null
      return
    }
    void window.api.gitHeadSha().then((sha) => {
      detachedSha.value = sha ? sha.slice(0, 7) : null
    })
  },
  { immediate: true }
)
</script>
