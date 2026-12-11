<template>
  <header
    class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/30 px-4 py-2"
  >
    <div class="flex min-w-0 flex-wrap items-center gap-2">
      <UIcon
        name="i-lucide-wrench"
        class="size-4 shrink-0 text-primary"
      />
      <span class="type-item-title text-highlighted">Fix #{{ origin.issueNumber }}</span>
      <UBadge
        :label="origin.branch"
        icon="i-lucide-git-branch"
        color="neutral"
        variant="subtle"
        size="sm"
      />
      <UBadge
        :label="origin.source === 'local-worktree' ? 'Local worktree' : 'Fork clone'"
        color="info"
        variant="subtle"
        size="sm"
      />
      <UTooltip :text="origin.workspacePath">
        <span class="max-w-56 truncate font-mono text-xs text-muted">
          {{ origin.workspacePath }}
        </span>
      </UTooltip>
    </div>

    <div class="flex shrink-0 flex-wrap items-center gap-1.5">
      <UButton
        v-if="draftPrUrl"
        icon="i-lucide-external-link"
        label="Open Draft PR"
        size="xs"
        color="success"
        variant="subtle"
        @click="openPrUrl"
      />

      <UButton
        icon="i-lucide-git-pull-request-draft"
        :label="draftPrUrl ? 'Review Diff' : 'Review Diff & Draft PR'"
        size="xs"
        color="primary"
        variant="soft"
        :disabled="streaming"
        @click="prModalOpen = true"
      />

      <UPopover v-model:open="confirmRemoveOpen">
        <UTooltip text="Remove diagnosis workspace from disk">
          <UButton
            icon="i-lucide-trash-2"
            aria-label="Remove diagnosis workspace"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="removing"
            :disabled="streaming || removing"
          />
        </UTooltip>
        <template #content>
          <div class="flex max-w-64 flex-col gap-2 p-3 text-sm">
            <p class="font-medium text-highlighted">Remove diagnosis workspace?</p>
            <p class="break-all font-mono text-xs text-muted">{{ origin.workspacePath }}</p>
            <div class="flex justify-end gap-2">
              <UButton
                label="Cancel"
                color="neutral"
                variant="ghost"
                size="xs"
                @click="confirmRemoveOpen = false"
              />
              <UButton
                label="Remove"
                color="error"
                size="xs"
                :loading="removing"
                @click="removeWorkspace"
              />
            </div>
          </div>
        </template>
      </UPopover>
    </div>

    <BugDiagnosisPrModal
      v-model:open="prModalOpen"
      :origin="origin"
      @pr-created="onPrCreated"
    />
  </header>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { ConversationOrigin } from '@shared/chatDb'
import { notifyError } from '@renderer/utils/notifyError'
import BugDiagnosisPrModal from './BugDiagnosisPrModal.vue'

type BugDiagnosisOrigin = Extract<ConversationOrigin, { kind: 'bug-diagnosis' }>

const props = defineProps<{
  origin: BugDiagnosisOrigin
  streaming: boolean
}>()

const toast = useToast()
const prModalOpen = ref(false)
const confirmRemoveOpen = ref(false)
const removing = ref(false)
const draftPrUrl = ref<string | null>(null)

function onPrCreated(prUrl: string): void {
  draftPrUrl.value = prUrl
}

async function openPrUrl(): Promise<void> {
  if (!draftPrUrl.value) return
  try {
    await window.api.openExternal(draftPrUrl.value)
  } catch (error) {
    notifyError({ title: "Couldn't open Draft PR", error, reportable: false })
  }
}

async function removeWorkspace(): Promise<void> {
  if (removing.value) return
  removing.value = true
  try {
    await window.api.bugReportRemoveWorkspace({
      workspacePath: props.origin.workspacePath,
      source: props.origin.source,
      localRepoPath: props.origin.localRepoPath
    })
    confirmRemoveOpen.value = false
    toast.add({
      title: 'Diagnosis workspace removed',
      description: props.origin.workspacePath,
      icon: 'i-lucide-check'
    })
  } catch (error) {
    notifyError({
      title: "Couldn't remove diagnosis workspace",
      error,
      reportable: false
    })
  } finally {
    removing.value = false
  }
}
</script>
