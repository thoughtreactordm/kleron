<template>
  <div>
    <PickerSectionLabel>Branches</PickerSectionLabel>
    <div class="px-2 pb-1">
      <UInput
        v-model="branchFilter"
        icon="i-lucide-search"
        placeholder="Filter branches…"
        size="xs"
        :ui="{ root: 'w-full' }"
      />
    </div>
    <div
      v-if="filteredBranches.length === 0"
      class="px-3 py-1 text-xs text-muted"
    >
      No branches match.
    </div>
    <button
      v-for="b in filteredBranches"
      :key="b"
      type="button"
      class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left hover:bg-elevated cursor-pointer"
      :disabled="busy"
      @click="onSelectBranch(b)"
    >
      <UIcon
        :name="b === branch ? 'i-lucide-check' : 'i-lucide-git-branch'"
        class="size-4 shrink-0"
        :class="b === branch ? 'text-primary' : 'text-muted'"
      />
      <span class="truncate">{{ b }}</span>
    </button>

    <!-- Inline create branch -->
    <div
      v-if="creatingBranch"
      class="flex items-center gap-2 px-3 py-1.5"
    >
      <UIcon
        name="i-lucide-git-branch-plus"
        class="size-4 shrink-0 text-muted"
      />
      <input
        ref="createBranchInputRef"
        v-model="newBranchName"
        class="flex-1 min-w-0 bg-transparent outline-none border-b border-primary/50 text-sm"
        placeholder="new-branch-name…"
        @keydown.enter.prevent="confirmCreateBranch"
        @keydown.escape.prevent="cancelCreateBranch"
        @blur="cancelCreateBranch"
      />
    </div>
    <button
      v-else
      type="button"
      class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left text-muted hover:bg-elevated hover:text-default cursor-pointer"
      @click="startCreateBranch"
    >
      <UIcon
        name="i-lucide-plus"
        class="size-4 shrink-0"
      />
      Create branch…
    </button>
    <p
      v-if="branchError"
      class="px-3 py-1 text-xs text-error"
    >
      {{ branchError }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import { useSettingsStore } from '@renderer/stores/settings'
import PickerSectionLabel from '../PickerSectionLabel.vue'
import DirtyCheckoutDialog from './DirtyCheckoutDialog.vue'

/**
 * Branch switcher shared by the top-bar Project Picker and the Git panel's
 * mini-picker. Reads the global git store, so both controls always reflect —
 * and drive — the one active branch. Emits `close` so the host can dismiss its
 * popover once an action lands.
 */
const props = defineProps<{
  /** Host popover open state; a fresh open resets the filter and create input. */
  active?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const gitStore = useGitStore()
const toast = useToast()
const overlay = useOverlay()

const branch = computed(() => gitStore.branch)
const isDirty = computed(() => gitStore.isDirty)

const branchFilter = ref('')
const filteredBranches = computed(() => {
  const q = branchFilter.value.trim().toLowerCase()
  const list = gitStore.branches.local
  if (!q) return list
  return list.filter((b) => b.toLowerCase().includes(q))
})

const busy = ref(false)
const branchError = ref('')

// --- Create branch ---

const creatingBranch = ref(false)
const newBranchName = ref('')
const createBranchInputRef = ref<HTMLInputElement | null>(null)
let createBranchCancelled = false

function startCreateBranch(): void {
  creatingBranch.value = true
  newBranchName.value = ''
  branchError.value = ''
  createBranchCancelled = false
  nextTick(() => createBranchInputRef.value?.focus())
}

function cancelCreateBranch(): void {
  if (createBranchCancelled) return
  createBranchCancelled = true
  creatingBranch.value = false
  newBranchName.value = ''
}

async function confirmCreateBranch(): Promise<void> {
  const name = newBranchName.value.trim()
  if (!name) return
  if (/\s/.test(name)) {
    branchError.value = 'Branch name cannot contain spaces.'
    return
  }
  createBranchCancelled = true // suppress the blur handler that fires on unmount
  busy.value = true
  branchError.value = ''
  try {
    await window.api.gitCreateBranch(name, true)
    creatingBranch.value = false
    newBranchName.value = ''
    emit('close')
  } catch (e) {
    branchError.value = e instanceof Error ? e.message : 'Failed to create branch.'
    createBranchCancelled = false
  } finally {
    busy.value = false
  }
}

// --- Checkout ---

async function onSelectBranch(name: string): Promise<void> {
  if (name === branch.value) {
    emit('close')
    return
  }
  if (isDirty.value && useSettingsStore().get('general.confirmBeforeCheckout')) {
    // Closing the host popover unmounts this section, so the confirm runs as an
    // app-level overlay and the checkout continues from this closure.
    emit('close')
    const proceed = await overlay
      .create(DirtyCheckoutDialog, { destroyOnClose: true, props: { branchName: name } })
      .open()
    if (proceed) await performCheckout(name)
    return
  }
  await performCheckout(name)
}

async function performCheckout(name: string): Promise<void> {
  busy.value = true
  branchError.value = ''
  try {
    await window.api.gitCheckoutBranch(name)
    emit('close')
  } catch (e) {
    toast.add({
      title: 'Checkout failed',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  } finally {
    busy.value = false
  }
}

// Reset transient UI each time the host popover reopens.
watch(
  () => props.active,
  (open) => {
    if (!open) return
    branchFilter.value = ''
    creatingBranch.value = false
    branchError.value = ''
  }
)
</script>
