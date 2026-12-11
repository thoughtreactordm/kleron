<template>
  <UModal
    v-model:open="bugReport.isOpen"
    title="Report a Bug"
    description="Review and redact diagnostics before sharing."
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-4">
        <div
          v-if="bugReport.loading && !bugReport.bundle"
          class="flex items-center gap-2 py-6 justify-center text-sm text-muted"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-4 animate-spin text-primary"
          />
          <span>Capturing and scrubbing recent diagnostics…</span>
        </div>

        <UAlert
          v-else-if="bugReport.captureError && !bugReport.bundle"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Couldn't capture diagnostics"
          :description="bugReport.captureError"
          :actions="[
            {
              label: 'Retry',
              icon: 'i-lucide-refresh-cw',
              onClick: () => bugReport.recapture()
            }
          ]"
        />

        <template v-else-if="bugReport.bundle">
          <UAlert
            v-if="bugReport.bundle.error"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :title="bugReport.bundle.error.title"
            :description="bugReport.bundle.error.description"
          />

          <div class="flex flex-wrap items-center gap-1.5">
            <UBadge
              :label="`v${bugReport.bundle.appVersion}`"
              color="neutral"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="`${bugReport.bundle.platform} (${bugReport.bundle.arch})`"
              color="neutral"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="`Electron ${bugReport.bundle.electronVersion}`"
              color="neutral"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="`${bugReport.bundle.experienceMode} mode`"
              color="neutral"
              variant="subtle"
              size="sm"
            />
            <UBadge
              v-if="bugReport.bundle.activePanel"
              :label="bugReport.bundle.activePanel"
              color="neutral"
              variant="subtle"
              size="sm"
            />
          </div>

          <UFormField
            label="What were you doing?"
            description="Add steps to reproduce or what you expected to happen."
          >
            <UTextarea
              v-model="userNote"
              :rows="3"
              autoresize
              placeholder="Briefly describe what happened…"
              class="w-full"
            />
          </UFormField>

          <div class="rounded-lg border border-default bg-elevated/40">
            <div class="flex items-center justify-between gap-2 px-3 py-2">
              <UButton
                variant="ghost"
                color="neutral"
                size="xs"
                :icon="showPreview ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                :label="`Diagnostics preview (${diagnosticsLineCount} ${diagnosticsLineCount === 1 ? 'line' : 'lines'})`"
                @click="showPreview = !showPreview"
              />
              <div class="flex items-center gap-1.5">
                <UBadge
                  :label="redactionLabel"
                  color="success"
                  variant="subtle"
                  size="sm"
                  icon="i-lucide-shield-check"
                />
                <UButton
                  v-if="isDiagnosticsEdited"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                  label="Reset"
                  @click="resetDiagnostics"
                />
              </div>
            </div>

            <div
              v-if="showPreview"
              class="border-t border-default px-3 py-2.5 flex flex-col gap-2"
            >
              <p class="text-xs text-muted">
                You can edit or delete any line before sending. Paths, tokens, emails, and local IPs
                are scrubbed automatically.
              </p>
              <UTextarea
                v-model="editableDiagnostics"
                :rows="10"
                :ui="{ base: 'font-mono text-xs leading-relaxed' }"
                placeholder="No diagnostics entries captured."
                class="w-full"
              />
            </div>
          </div>
        </template>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5">
          <UButton
            variant="ghost"
            color="neutral"
            size="sm"
            icon="i-lucide-copy"
            label="Copy Report"
            :disabled="!bugReport.bundle || bugReport.loading"
            @click="copyReport"
          />
          <UButton
            variant="subtle"
            color="neutral"
            size="sm"
            icon="i-lucide-external-link"
            label="Open on GitHub"
            :disabled="!bugReport.bundle || bugReport.loading"
            @click="openOnGitHub"
          />
        </div>

        <div class="flex items-center gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            size="sm"
            label="Cancel"
            @click="bugReport.close()"
          />
          <UButton
            color="primary"
            size="sm"
            icon="i-lucide-sparkles"
            label="Draft with Agent"
            :loading="launchingAgent"
            :disabled="!bugReport.bundle || bugReport.loading"
            @click="draftWithAgent"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  buildBugReportAgentPrompt,
  buildGitHubIssueUrl,
  defaultBugReportTitle,
  formatBugReportMarkdown,
  normalizeBugReportRepo,
  type FormatBugReportOptions
} from '@shared/bugReport'
import type { ChatMessagePart } from '@shared/chat'
import { useBugReportStore } from '@renderer/stores/bugReport'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { atHub } from '@renderer/composables/hubState'
import { useChatSend } from '@renderer/composables/useChatSend'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'

const bugReport = useBugReportStore()
const appStore = useAppStore()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const settingsStore = useSettingsStore()
const { sendMessage } = useChatSend()
const toast = useToast()

const userNote = ref('')
const editableDiagnostics = ref('')
const showPreview = ref(false)
const launchingAgent = ref(false)

watch(
  () => bugReport.isOpen,
  (open) => {
    if (open) {
      userNote.value = ''
      showPreview.value = false
    }
  }
)

watch(
  () => bugReport.bundle,
  (bundle) => {
    editableDiagnostics.value = bundle?.diagnosticsTail ?? ''
  },
  { immediate: true }
)

const isDiagnosticsEdited = computed(
  () => !!bugReport.bundle && editableDiagnostics.value !== bugReport.bundle.diagnosticsTail
)

const diagnosticsLineCount = computed(() => {
  const trimmed = editableDiagnostics.value.trim()
  return trimmed ? trimmed.split('\n').length : 0
})

const redactionLabel = computed(() => {
  const count = bugReport.bundle?.redactionCount ?? 0
  if (count === 0) return 'Scrubbed · 0 secrets detected'
  return `${count} ${count === 1 ? 'secret/path' : 'secrets/paths'} automatically redacted`
})

const targetRepo = computed(() =>
  normalizeBugReportRepo(settingsStore.get('bugReport.repo') as string | undefined)
)

function resetDiagnostics(): void {
  if (bugReport.bundle) editableDiagnostics.value = bugReport.bundle.diagnosticsTail
}

function currentReportOptions(): FormatBugReportOptions | null {
  const bundle = bugReport.bundle
  if (!bundle) return null
  return {
    bundle,
    userNote: userNote.value,
    diagnosticsTail: editableDiagnostics.value
  }
}

async function copyReport(): Promise<void> {
  const opts = currentReportOptions()
  if (!opts) return
  try {
    const markdown = formatBugReportMarkdown(opts)
    const ok = await copyToClipboard(markdown)
    if (!ok) throw new Error('The clipboard rejected the copy.')
    toast.add({
      title: 'Bug report copied',
      description: 'Scrubbed report copied to clipboard.',
      icon: 'i-lucide-check'
    })
  } catch (error) {
    notifyError({ title: "Couldn't copy bug report", error, reportable: false })
  }
}

async function openOnGitHub(): Promise<void> {
  const opts = currentReportOptions()
  if (!opts) return
  try {
    const { url, truncated } = buildGitHubIssueUrl(targetRepo.value, opts)
    if (truncated) {
      const markdown = formatBugReportMarkdown(opts)
      const copied = await copyToClipboard(markdown)
      toast.add({
        title: 'Opening GitHub issue form',
        description: copied
          ? 'Long diagnostics were truncated in the URL — full scrubbed report copied to clipboard.'
          : 'Long diagnostics were truncated to fit the URL.',
        icon: 'i-lucide-external-link'
      })
    }
    await window.api.openExternal(url)
    bugReport.close()
  } catch (error) {
    notifyError({ title: "Couldn't open GitHub", error, reportable: false })
  }
}

async function draftWithAgent(): Promise<void> {
  const opts = currentReportOptions()
  if (!opts || launchingAgent.value) return

  launchingAgent.value = true
  try {
    const { bundle } = opts
    const chatTitle = defaultBugReportTitle(bundle, userNote.value)
    const useHubChat = atHub.value || !appStore.currentProject

    const convId = await chatStore.createConversation(chatTitle, {
      hub: useHubChat,
      fixedTitle: true,
      origin: {
        kind: 'bug-report',
        repo: targetRepo.value,
        bundleId: bundle.id
      }
    })

    if (useHubChat) {
      await chatStore.switchConversation(convId)
    } else {
      await layoutStore.openConversationPanel(convId)
    }

    const note = userNote.value.trim()
    const displayContent =
      note || 'Help me draft and file a GitHub bug report from these diagnostics.'
    const agentPrompt = buildBugReportAgentPrompt(targetRepo.value, opts)

    const summaryBits = [
      `v${bundle.appVersion}`,
      `${bundle.platform} (${bundle.arch})`,
      `${diagnosticsLineCount.value} log ${diagnosticsLineCount.value === 1 ? 'line' : 'lines'}`,
      `${bundle.redactionCount} redacted`
    ]
    const excerptLines: string[] = []
    if (bundle.error) {
      excerptLines.push(`Error: ${bundle.error.title}`)
      if (bundle.error.description) excerptLines.push(bundle.error.description)
    }
    const tailPreview = editableDiagnostics.value.trim().split('\n').slice(-4).join('\n')
    if (tailPreview) excerptLines.push(tailPreview)

    const contextPart: Extract<ChatMessagePart, { type: 'context-card' }> = {
      type: 'context-card',
      cardType: 'bug-report',
      title: bundle.error?.title ? `Bug Report: ${bundle.error.title}` : 'Bug Report Diagnostics',
      summary: summaryBits.join(' · '),
      excerpt: excerptLines.join('\n').slice(0, 600) || undefined
    }

    const queued: QueuedChatMessage = {
      id: crypto.randomUUID(),
      agentPrompt,
      text: displayContent,
      displayContent,
      parts: [contextPart],
      queuedAt: new Date().toISOString()
    }

    bugReport.close()

    void sendMessage(convId, queued).catch((error: unknown) => {
      notifyError({ title: "Couldn't start Bug Report chat", error, reportable: false })
    })
  } catch (error) {
    notifyError({ title: "Couldn't start Bug Report chat", error, reportable: false })
  } finally {
    launchingAgent.value = false
  }
}
</script>
