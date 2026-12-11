<template>
  <header
    class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/30 px-4 py-2"
  >
    <div class="flex min-w-0 items-center gap-2">
      <UIcon
        name="i-lucide-bug"
        class="size-4 shrink-0 text-primary"
      />
      <span class="type-item-title text-highlighted">Bug Report</span>
      <UBadge
        :label="targetRepo"
        color="neutral"
        variant="subtle"
        size="sm"
      />
      <UBadge
        v-if="detectedIssueNumber"
        :label="`#${detectedIssueNumber}`"
        color="primary"
        variant="subtle"
        size="sm"
      />
    </div>

    <div class="flex shrink-0 flex-wrap items-center gap-1.5">
      <UTooltip
        text="Inspect local Kleron repo or read-only GitHub/logs to diagnose root cause and draft an issue comment"
      >
        <UButton
          icon="i-lucide-stethoscope"
          label="Diagnose Root Cause"
          size="xs"
          color="neutral"
          variant="soft"
          :loading="diagnosing"
          :disabled="streaming || diagnosing"
          @click="runReadOnlyDiagnosis"
        />
      </UTooltip>

      <UTooltip
        text="Explicit opt-in: prepare an isolated worktree or fork clone to implement a fix and draft a PR"
      >
        <UButton
          icon="i-lucide-git-fork"
          label="Fork & Attempt Fix"
          size="xs"
          color="primary"
          variant="soft"
          :disabled="streaming"
          @click="forkModalOpen = true"
        />
      </UTooltip>
    </div>

    <BugDiagnosisForkModal
      v-model:open="forkModalOpen"
      :conversation-id="conversationId"
      :repo="targetRepo"
      :detected-issue-number="detectedIssueNumber"
    />
  </header>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  buildReadOnlyDiagnosisPrompt,
  extractIssueNumberFromText,
  normalizeBugReportRepo
} from '@shared/bugReport'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useChatSend } from '@renderer/composables/useChatSend'
import { notifyError } from '@renderer/utils/notifyError'
import BugDiagnosisForkModal from './BugDiagnosisForkModal.vue'

const props = defineProps<{
  conversationId: string
  repo?: string
  streaming: boolean
}>()

const appStore = useAppStore()
const chatStore = useChatStore()
const settingsStore = useSettingsStore()
const workspaceStore = useWorkspaceStore()
const { sendMessage } = useChatSend()

const diagnosing = ref(false)
const forkModalOpen = ref(false)

const targetRepo = computed(() =>
  normalizeBugReportRepo(props.repo || (settingsStore.get('bugReport.repo') as string | undefined))
)

const detectedIssueNumber = computed<number | null>(() => {
  const messages = chatStore.getMessagesFor(props.conversationId)
  const combined = messages.map((m) => m.content).join('\n')
  return extractIssueNumberFromText(combined, targetRepo.value)
})

function collectWorkspacePaths(): string[] {
  const paths = new Set<string>()
  if (appStore.currentProject?.path) paths.add(appStore.currentProject.path)
  for (const folder of workspaceStore.folders) {
    if (folder.path) paths.add(folder.path)
  }
  return [...paths]
}

async function runReadOnlyDiagnosis(): Promise<void> {
  if (diagnosing.value || props.streaming) return
  diagnosing.value = true
  try {
    const env = await window.api
      .bugReportInspectEnv({
        repo: targetRepo.value,
        issueNumber: detectedIssueNumber.value ?? undefined,
        workspacePaths: collectWorkspacePaths()
      })
      .catch(() => null)

    const agentPrompt = buildReadOnlyDiagnosisPrompt({
      repo: targetRepo.value,
      issueNumber: detectedIssueNumber.value,
      localRepoPath: env?.localRepoPath ?? null,
      localRepoSource: env?.source ?? 'none'
    })

    const displayContent = detectedIssueNumber.value
      ? `Diagnose the root cause of #${detectedIssueNumber.value} (read-only) and draft a technical diagnosis comment.`
      : 'Diagnose the root cause (read-only) and draft a technical diagnosis comment for the GitHub issue.'

    const queued: QueuedChatMessage = {
      id: crypto.randomUUID(),
      agentPrompt,
      text: displayContent,
      displayContent,
      queuedAt: new Date().toISOString()
    }

    await sendMessage(props.conversationId, queued)
  } catch (error) {
    notifyError({
      title: "Couldn't start read-only diagnosis",
      error,
      reportable: false
    })
  } finally {
    diagnosing.value = false
  }
}
</script>
