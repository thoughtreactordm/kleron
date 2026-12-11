<template>
  <UModal
    v-model:open="open"
    title="Review Diff & Open Draft PR"
    description="Review the exact changes before pushing to your fork and opening a Draft PR."
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-4">
        <div
          v-if="loading && !diff"
          class="flex items-center justify-center gap-2 py-6 text-sm text-muted"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-4 animate-spin text-primary"
          />
          <span>Inspecting branch diff…</span>
        </div>

        <UAlert
          v-else-if="loadError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Couldn't load workspace diff"
          :description="loadError"
          :actions="[
            {
              label: 'Retry',
              icon: 'i-lucide-refresh-cw',
              onClick: () => void loadDiff()
            }
          ]"
        />

        <template v-else-if="diff">
          <div class="flex flex-wrap items-center gap-1.5">
            <UBadge
              :label="diff.branch"
              icon="i-lucide-git-branch"
              color="neutral"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="`${diff.aheadCommits} ${diff.aheadCommits === 1 ? 'commit' : 'commits'} ahead`"
              :color="diff.aheadCommits > 0 ? 'primary' : 'warning'"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="`${diff.files.length} ${diff.files.length === 1 ? 'file' : 'files'}`"
              color="neutral"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="`+${diff.totalAdditions}`"
              color="success"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="`-${diff.totalDeletions}`"
              color="error"
              variant="subtle"
              size="sm"
            />
          </div>

          <UAlert
            v-if="!diff.clean"
            color="warning"
            variant="subtle"
            icon="i-lucide-alert-triangle"
            :title="`${diff.uncommittedCount} uncommitted ${diff.uncommittedCount === 1 ? 'change' : 'changes'} in workspace`"
            description="Ask the agent to commit or discard uncommitted files before pushing and opening a Draft PR."
          />

          <UAlert
            v-else-if="diff.aheadCommits === 0"
            color="warning"
            variant="subtle"
            icon="i-lucide-info"
            title="No commits on this branch yet"
            description="Wait for the agent to finish implementing, verifying, and committing the fix."
          />

          <div
            v-if="diff.files.length > 0"
            class="rounded-lg border border-default bg-elevated/40"
          >
            <div class="border-b border-default px-3 py-2 text-xs font-medium text-highlighted">
              Changed files
            </div>
            <ul class="max-h-40 overflow-y-auto divide-y divide-default text-xs">
              <li
                v-for="file in diff.files"
                :key="file.path"
                class="flex items-center justify-between gap-2 px-3 py-1.5"
              >
                <div class="flex min-w-0 items-center gap-2">
                  <UBadge
                    :label="file.status"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                  />
                  <span class="truncate font-mono text-default">{{ file.path }}</span>
                </div>
                <div class="flex shrink-0 items-center gap-1.5 font-mono">
                  <span class="text-success">+{{ file.additions }}</span>
                  <span class="text-error">-{{ file.deletions }}</span>
                </div>
              </li>
            </ul>
          </div>

          <div
            v-if="diff.diffPreview"
            class="rounded-lg border border-default bg-elevated/40"
          >
            <div class="flex items-center justify-between px-3 py-1.5">
              <UButton
                variant="ghost"
                color="neutral"
                size="xs"
                :icon="showRawDiff ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                :label="diff.truncated ? 'Diff preview (truncated)' : 'Diff preview'"
                @click="showRawDiff = !showRawDiff"
              />
            </div>
            <pre
              v-if="showRawDiff"
              class="max-h-60 overflow-auto border-t border-default p-3 font-mono text-xs leading-relaxed text-default"
              >{{ diff.diffPreview }}</pre>
          </div>

          <UFormField
            label="Draft PR Title"
            required
          >
            <UInput
              v-model="prTitle"
              placeholder="fix: resolve issue #..."
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="Draft PR Description"
            :description="`Automatically ensures Fixes #${origin.issueNumber} and the disclosure footer (${DIAGNOSIS_PR_DISCLOSURE_FOOTER}).`"
          >
            <UTextarea
              v-model="prBody"
              :rows="5"
              autoresize
              class="w-full"
            />
          </UFormField>

          <UCheckbox
            v-model="approved"
            :label="`Approve pushing ${origin.branch} to my fork and opening a Draft PR on ${origin.repo}`"
            description="The pull request will be opened as a Draft so maintainers can review before merge."
          />
        </template>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          size="sm"
          icon="i-lucide-refresh-cw"
          label="Refresh Diff"
          :loading="loading"
          :disabled="submitting"
          @click="loadDiff"
        />
        <div class="flex items-center gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            size="sm"
            label="Cancel"
            :disabled="submitting"
            @click="open = false"
          />
          <UButton
            color="primary"
            size="sm"
            icon="i-lucide-git-pull-request-draft"
            :label="submitting ? 'Pushing & creating Draft PR…' : 'Push & Open Draft PR'"
            :loading="submitting"
            :disabled="!canSubmit"
            @click="pushAndOpenDraftPr"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DIAGNOSIS_PR_DISCLOSURE_FOOTER, type DiagnosisDiffSummary } from '@shared/bugReport'
import type { ConversationOrigin } from '@shared/chatDb'
import { notifyError } from '@renderer/utils/notifyError'

type BugDiagnosisOrigin = Extract<ConversationOrigin, { kind: 'bug-diagnosis' }>

const open = defineModel<boolean>('open', { required: true })

const props = defineProps<{
  origin: BugDiagnosisOrigin
}>()

const emit = defineEmits<{
  (e: 'prCreated', url: string): void
}>()

const toast = useToast()

const loading = ref(false)
const submitting = ref(false)
const loadError = ref<string | null>(null)
const diff = ref<DiagnosisDiffSummary | null>(null)
const showRawDiff = ref(false)
const prTitle = ref('')
const prBody = ref('')
const approved = ref(false)

const canSubmit = computed(
  () =>
    !loading.value &&
    !submitting.value &&
    !!diff.value &&
    diff.value.clean &&
    diff.value.aheadCommits > 0 &&
    prTitle.value.trim().length > 0 &&
    approved.value
)

function defaultPrBody(): string {
  return [
    '## Summary',
    `Fixes #${props.origin.issueNumber}`,
    '',
    '## Verification',
    '- [ ] `npm run lint && npm run typecheck`',
    '- [ ] Targeted unit tests',
    '',
    '---',
    `_${DIAGNOSIS_PR_DISCLOSURE_FOOTER}_`
  ].join('\n')
}

async function loadDiff(): Promise<void> {
  loading.value = true
  loadError.value = null
  try {
    diff.value = await window.api.bugReportGetDiff(props.origin.workspacePath)
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    loading.value = false
  }
}

watch(open, (isOpen) => {
  if (isOpen) {
    approved.value = false
    showRawDiff.value = false
    if (!prTitle.value.trim()) {
      prTitle.value = `fix: resolve issue #${props.origin.issueNumber}`
    }
    if (!prBody.value.trim()) {
      prBody.value = defaultPrBody()
    }
    void loadDiff()
  }
})

async function pushAndOpenDraftPr(): Promise<void> {
  if (!canSubmit.value) return
  submitting.value = true
  try {
    const res = await window.api.bugReportCreateDraftPr({
      workspacePath: props.origin.workspacePath,
      branch: props.origin.branch,
      repo: props.origin.repo,
      issueNumber: props.origin.issueNumber,
      title: prTitle.value.trim(),
      body: prBody.value,
      pushRemote: props.origin.pushRemote,
      approved: true
    })

    emit('prCreated', res.prUrl)
    open.value = false

    toast.add({
      title: 'Draft PR opened',
      description: `Pushed ${res.branch} to ${res.remote} and created a Draft PR.`,
      icon: 'i-lucide-git-pull-request-draft',
      color: 'success',
      actions: [
        {
          label: 'Open PR',
          icon: 'i-lucide-external-link',
          onClick: () => {
            void window.api.openExternal(res.prUrl)
          }
        }
      ]
    })
  } catch (error) {
    notifyError({
      title: "Couldn't push or open Draft PR",
      error,
      reportable: false,
      actions: [
        {
          label: 'Retry',
          icon: 'i-lucide-refresh-cw',
          onClick: () => void pushAndOpenDraftPr()
        }
      ]
    })
  } finally {
    submitting.value = false
  }
}
</script>
