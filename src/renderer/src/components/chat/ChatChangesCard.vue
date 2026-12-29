<template>
  <div
    v-if="worktree && files.length > 0"
    class="fx-card mb-2 overflow-hidden rounded-md border border-default bg-elevated/50"
  >
    <div class="flex items-center justify-between gap-2 px-3 py-2">
      <UButton
        :icon="expanded ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
        color="neutral"
        variant="ghost"
        size="xs"
        class="min-w-0"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <UIcon
          name="i-tabler-git-branch"
          class="size-4 shrink-0 text-primary"
        />
        <span class="type-item-title truncate text-highlighted">{{ summary }}</span>
        <span class="font-mono text-xs text-success">+{{ totalAdditions }}</span>
        <span class="font-mono text-xs text-error">&minus;{{ totalDeletions }}</span>
      </UButton>
      <div class="flex shrink-0 items-center gap-1">
        <UPopover v-model:open="confirmDiscardOpen">
          <UButton
            label="Discard"
            icon="i-tabler-trash"
            color="neutral"
            variant="ghost"
            size="xs"
            :disabled="busy || streaming"
          />
          <template #content>
            <div class="flex max-w-64 flex-col gap-2 p-3 text-sm">
              <p>
                Discard all {{ files.length }} changed file{{ files.length === 1 ? '' : 's' }}? This
                can't be undone.
              </p>
              <div class="flex justify-end gap-2">
                <UButton
                  label="Cancel"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  @click="confirmDiscardOpen = false"
                />
                <UButton
                  label="Discard"
                  color="error"
                  size="xs"
                  @click="discard"
                />
              </div>
            </div>
          </template>
        </UPopover>
        <UTooltip
          :text="streaming ? 'Wait for the agent to finish this turn' : 'Stage in your project'"
        >
          <UButton
            label="Apply"
            icon="i-tabler-check"
            size="xs"
            :loading="busy"
            :disabled="streaming"
            @click="apply"
          />
        </UTooltip>
      </div>
    </div>

    <UAlert
      v-if="refusal"
      color="warning"
      variant="subtle"
      icon="i-tabler-alert-triangle"
      :title="REFUSAL_TITLE[refusal.reason]"
      :description="
        refusal.reason === 'unfinished'
          ? `Nothing was applied. ${refusal.error}`
          : `${refusal.files.join(', ')}. Nothing was applied.`
      "
      :actions="[
        {
          label: 'Keep in worktree',
          color: 'neutral',
          variant: 'outline',
          onClick: () => {
            refusal = null
          }
        },
        {
          label: 'Discard',
          color: 'error',
          variant: 'soft',
          onClick: () => {
            confirmDiscardOpen = true
          }
        }
      ]"
      class="rounded-none border-t border-default"
    />

    <ul
      v-if="expanded"
      class="max-h-96 overflow-y-auto border-t border-default"
    >
      <li
        v-for="file in files"
        :key="file.path"
        class="border-b border-default last:border-b-0"
      >
        <div class="flex items-center gap-2 px-3 py-1">
          <UButton
            :icon="openFiles.has(file.path) ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
            color="neutral"
            variant="ghost"
            size="xs"
            class="min-w-0 flex-1"
            @click="toggleFile(file.path)"
          >
            <UBadge
              :label="file.status"
              :color="STATUS_COLOR[file.status]"
              variant="subtle"
              size="sm"
            />
            <span class="truncate font-mono text-xs">{{ file.path }}</span>
          </UButton>
          <span class="font-mono text-xs text-success">+{{ file.additions }}</span>
          <span class="font-mono text-xs text-error">&minus;{{ file.deletions }}</span>
          <UButton
            v-if="editorAvailable"
            icon="i-tabler-columns-2"
            label="Diff"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="openInEditor(file)"
          />
        </div>
        <div
          v-if="openFiles.has(file.path)"
          class="max-h-72 overflow-auto"
        >
          <CodePreview
            :code="stripDiffHeaders(file.patch) || 'Binary file'"
            language="diff"
            :show-line-numbers="false"
          />
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useChatRoutingStore } from '@renderer/stores/chat/routing'
import { useLayoutStore } from '@renderer/stores/layout'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { notifyStaged } from '@renderer/composables/useLeaveChatGate'
import { notifyError } from '@renderer/utils/notifyError'
import { reconstructFromPatch, stripDiffHeaders } from '@renderer/utils/patch'
import type { WorktreeApplyResult, WorktreeFileChange } from '@shared/worktree'
import CodePreview from '../shared/CodePreview.vue'

/**
 * The chat's single action surface for its worktree's accumulated changes, pinned above the
 * composer while there is anything to land. Apply stages them in the project; Discard drops them.
 * The end-of-turn diff cards in the thread stay as history.
 */
const props = defineProps<{
  conversationId: string
  /** The chat's turn is running; applying mid-turn would race the agent's writes. */
  streaming: boolean
}>()

const STATUS_COLOR = {
  A: 'success',
  M: 'info',
  D: 'error',
  T: 'neutral'
} as const

const REFUSAL_TITLE = {
  conflict: 'These changes conflict with your project',
  'dirty-overlap': 'Your project has uncommitted changes to the same files',
  unfinished: 'The worktree is not ready to apply'
} as const

const worktrees = useWorktreesStore()
const routing = useChatRoutingStore()
const layoutStore = useLayoutStore()
const editorPanel = useEditorPanel()

const expanded = ref(false)
const openFiles = reactive(new Set<string>())
const busy = ref(false)
const confirmDiscardOpen = ref(false)
const refusal = ref<Extract<WorktreeApplyResult, { ok: false }> | null>(null)

const worktree = computed(() => worktrees.forConversation(props.conversationId))
const files = computed(() => worktrees.changesForConversation(props.conversationId))
const totalAdditions = computed(() => files.value.reduce((n, f) => n + f.additions, 0))
const totalDeletions = computed(() => files.value.reduce((n, f) => n + f.deletions, 0))
const summary = computed(
  () => `${files.value.length} file${files.value.length === 1 ? '' : 's'} changed`
)
// Lite hides the Editor panel; the inline previews above work without it.
const editorAvailable = computed(() => layoutStore.isPanelAvailable('editor'))

function refresh(): void {
  void worktrees.refreshConversationChanges(props.conversationId)
}

// Reload when the chat changes, and whenever a turn ends: that's when the
// agent's edits for the turn are complete. A turn that stops to wait on background work reloads
// again once it is over, because a worktree that is gone is only let go then.
watch(
  () => props.conversationId,
  () => {
    refusal.value = null
    openFiles.clear()
    refresh()
  },
  { immediate: true }
)
watch([() => props.streaming, () => routing.isTurnRunning(props.conversationId)], (now, before) => {
  if (now.some((open, i) => before[i] && !open)) refresh()
})

function toggleFile(path: string): void {
  if (openFiles.has(path)) openFiles.delete(path)
  else openFiles.add(path)
}

async function apply(): Promise<void> {
  busy.value = true
  refusal.value = null
  try {
    const result = await worktrees.applyForConversation(props.conversationId)
    if (result.ok) notifyStaged(result.kept)
    else refusal.value = result
  } catch (err) {
    notifyError({ title: "Couldn't apply changes", error: err })
  } finally {
    busy.value = false
  }
}

async function discard(): Promise<void> {
  confirmDiscardOpen.value = false
  busy.value = true
  try {
    await worktrees.discardForConversation(props.conversationId)
    refusal.value = null
    useToast().add({ title: 'Changes discarded', color: 'neutral', icon: 'i-tabler-trash' })
  } catch (err) {
    notifyError({ title: "Couldn't discard changes", error: err })
  } finally {
    busy.value = false
  }
}

/**
 * Read-only: the pair is rebuilt from the patch and holds only the changed
 * hunks, so there's nothing safe to apply back to the file.
 */
function openInEditor(file: WorktreeFileChange): void {
  if (!worktree.value) return
  const absPath = `${worktree.value.path.replace(/\\/g, '/')}/${file.path}`
  const { original, modified } = reconstructFromPatch(file.patch)
  editorPanel.openDiff(absPath, original, modified, { readOnly: true, applyPath: null })
}
</script>
