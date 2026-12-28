<template>
  <UModal
    v-model:open="open"
    title="Fork & Attempt Fix"
    description="Explicit opt-in: prepare an isolated workspace to diagnose, fix, and verify against Kleron checks."
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-4">
        <div
          v-if="inspecting && !env"
          class="flex items-center justify-center gap-2 py-6 text-sm text-muted"
        >
          <UIcon
            name="i-tabler-loader-2"
            class="size-4 animate-spin text-primary"
          />
          <span>Checking GitHub CLI auth and local Kleron checkout…</span>
        </div>

        <template v-else>
          <UAlert
            v-if="env && (!env.ghAuth.available || !env.ghAuth.authenticated)"
            color="error"
            variant="subtle"
            icon="i-tabler-shield-exclamation"
            :title="
              env.ghAuth.available ? 'GitHub CLI not authenticated' : 'GitHub CLI (gh) not found'
            "
            :description="env.ghAuth.error"
            :actions="[
              {
                label: 'Copy gh auth login',
                icon: 'i-tabler-copy',
                onClick: () => void copyGhLoginCommand()
              },
              {
                label: 'Re-check',
                icon: 'i-tabler-refresh',
                onClick: () => void inspectEnvironment(false)
              }
            ]"
          />

          <UAlert
            v-else-if="env?.ghAuth.authenticated"
            color="success"
            variant="subtle"
            icon="i-tabler-circle-check"
            :title="
              env.ghAuth.login
                ? `GitHub CLI authenticated as @${env.ghAuth.login}`
                : 'GitHub CLI authenticated'
            "
            :description="`Target upstream repository: ${env.upstreamRepo}`"
          />

          <UFormField
            label="GitHub Issue #"
            description="The filed issue number this fix will target and link with Fixes #N."
            required
          >
            <UInput
              v-model="issueNumberText"
              type="number"
              min="1"
              placeholder="e.g. 142"
              class="w-40"
            />
          </UFormField>

          <div
            v-if="env"
            class="flex flex-col gap-3"
          >
            <div
              v-if="env.localRepoPath"
              class="flex items-center justify-between gap-2 rounded-lg border border-default bg-elevated/40 px-3 py-2"
            >
              <div class="min-w-0">
                <p class="text-xs font-medium text-highlighted">
                  Local Kleron checkout detected ({{
                    env.source === 'current-space' ? 'current space' : 'bugReport.localRepoPath'
                  }})
                </p>
                <p class="truncate font-mono text-xs text-muted">{{ env.localRepoPath }}</p>
              </div>
              <USwitch
                v-model="preferForkClone"
                size="sm"
                label="Fork & clone instead"
              />
            </div>

            <UAlert
              v-if="willReuseLocalRepo"
              color="info"
              variant="subtle"
              icon="i-tabler-git-branch"
              title="Will create an isolated git worktree"
              :description="`Branch ${plannedBranch} at ${plannedPath}. Your main checkout stays untouched.`"
            />

            <UAlert
              v-else
              color="warning"
              variant="subtle"
              icon="i-tabler-disc"
              title="Will fork & clone Kleron to disk"
              :description="`Runs gh repo fork ${env.upstreamRepo} --clone into ${plannedPath} on branch ${plannedBranch}. Cloning and running checks can use ~500 MB–1.5 GB of disk space.`"
            />

            <div
              class="rounded-md border border-default bg-elevated/30 px-3 py-2 text-xs text-muted"
            >
              <div class="flex items-center gap-1.5 font-medium text-default">
                <UIcon
                  name="i-tabler-folder-root"
                  class="size-3.5 shrink-0 text-primary"
                />
                <span>Workspace path</span>
              </div>
              <p class="mt-1 break-all font-mono text-xs text-highlighted">{{ plannedPath }}</p>
            </div>
          </div>

          <UCheckbox
            v-model="confirmed"
            :label="
              willReuseLocalRepo
                ? 'I confirm creating this isolated worktree and starting a fix session'
                : 'I confirm forking, cloning into the path above, and starting an isolated fix session'
            "
            description="Nothing will be pushed to GitHub or opened as a PR until you review the diff and approve."
          />
        </template>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          size="sm"
          label="Cancel"
          :disabled="preparing"
          @click="open = false"
        />
        <UButton
          color="primary"
          size="sm"
          icon="i-tabler-git-fork"
          :label="preparing ? 'Preparing workspace…' : 'Create Workspace & Start Session'"
          :loading="preparing"
          :disabled="!canSubmit"
          @click="confirmAndStart"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  buildDiagnosisFixPrompt,
  diagnosisBranchName,
  type DiagnosisRepoDetection
} from '@shared/bugReport'
import { atHub } from '@renderer/composables/hubState'
import { useChatSend } from '@renderer/composables/useChatSend'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'

const open = defineModel<boolean>('open', { required: true })

const props = defineProps<{
  conversationId: string
  repo: string
  detectedIssueNumber: number | null
}>()

const appStore = useAppStore()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const workspaceStore = useWorkspaceStore()
const { sendMessage } = useChatSend()
const toast = useToast()

const inspecting = ref(false)
const preparing = ref(false)
const env = ref<DiagnosisRepoDetection | null>(null)
const issueNumberText = ref('')
const preferForkClone = ref(false)
const confirmed = ref(false)

const parsedIssueNumber = computed<number | null>(() => {
  const n = Number.parseInt(String(issueNumberText.value).trim(), 10)
  return Number.isInteger(n) && n > 0 ? n : null
})

const willReuseLocalRepo = computed(() => !!env.value?.localRepoPath && !preferForkClone.value)

const plannedBranch = computed(() =>
  parsedIssueNumber.value ? diagnosisBranchName(parsedIssueNumber.value) : 'fix/issue-<N>'
)

const plannedPath = computed(() => {
  if (!env.value) return ''
  const issueSeg = parsedIssueNumber.value ? `issue-${parsedIssueNumber.value}` : 'issue-<N>'
  if (willReuseLocalRepo.value && env.value.plannedLocalWorktreePath) {
    return env.value.plannedLocalWorktreePath.replace(
      /fix-issue-(?:\d+|N)$/,
      parsedIssueNumber.value ? `fix-issue-${parsedIssueNumber.value}` : 'fix-issue-N'
    )
  }
  return env.value.plannedForkClonePath.replace(/issue-(?:\d+|<N>)$/, issueSeg)
})

const canSubmit = computed(
  () =>
    !inspecting.value &&
    !preparing.value &&
    !!env.value?.ghAuth.authenticated &&
    parsedIssueNumber.value !== null &&
    confirmed.value
)

function collectWorkspacePaths(): string[] {
  const paths = new Set<string>()
  if (appStore.currentProject?.path) paths.add(appStore.currentProject.path)
  for (const folder of workspaceStore.folders) {
    if (folder.path) paths.add(folder.path)
  }
  return [...paths]
}

async function copyGhLoginCommand(): Promise<void> {
  const ok = await copyToClipboard('gh auth login')
  if (ok) {
    toast.add({
      title: 'Copied command',
      description: 'Run `gh auth login` in your terminal, then click Re-check.',
      icon: 'i-tabler-check'
    })
  } else {
    notifyError({
      title: "Couldn't copy the command",
      description: 'Type `gh auth login` in your terminal, then click Re-check.'
    })
  }
}

async function inspectEnvironment(notifyMissingAuth: boolean): Promise<void> {
  inspecting.value = true
  try {
    const result = await window.api.bugReportInspectEnv({
      repo: props.repo,
      issueNumber: parsedIssueNumber.value ?? props.detectedIssueNumber ?? undefined,
      workspacePaths: collectWorkspacePaths()
    })
    env.value = result
    if (notifyMissingAuth && (!result.ghAuth.available || !result.ghAuth.authenticated)) {
      notifyError({
        title: result.ghAuth.available
          ? 'GitHub CLI authentication required'
          : 'GitHub CLI (gh) not installed',
        description: result.ghAuth.error,
        reportable: false,
        actions: [
          {
            label: 'Copy gh auth login',
            icon: 'i-tabler-copy',
            onClick: () => void copyGhLoginCommand()
          }
        ]
      })
    }
  } catch (error) {
    notifyError({
      title: "Couldn't inspect diagnosis environment",
      error,
      reportable: false
    })
  } finally {
    inspecting.value = false
  }
}

watch(open, (isOpen) => {
  if (isOpen) {
    issueNumberText.value = props.detectedIssueNumber ? String(props.detectedIssueNumber) : ''
    preferForkClone.value = false
    confirmed.value = false
    env.value = null
    void inspectEnvironment(true)
  }
})

function extractBugContext(): { diagnosticsContext?: string; diagnosisSummary?: string } {
  const messages = chatStore.getMessagesFor(props.conversationId)
  const firstUser = messages.find((m) => m.role === 'user')
  const lastAgent = [...messages].reverse().find((m) => m.role === 'agent' && m.content.trim())
  return {
    diagnosticsContext: firstUser?.content,
    diagnosisSummary: lastAgent?.content
  }
}

async function confirmAndStart(): Promise<void> {
  if (!canSubmit.value || parsedIssueNumber.value === null) return
  preparing.value = true
  try {
    const handle = await window.api.bugReportPrepareWorkspace({
      issueNumber: parsedIssueNumber.value,
      repo: props.repo,
      workspacePaths: collectWorkspacePaths(),
      confirmed: true,
      preferForkClone: preferForkClone.value
    })

    const { diagnosticsContext, diagnosisSummary } = extractBugContext()
    const useHubChat = atHub.value || !appStore.currentProject

    const convId = await chatStore.createConversation(`Fix #${handle.issueNumber}`, {
      hub: useHubChat,
      cwd: handle.workspacePath,
      fixedTitle: true,
      origin: {
        kind: 'bug-diagnosis',
        repo: handle.repo,
        issueNumber: handle.issueNumber,
        workspacePath: handle.workspacePath,
        branch: handle.branch,
        source: handle.source,
        pushRemote: handle.pushRemote,
        ...(handle.localRepoPath ? { localRepoPath: handle.localRepoPath } : {}),
        ...(handle.forkOwner ? { forkOwner: handle.forkOwner } : {})
      }
    })

    if (useHubChat) {
      await chatStore.switchConversation(convId)
    } else {
      await layoutStore.openConversationPanel(convId)
    }

    const agentPrompt = buildDiagnosisFixPrompt({
      repo: handle.repo,
      issueNumber: handle.issueNumber,
      workspacePath: handle.workspacePath,
      branch: handle.branch,
      source: handle.source,
      diagnosticsContext,
      diagnosisSummary
    })

    const displayContent = `Implement and verify a fix for #${handle.issueNumber} in ${handle.branch} (${handle.source === 'local-worktree' ? 'local worktree' : 'fork clone'}). Stop before pushing or opening a PR.`

    const queued: QueuedChatMessage = {
      id: crypto.randomUUID(),
      agentPrompt,
      text: displayContent,
      displayContent,
      queuedAt: new Date().toISOString()
    }

    open.value = false

    toast.add({
      title: `Diagnosis workspace ready (#${handle.issueNumber})`,
      description: `Branch ${handle.branch} at ${handle.workspacePath}`,
      icon: 'i-tabler-git-branch'
    })

    void sendMessage(convId, queued).catch((error: unknown) => {
      notifyError({ title: "Couldn't start diagnosis fix session", error, reportable: false })
    })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    const isAuth = /gh auth|not authenticated|not installed/i.test(msg)
    notifyError({
      title: "Couldn't prepare diagnosis workspace",
      error,
      reportable: false,
      ...(isAuth
        ? {
            actions: [
              {
                label: 'Copy gh auth login',
                icon: 'i-tabler-copy',
                onClick: () => void copyGhLoginCommand()
              }
            ]
          }
        : {})
    })
  } finally {
    preparing.value = false
  }
}
</script>
