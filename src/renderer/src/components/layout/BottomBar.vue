<template>
  <div
    class="fixed bottom-0 inset-x-0 z-20 flex h-6 min-h-6 items-center gap-1 border-t border-default bg-elevated/50 px-3 text-xs text-muted"
  >
    <template v-if="branch">
      <UTooltip text="Go to Version Control">
        <button
          class="flex items-center gap-1 rounded px-1 hover:bg-elevated hover:text-default transition-colors cursor-pointer"
          @click="goToVersionControl"
        >
          <UIcon
            name="i-lucide-git-branch"
            class="size-3.5 shrink-0"
          />
          <span class="max-w-[200px] truncate">{{ branch }}</span>
          <span
            v-if="isDirty"
            class="text-warning shrink-0"
            aria-label="Uncommitted changes"
            >●</span
          >
        </button>
      </UTooltip>
      <div class="flex items-center gap-0.5 ml-1">
        <UTooltip text="Create branch">
          <UButton
            icon="i-lucide-git-branch-plus"
            size="xs"
            color="neutral"
            variant="ghost"
            class="shrink-0"
            @click="openCreateModal"
          />
        </UTooltip>
        <UTooltip text="Checkout branch">
          <UButton
            icon="i-lucide-git-branch"
            size="xs"
            color="neutral"
            variant="ghost"
            class="shrink-0"
            @click="openCheckoutModal"
          />
        </UTooltip>
      </div>
    </template>
    <template v-else>
      <span class="text-muted">—</span>
    </template>

    <div class="ml-auto" />
    <!-- Global attention: background conversations awaiting a permission or
         question. Reuses the run-card focus path — a single indicator, not a
         second notification center (WS17-5). -->
    <UTooltip
      v-if="needsInputCount > 0"
      :text="`${needsInputCount} conversation${needsInputCount === 1 ? '' : 's'} waiting for your response`"
    >
      <button
        type="button"
        class="flex items-center gap-1.5 rounded px-1.5 text-warning hover:bg-warning/10 transition-colors cursor-pointer"
        aria-label="Conversations waiting for your response"
        @click="focusNeedsInput"
      >
        <span class="relative flex size-2 shrink-0">
          <span
            class="absolute inline-flex size-full rounded-full bg-warning opacity-75 animate-ping"
          />
          <span class="relative inline-flex size-2 rounded-full bg-warning" />
        </span>
        <span class="tabular-nums font-medium">{{ needsInputCount }} waiting</span>
      </button>
    </UTooltip>
    <WidgetHost />
  </div>

  <!-- Create Branch Modal -->
  <UModal
    v-model:open="showCreateModal"
    title="Create Branch"
    :dismissible="!isCreating"
  >
    <template #body>
      <div class="flex flex-col gap-2">
        <label class="type-item-title">Branch name</label>
        <UInput
          v-model="newBranchName"
          placeholder="feature/my-branch"
          :disabled="isCreating"
          @keydown.enter="confirmCreate"
        />
        <p
          v-if="createError"
          class="text-xs text-error"
        >
          {{ createError }}
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :disabled="isCreating"
          @click="showCreateModal = false"
        >
          Cancel
        </UButton>
        <UButton
          :loading="isCreating"
          @click="confirmCreate"
          >Create & Checkout</UButton
        >
      </div>
    </template>
  </UModal>

  <!-- Checkout Branch Modal -->
  <UModal
    v-model:open="showCheckoutModal"
    title="Checkout Branch"
    :dismissible="!isCheckingOut"
  >
    <template #body>
      <USelectMenu
        v-model="selectedBranch"
        :items="allBranches"
        placeholder="Select branch..."
        class="w-full"
      />
      <p
        v-if="checkoutError"
        class="mt-2 text-xs text-error"
      >
        {{ checkoutError }}
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :disabled="isCheckingOut"
          @click="showCheckoutModal = false"
        >
          Cancel
        </UButton>
        <UButton
          :loading="isCheckingOut"
          :disabled="!selectedBranch"
          @click="handleCheckout"
        >
          Checkout
        </UButton>
      </div>
    </template>
  </UModal>

  <!-- Dirty Check Modal -->
  <UModal
    v-model:open="showDirtyModal"
    title="Uncommitted Changes"
  >
    <template #body>
      <p class="text-sm text-muted">
        You have uncommitted changes. Continuing with checkout may cause conflicts. Do you want to
        proceed?
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          @click="abortCheckout"
          >Abort</UButton
        >
        <UButton
          color="warning"
          :loading="isCheckingOut"
          @click="proceedCheckout"
          >Continue</UButton
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { PANEL_METADATA } from '@shared/panels'
import WidgetHost from './WidgetHost.vue'

const gitStore = useGitStore()
const branch = computed(() => gitStore.branch)
const isDirty = computed(() => gitStore.isDirty)

// Global attention indicator for background conversations needing input.
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const needsInputCount = computed(() => chatStore.conversationsNeedingInput.length)
function focusNeedsInput(): void {
  const id = chatStore.conversationsNeedingInput[0]
  if (id) layoutStore.openConversationPanel(id)
}

function goToVersionControl(): void {
  const api = dockviewApi.value
  if (!api) return
  const existing = api.getPanel('git')
  if (existing) {
    existing.api.setActive()
  } else {
    const meta = PANEL_METADATA['git']
    if (meta) {
      api.addPanel({
        id: 'git',
        component: 'gitPanel',
        title: meta.title,
        tabComponent: 'panelTab'
      })
    }
  }
}

// --- Create Branch ---

const showCreateModal = ref(false)
const newBranchName = ref('')
const createError = ref('')
const isCreating = ref(false)

function openCreateModal(): void {
  newBranchName.value = ''
  createError.value = ''
  showCreateModal.value = true
}

function validateBranchName(name: string): string {
  if (!name.trim()) return 'Branch name cannot be empty.'
  if (/\s/.test(name)) return 'Branch name cannot contain spaces.'
  return ''
}

async function confirmCreate(): Promise<void> {
  const error = validateBranchName(newBranchName.value)
  if (error) {
    createError.value = error
    return
  }
  createError.value = ''
  isCreating.value = true
  try {
    await window.api.gitCreateBranch(newBranchName.value, true)
    showCreateModal.value = false
  } catch (e) {
    createError.value = e instanceof Error ? e.message : 'Failed to create branch.'
  } finally {
    isCreating.value = false
  }
}

// --- Checkout Branch ---

const showCheckoutModal = ref(false)
const allBranches = ref<string[]>([])
const selectedBranch = ref<string | undefined>(undefined)
const isCheckingOut = ref(false)
const checkoutError = ref('')

const showDirtyModal = ref(false)
const pendingBranch = ref<string | null>(null)

async function openCheckoutModal(): Promise<void> {
  selectedBranch.value = branch.value ?? undefined
  checkoutError.value = ''
  allBranches.value = []
  showCheckoutModal.value = true
  try {
    const { local, remote } = await window.api.gitBranches()
    allBranches.value = [...new Set([...local, ...remote])]
  } catch {
    // keep empty list; user sees the modal without branches
  }
}

async function handleCheckout(): Promise<void> {
  if (!selectedBranch.value || selectedBranch.value === branch.value) {
    showCheckoutModal.value = false
    return
  }
  if (isDirty.value) {
    pendingBranch.value = selectedBranch.value
    showCheckoutModal.value = false
    showDirtyModal.value = true
    return
  }
  await performCheckout(selectedBranch.value)
}

function abortCheckout(): void {
  pendingBranch.value = null
  showDirtyModal.value = false
}

async function proceedCheckout(): Promise<void> {
  if (!pendingBranch.value) return
  await performCheckout(pendingBranch.value)
  showDirtyModal.value = false
}

async function performCheckout(name: string): Promise<void> {
  isCheckingOut.value = true
  checkoutError.value = ''
  try {
    await window.api.gitCheckoutBranch(name)
    showCheckoutModal.value = false
  } catch (e) {
    checkoutError.value = e instanceof Error ? e.message : 'Checkout failed.'
    showCheckoutModal.value = true
  } finally {
    isCheckingOut.value = false
    pendingBranch.value = null
  }
}
</script>
