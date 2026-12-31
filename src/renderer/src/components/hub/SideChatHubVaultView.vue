<template>
  <div
    class="flex h-full min-h-0 flex-col bg-default"
    data-side-chat-vault
    @dragover="onVaultDragOver"
    @dragleave="onDragLeave"
    @drop="void onDrop($event)"
  >
    <!-- Header -->
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-default px-3 py-2">
      <div class="flex items-center gap-1.5 min-w-0">
        <UButton
          v-if="inlineViewer.item.value"
          icon="i-tabler-arrow-left"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Back to Hub Vault"
          data-vault-back
          @click="closeInlinePreview"
        />
        <UIcon
          v-else
          name="i-tabler-archive"
          class="size-4 shrink-0 text-muted"
        />
        <span class="type-item-title truncate text-highlighted">
          {{ inlineViewer.item.value ? inlineViewer.title.value : 'Hub Vault' }}
        </span>
        <UBadge
          v-if="inlineViewer.item.value"
          :label="kindBadge(inlineViewer.item.value.kind)"
          color="neutral"
          variant="soft"
          size="xs"
          class="shrink-0"
        />
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <template v-if="inlineViewer.item.value">
          <UTooltip
            v-if="spacesStrip.atHub.value"
            text="Open large preview"
          >
            <UButton
              icon="i-tabler-arrows-maximize"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Open large preview"
              data-vault-large-preview
              @click="expandInlineToModal"
            />
          </UTooltip>
          <UTooltip
            v-else-if="canOpenInlineInSpacePanel"
            text="Open in panel"
          >
            <UButton
              icon="i-tabler-arrow-up-right"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Open in panel"
              data-vault-open-in-panel
              @click="void openInlineInSpacePanel()"
            />
          </UTooltip>
          <UTooltip :text="pinActionLabel">
            <UButton
              icon="i-tabler-pin"
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="pinActionLabel"
              data-vault-preview-pin
              @click="void pinItem(inlineViewer.item.value)"
            />
          </UTooltip>
          <UTooltip
            v-if="inlineViewer.item.value.kind === 'wiki' && !inlineViewer.editingWiki.value"
            text="Edit note"
          >
            <UButton
              icon="i-tabler-pencil"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Edit note"
              data-vault-edit-wiki
              @click="inlineViewer.startEditingWiki()"
            />
          </UTooltip>
          <UTooltip
            v-if="inlineViewer.item.value.kind === 'file'"
            text="Open in default app"
          >
            <UButton
              icon="i-tabler-external-link"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Open file in default app"
              @click="void openFileExternal(inlineViewer.item.value.id)"
            />
          </UTooltip>
          <UTooltip text="Delete from Hub Vault">
            <UButton
              icon="i-tabler-trash"
              color="error"
              variant="ghost"
              size="xs"
              aria-label="Delete item"
              @click="void deleteItem(inlineViewer.item.value.kind, inlineViewer.item.value.id)"
            />
          </UTooltip>
        </template>
        <template v-else>
          <UTooltip text="New Hub note">
            <UButton
              icon="i-tabler-note"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="New Hub note"
              data-vault-new-note
              @click="creatingNote = !creatingNote"
            />
          </UTooltip>
          <UTooltip text="Add files to Hub Vault">
            <UButton
              icon="i-tabler-upload"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Add files to Hub Vault"
              data-vault-import-files
              @click="void importFiles()"
            />
          </UTooltip>
          <UTooltip text="Open ~/.kleron/hub folder">
            <UButton
              icon="i-tabler-folder-open"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Open Hub Vault folder"
              @click="void openFolder()"
            />
          </UTooltip>
        </template>
        <UButton
          icon="i-tabler-x"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Close Hub Vault"
          @click="closeVault"
        />
      </div>
    </div>

    <!-- Drop overlay -->
    <div
      v-if="dragging"
      class="mx-3 mt-2 rounded-lg border border-dashed border-primary bg-primary/10 px-3 py-2 text-center text-xs font-medium text-primary"
    >
      Drop files to add them to ~/.kleron/hub/files
    </div>

    <!-- Shared preview body rendered either inline in the sidebar or inside the Hub UModal,
         each backed by its own independent VaultPreviewState so modal opens never hijack the
         sidechat list or leak a previously viewed item. -->
    <DefinePreviewBody v-slot="{ viewer, large }">
      <div
        v-if="viewer.loading.value"
        class="flex flex-1 items-center justify-center p-6 text-muted"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-5 animate-spin motion-reduce:animate-none"
        />
      </div>

      <!-- Wiki / Note preview or inline editor -->
      <template v-else-if="viewer.item.value?.kind === 'wiki'">
        <div
          v-if="!viewer.wiki.value"
          class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted"
        >
          <UIcon
            name="i-tabler-file-off"
            class="size-7"
          />
          <p class="text-sm">This Hub note could not be found.</p>
        </div>
        <div
          v-else-if="viewer.editingWiki.value"
          class="flex min-h-0 flex-1 flex-col gap-2"
          :class="large ? 'p-5' : 'p-3'"
        >
          <UInput
            v-model="viewer.editWikiTitle.value"
            :size="large ? 'md' : 'sm'"
            placeholder="Note title"
          />
          <UTextarea
            v-model="viewer.editWikiBody.value"
            :rows="large ? 22 : 14"
            placeholder="Write markdown notes…"
            class="flex-1 min-h-0"
            :ui="{ base: 'h-full font-mono text-xs resize-none' }"
          />
          <div class="flex items-center justify-end gap-1.5">
            <UButton
              label="Cancel"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="viewer.editingWiki.value = false"
            />
            <UButton
              label="Save"
              color="primary"
              variant="solid"
              size="xs"
              :loading="viewer.savingWiki.value"
              data-vault-save-wiki
              @click="void viewer.saveWikiEdit()"
            />
          </div>
        </div>
        <div
          v-else
          class="min-h-0 flex-1 overflow-y-auto"
          :class="large && 'px-6 py-5'"
          data-vault-preview-wiki
        >
          <MarkdownViewer
            :content="viewer.wiki.value.body || '_Empty note._'"
            :compact="!large"
          />
        </div>
      </template>

      <!-- Artifact preview -->
      <template v-else-if="viewer.item.value?.kind === 'artifact'">
        <div
          v-if="!viewer.artifact.value"
          class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted"
        >
          <UIcon
            name="i-tabler-file-off"
            class="size-7"
          />
          <p class="text-sm">This Hub artifact could not be found.</p>
        </div>
        <div
          v-else-if="viewer.artifact.value.type === 'markdown'"
          class="min-h-0 flex-1 overflow-y-auto"
          :class="large && 'px-6 py-5'"
          data-vault-preview-artifact-markdown
        >
          <MarkdownViewer
            :content="viewer.artifact.value.content"
            :compact="!large"
          />
        </div>
        <div
          v-else-if="viewer.artifact.value.type === 'svg'"
          class="flex min-h-64 flex-1 flex-col overflow-hidden"
          data-vault-preview-artifact-svg
        >
          <ArtifactSvgView :source="viewer.artifact.value.content" />
        </div>
        <div
          v-else-if="viewer.artifact.value.type === 'mermaid'"
          class="flex min-h-64 flex-1 flex-col overflow-hidden"
          data-vault-preview-artifact-mermaid
        >
          <ArtifactMermaidView :source="viewer.artifact.value.content" />
        </div>
        <!-- Served over kleron-artifact:// rather than srcdoc so the artifact doesn't inherit
             the renderer's `script-src 'self'` CSP and inline JS executes cleanly while sandboxed. -->
        <iframe
          v-else-if="viewer.artifact.value.type === 'html'"
          :src="artifactUrl(viewer.item.value.id, viewer.artifact.value.version)"
          sandbox="allow-scripts allow-forms"
          class="min-h-64 flex-1 w-full border-0 bg-default"
          :title="viewer.title.value"
          data-vault-preview-artifact-html
        />
        <pre
          v-else
          class="min-h-0 flex-1 overflow-auto font-mono text-default whitespace-pre-wrap"
          :class="large ? 'p-5 text-sm' : 'p-3 text-xs'"
          >{{ viewer.artifact.value.content }}</pre>
      </template>

      <!-- Loose file preview -->
      <template v-else-if="viewer.item.value?.kind === 'file'">
        <div
          v-if="!viewer.file.value"
          class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted"
        >
          <UIcon
            name="i-tabler-file-off"
            class="size-7"
          />
          <p class="text-sm">This file could not be found.</p>
        </div>
        <div
          v-else-if="viewer.file.value.dataUrl"
          class="flex flex-1 items-center justify-center overflow-auto"
          :class="large ? 'p-6' : 'p-4'"
        >
          <img
            :src="viewer.file.value.dataUrl"
            :alt="viewer.file.value.name"
            class="max-h-full max-w-full rounded-lg border border-default object-contain"
          />
        </div>
        <div
          v-else-if="viewer.file.value.binary"
          class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <UIcon
            name="i-tabler-file"
            class="size-8 text-muted"
          />
          <div class="space-y-1">
            <p class="type-item-title text-highlighted">{{ viewer.file.value.name }}</p>
            <p class="text-xs text-muted">
              {{ formatBytes(viewer.file.value.size) }} · Binary file
            </p>
          </div>
          <UButton
            label="Open in default app"
            icon="i-tabler-external-link"
            color="neutral"
            variant="soft"
            size="xs"
            @click="void openFileExternal(viewer.file.value.relPath)"
          />
        </div>
        <div
          v-else-if="viewer.file.value.name.toLowerCase().endsWith('.md')"
          class="min-h-0 flex-1 overflow-y-auto"
          :class="large && 'px-6 py-5'"
        >
          <MarkdownViewer
            :content="viewer.file.value.content ?? ''"
            :compact="!large"
          />
        </div>
        <div
          v-else
          class="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div
            v-if="viewer.file.value.truncated"
            class="border-b border-default bg-elevated/40 px-3 py-1 type-micro text-muted"
          >
            Preview truncated to first 512 KB ({{ formatBytes(viewer.file.value.size) }} total).
          </div>
          <pre
            class="min-h-0 flex-1 overflow-auto font-mono text-default whitespace-pre-wrap break-words"
            :class="large ? 'p-5 text-sm' : 'p-3 text-xs'"
            >{{ viewer.file.value.content }}</pre>
        </div>
      </template>
    </DefinePreviewBody>

    <!-- Preview mode -->
    <template v-if="inlineViewer.item.value">
      <ReusePreviewBody
        :viewer="inlineViewer"
        :large="false"
      />
    </template>

    <!-- List mode -->
    <template v-else>
      <!-- Inline quick note creator -->
      <div
        v-if="creatingNote"
        class="flex flex-col gap-2 border-b border-default bg-elevated/30 p-3"
        data-vault-new-note-form
      >
        <UInput
          v-model="newNoteTitle"
          size="xs"
          placeholder="Note title…"
          autofocus
          @keydown.enter.prevent="void submitNewNote()"
        />
        <UTextarea
          v-model="newNoteBody"
          :rows="3"
          size="xs"
          placeholder="Optional initial markdown…"
        />
        <div class="flex items-center justify-end gap-1.5">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="creatingNote = false"
          />
          <UButton
            label="Create note"
            color="primary"
            variant="solid"
            size="xs"
            :disabled="!newNoteTitle.trim()"
            :loading="savingWiki"
            @click="void submitNewNote()"
          />
        </div>
      </div>

      <!-- Search + filter pills -->
      <div class="flex shrink-0 flex-col gap-2 border-b border-default px-3 py-2">
        <UInput
          v-model="search"
          icon="i-tabler-search"
          size="xs"
          placeholder="Filter Hub files, notes, artifacts…"
        />
        <div class="flex flex-wrap items-center gap-1">
          <UButton
            v-for="pill in FILTER_TABS"
            :key="pill.id"
            :label="pill.label"
            :color="activeTab === pill.id ? 'primary' : 'neutral'"
            :variant="activeTab === pill.id ? 'soft' : 'ghost'"
            size="xs"
            @click="activeTab = pill.id"
          />
        </div>
      </div>

      <!-- Items list -->
      <div class="min-h-0 flex-1 overflow-y-auto p-2">
        <div
          v-if="hubVault.loading.value && !hubVault.loaded.value"
          class="flex items-center justify-center py-10 text-muted"
        >
          <UIcon
            name="i-tabler-loader-2"
            class="size-5 animate-spin motion-reduce:animate-none"
          />
        </div>

        <ul
          v-else-if="filteredRows.length > 0"
          class="flex flex-col gap-1"
        >
          <li
            v-for="row in filteredRows"
            :key="`${row.kind}:${row.id}`"
            draggable="true"
            :data-vault-row="`${row.kind}:${row.id}`"
            class="group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-elevated/60 cursor-grab active:cursor-grabbing"
            @dragstart="onRowDragStart($event, row)"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
              @click="void onRowClick(row)"
            >
              <img
                v-if="row.thumbnailUrl"
                :src="row.thumbnailUrl"
                :alt="row.title"
                class="size-8 shrink-0 rounded-md object-cover ring-1 ring-default/70 bg-elevated"
                draggable="false"
              />
              <span
                v-else
                class="flex size-8 shrink-0 items-center justify-center rounded-md ring-1 ring-default/50"
                :class="row.iconTone"
                aria-hidden="true"
              >
                <UIcon
                  :name="row.icon"
                  class="size-4"
                />
              </span>
              <div class="min-w-0 flex-1">
                <div class="truncate text-xs font-medium text-highlighted">{{ row.title }}</div>
                <div class="truncate type-micro text-dimmed">{{ row.subtitle }}</div>
              </div>
            </button>

            <div
              class="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
            >
              <UTooltip
                v-if="spacesStrip.atHub.value"
                text="Open large preview"
              >
                <UButton
                  icon="i-tabler-arrows-maximize"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  aria-label="Open large preview"
                  data-vault-row-large-preview
                  @click.stop="openLargePreview(row.kind, row.id)"
                />
              </UTooltip>
              <UTooltip :text="pinActionLabel">
                <UButton
                  icon="i-tabler-pin"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  :aria-label="pinActionLabel"
                  @click.stop="void pinRow(row)"
                />
              </UTooltip>
              <UTooltip text="Delete">
                <UButton
                  icon="i-tabler-trash"
                  color="error"
                  variant="ghost"
                  size="xs"
                  aria-label="Delete item"
                  @click.stop="void deleteRow(row)"
                />
              </UTooltip>
            </div>
          </li>
        </ul>

        <div
          v-else
          class="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center"
        >
          <UIcon
            name="i-tabler-archive"
            class="size-7 text-dimmed"
          />
          <div class="space-y-1">
            <p class="text-xs font-medium text-highlighted">
              {{ search.trim() ? 'No matching items' : 'Hub Vault is empty' }}
            </p>
            <p class="type-micro text-muted">
              Global notes, artifacts, and loose files live in
              <span class="font-mono">~/.kleron/hub/</span> so Hub chats stay scoped.
            </p>
          </div>
          <div
            v-if="!search.trim()"
            class="flex flex-wrap items-center justify-center gap-1.5"
          >
            <UButton
              label="New note"
              icon="i-tabler-note"
              color="neutral"
              variant="soft"
              size="xs"
              @click="creatingNote = true"
            />
            <UButton
              label="Add files"
              icon="i-tabler-upload"
              color="neutral"
              variant="soft"
              size="xs"
              @click="void importFiles()"
            />
          </div>
        </div>
      </div>
    </template>

    <!-- Large modal preview inside the Hub -->
    <UModal
      v-if="spacesStrip.atHub.value"
      v-model:open="largePreviewOpen"
      :ui="{
        content:
          'w-[min(92vw,72rem)] max-w-[min(92vw,72rem)] h-[min(86vh,54rem)] flex flex-col overflow-hidden',
        header: 'shrink-0 px-4 py-3',
        body: 'flex min-h-0 flex-1 flex-col overflow-hidden p-0 sm:p-0'
      }"
    >
      <template #title>
        <div
          class="flex min-w-0 items-center gap-2 pe-2"
          data-vault-large-preview-modal
        >
          <span class="truncate text-highlighted">{{ modalViewer.title.value }}</span>
          <UBadge
            v-if="modalViewer.item.value"
            :label="kindBadge(modalViewer.item.value.kind)"
            color="neutral"
            variant="soft"
            size="xs"
            class="shrink-0"
          />
        </div>
      </template>

      <template #actions>
        <div
          v-if="modalViewer.item.value"
          class="flex shrink-0 items-center gap-1"
        >
          <UTooltip :text="pinActionLabel">
            <UButton
              icon="i-tabler-pin"
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="pinActionLabel"
              @click="void pinItem(modalViewer.item.value)"
            />
          </UTooltip>
          <UTooltip
            v-if="modalViewer.item.value.kind === 'wiki' && !modalViewer.editingWiki.value"
            text="Edit note"
          >
            <UButton
              icon="i-tabler-pencil"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Edit note"
              @click="modalViewer.startEditingWiki()"
            />
          </UTooltip>
          <UTooltip
            v-if="modalViewer.item.value.kind === 'file'"
            text="Open in default app"
          >
            <UButton
              icon="i-tabler-external-link"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Open file in default app"
              @click="void openFileExternal(modalViewer.item.value.id)"
            />
          </UTooltip>
          <UTooltip text="Delete from Hub Vault">
            <UButton
              icon="i-tabler-trash"
              color="error"
              variant="ghost"
              size="xs"
              aria-label="Delete item"
              @click="void deleteItem(modalViewer.item.value.kind, modalViewer.item.value.id)"
            />
          </UTooltip>
        </div>
      </template>

      <template #body>
        <ReusePreviewBody
          :key="
            modalViewer.item.value
              ? `${modalViewer.item.value.kind}:${modalViewer.item.value.id}`
              : 'empty'
          "
          :viewer="modalViewer"
          :large="true"
        />
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch, type ComputedRef, type Ref } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import { artifactUrl, type ArtifactVersionContent } from '@shared/artifacts'
import type { HubVaultFileContent, HubVaultItemKind } from '@shared/hubVault'
import type { WikiDoc } from '@shared/wiki'
import { errorMessage } from '@shared/errorStrategy'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import ArtifactMermaidView from '@renderer/components/panels/artifacts/ArtifactMermaidView.vue'
import ArtifactSvgView from '@renderer/components/panels/artifacts/ArtifactSvgView.vue'
import { useHubSideChat, type SideChatVaultTab } from '@renderer/composables/useHubSideChat'
import {
  HUB_VAULT_DRAG_MIME,
  serializeHubVaultDragPayload,
  useHubVault,
  vaultArtifactIcon,
  vaultFileIcon
} from '@renderer/composables/useHubVault'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  tab?: SideChatVaultTab
  itemKind?: HubVaultItemKind
  itemId?: string
  /** Rendered inside the Space Strip's joined tab popover instead of HubSideChat. */
  embeddedPopover?: boolean
}>()

const emit = defineEmits<{ close: [] }>()

const FILTER_TABS: readonly { id: SideChatVaultTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'files', label: 'Files' },
  { id: 'wiki', label: 'Notes' },
  { id: 'artifacts', label: 'Artifacts' }
]

const sideChat = useHubSideChat()
const spacesStrip = useSpacesStrip()
const hubVault = useHubVault()
const chatStore = useChatStore()
const toast = useToast()

const pinTargetConvId = computed(() =>
  spacesStrip.atHub.value
    ? chatStore.hubConversationId
    : (chatStore.currentConversationId ?? chatStore.hubConversationId)
)
const pinTargetName = computed(() => (spacesStrip.atHub.value ? 'Hub chat' : 'active chat'))
const pinActionLabel = computed(() => `Pin to ${pinTargetName.value}`)

function closeVault(): void {
  if (props.embeddedPopover) emit('close')
  else sideChat.close()
}

const activeTab = ref<SideChatVaultTab>(props.tab ?? 'all')
const search = ref('')
const dragging = ref(false)
const creatingNote = ref(false)
const newNoteTitle = ref('')
const newNoteBody = ref('')
const savingWiki = ref(false)

interface VaultItemRef {
  kind: HubVaultItemKind
  id: string
}

interface VaultPreviewState {
  item: Ref<VaultItemRef | null>
  loading: Ref<boolean>
  file: Ref<HubVaultFileContent | null>
  wiki: Ref<WikiDoc | null>
  artifact: Ref<ArtifactVersionContent | null>
  editingWiki: Ref<boolean>
  editWikiTitle: Ref<string>
  editWikiBody: Ref<string>
  savingWiki: Ref<boolean>
  title: ComputedRef<string>
  open: (kind: HubVaultItemKind, id: string) => void
  clear: () => void
  startEditingWiki: () => void
  saveWikiEdit: () => Promise<void>
}

function createVaultPreviewState(): VaultPreviewState {
  const item = ref<VaultItemRef | null>(null)
  const loading = ref(false)
  const file = ref<HubVaultFileContent | null>(null)
  const wiki = ref<WikiDoc | null>(null)
  const artifact = ref<ArtifactVersionContent | null>(null)
  const editingWiki = ref(false)
  const editWikiTitle = ref('')
  const editWikiBody = ref('')
  const savingWiki = ref(false)
  let seq = 0

  const title = computed(() => {
    if (!item.value) return ''
    if (item.value.kind === 'wiki') return wiki.value?.title || item.value.id
    if (item.value.kind === 'artifact') {
      const meta = hubVault.artifacts.value.find((a) => a.id === item.value?.id)
      return meta?.title || item.value.id
    }
    return file.value?.name || item.value.id
  })

  function clear(): void {
    seq++
    item.value = null
    loading.value = false
    file.value = null
    wiki.value = null
    artifact.value = null
    editingWiki.value = false
  }

  async function load(): Promise<void> {
    const run = ++seq
    const current = item.value
    file.value = null
    wiki.value = null
    artifact.value = null
    editingWiki.value = false
    if (!current) {
      loading.value = false
      return
    }

    loading.value = true
    try {
      if (current.kind === 'file') {
        const result = await window.api.hubVaultReadFile(current.id)
        if (run === seq) file.value = result
      } else if (current.kind === 'wiki') {
        const result = await window.api.hubVaultReadWiki(current.id)
        if (run === seq) wiki.value = result
      } else {
        const result = await window.api.hubVaultReadArtifact(current.id, 'latest')
        if (run === seq) artifact.value = result
      }
    } catch (err) {
      if (run === seq) notifyError({ title: "Couldn't open Hub Vault item", error: err })
    } finally {
      if (run === seq) loading.value = false
    }
  }

  function open(kind: HubVaultItemKind, id: string): void {
    item.value = { kind, id }
    void load()
  }

  function startEditingWiki(): void {
    if (!wiki.value) return
    editWikiTitle.value = wiki.value.title
    editWikiBody.value = wiki.value.body
    editingWiki.value = true
  }

  async function saveWikiEdit(): Promise<void> {
    if (!wiki.value) return
    savingWiki.value = true
    try {
      wiki.value = await window.api.hubVaultUpdateWiki(wiki.value.name, {
        title: editWikiTitle.value.trim() || wiki.value.title,
        body: editWikiBody.value
      })
      editingWiki.value = false
      await hubVault.refresh()
    } catch (err) {
      notifyError({ title: "Couldn't save Hub note", error: err })
    } finally {
      savingWiki.value = false
    }
  }

  return {
    item,
    loading,
    file,
    wiki,
    artifact,
    editingWiki,
    editWikiTitle,
    editWikiBody,
    savingWiki,
    title,
    open,
    clear,
    startEditingWiki,
    saveWikiEdit
  }
}

const [DefinePreviewBody, ReusePreviewBody] = createReusableTemplate<{
  viewer: VaultPreviewState
  large?: boolean
}>()

const inlineViewer = createVaultPreviewState()
const modalViewer = createVaultPreviewState()

const largePreviewOpen = computed<boolean>({
  get: () => modalViewer.item.value !== null,
  set: (open) => {
    if (!open) modalViewer.clear()
  }
})

const canOpenInlineInSpacePanel = computed(() => {
  const current = inlineViewer.item.value
  if (!current) return false
  if (current.kind !== 'file') return true
  if (inlineViewer.file.value?.binary && !inlineViewer.file.value.dataUrl) return false
  return true
})

watch(
  () => spacesStrip.atHub.value,
  (atHub) => {
    if (!atHub) modalViewer.clear()
  }
)

interface VaultRow {
  kind: HubVaultItemKind
  id: string
  title: string
  subtitle: string
  icon: string
  iconTone: string
  thumbnailUrl?: string
  sortKey: number
}

const allRows = computed<VaultRow[]>(() => {
  const rows: VaultRow[] = []
  if (activeTab.value === 'all' || activeTab.value === 'files') {
    for (const f of hubVault.files.value) {
      const visual = vaultFileIcon(f.name)
      rows.push({
        kind: 'file',
        id: f.relPath,
        title: f.name,
        subtitle: `${f.relPath} · ${formatBytes(f.size)}`,
        icon: visual.icon,
        iconTone: visual.tone,
        thumbnailUrl: f.thumbnailUrl,
        sortKey: f.mtimeMs
      })
    }
  }
  if (activeTab.value === 'all' || activeTab.value === 'wiki') {
    for (const w of hubVault.wiki.value) {
      rows.push({
        kind: 'wiki',
        id: w.name,
        title: w.title || w.name,
        subtitle: w.snippet || `Note · ${w.name}`,
        icon: 'i-tabler-notes',
        iconTone: 'text-warning bg-warning/10',
        sortKey: Date.parse(w.updated) || 0
      })
    }
  }
  if (activeTab.value === 'all' || activeTab.value === 'artifacts') {
    for (const a of hubVault.artifacts.value) {
      const latest = a.versions.at(-1)?.version
      const visual = vaultArtifactIcon(a.type)
      rows.push({
        kind: 'artifact',
        id: a.id,
        title: a.title || a.id,
        subtitle: `${a.type} artifact${latest ? ` · v${latest}` : ''}`,
        icon: visual.icon,
        iconTone: visual.tone,
        sortKey: Date.parse(a.updated) || 0
      })
    }
  }
  rows.sort((a, b) => b.sortKey - a.sortKey)
  return rows
})

const filteredRows = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return allRows.value
  return allRows.value.filter(
    (r) => r.title.toLowerCase().includes(q) || r.subtitle.toLowerCase().includes(q)
  )
})

function kindBadge(kind: HubVaultItemKind): string {
  if (kind === 'wiki') return 'Note'
  if (kind === 'artifact') return 'Artifact'
  return 'File'
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function openInlinePreview(kind: HubVaultItemKind, id: string): void {
  inlineViewer.open(kind, id)
}

function openLargePreview(kind: HubVaultItemKind, id: string): void {
  modalViewer.open(kind, id)
}

function expandInlineToModal(): void {
  const current = inlineViewer.item.value
  if (!current) return
  const target = { kind: current.kind, id: current.id }
  closeInlinePreview()
  modalViewer.open(target.kind, target.id)
}

async function onRowClick(row: VaultRow): Promise<void> {
  if (!spacesStrip.atHub.value) {
    if (await hubVault.openInSpacePanel(row.kind, row.id)) {
      closeVault()
      return
    }
  }
  openInlinePreview(row.kind, row.id)
}

async function openInlineInSpacePanel(): Promise<void> {
  const current = inlineViewer.item.value
  if (!current) return
  if (await hubVault.openInSpacePanel(current.kind, current.id)) {
    closeVault()
  }
}

function closeInlinePreview(): void {
  inlineViewer.clear()
  if (
    !props.embeddedPopover &&
    sideChat.target.value?.kind === 'vault' &&
    sideChat.target.value.itemId
  ) {
    sideChat.openVault({ tab: activeTab.value })
  }
}

async function submitNewNote(): Promise<void> {
  const title = newNoteTitle.value.trim()
  if (!title) return
  savingWiki.value = true
  try {
    const doc = await window.api.hubVaultCreateWiki({
      title,
      body: newNoteBody.value
    })
    newNoteTitle.value = ''
    newNoteBody.value = ''
    creatingNote.value = false
    await hubVault.refresh()
    if (!spacesStrip.atHub.value && (await hubVault.openInSpacePanel('wiki', doc.name))) {
      closeVault()
      return
    }
    openInlinePreview('wiki', doc.name)
  } catch (err) {
    notifyError({ title: "Couldn't create Hub note", error: err })
  } finally {
    savingWiki.value = false
  }
}

async function importFiles(paths?: string[]): Promise<void> {
  try {
    const imported = await window.api.hubVaultImportFiles(paths)
    if (!imported.length) return
    await hubVault.refresh()
    toast.add({
      title:
        imported.length === 1
          ? `Added ${imported[0].name} to Hub Vault`
          : `Added ${imported.length} files to Hub Vault`,
      icon: 'i-tabler-check'
    })
  } catch (err) {
    notifyError({ title: "Couldn't add files to Hub Vault", error: err })
  }
}

async function openFolder(): Promise<void> {
  try {
    await window.api.hubVaultOpenFolder('root')
  } catch (err) {
    notifyError({ title: "Couldn't open Hub Vault folder", error: err })
  }
}

async function openFileExternal(relPath: string): Promise<void> {
  try {
    await window.api.hubVaultOpenFile(relPath)
  } catch (err) {
    notifyError({ title: "Couldn't open file", error: err })
  }
}

async function pinRow(row: VaultRow): Promise<void> {
  const title = await hubVault.pinByRef(row.kind, row.id, pinTargetConvId.value)
  if (title) {
    toast.add({ title: `Pinned ${title} to ${pinTargetName.value}`, icon: 'i-tabler-pin' })
  }
}

function onRowDragStart(e: DragEvent, row: VaultRow): void {
  if (!e.dataTransfer) return
  e.dataTransfer.setData(
    HUB_VAULT_DRAG_MIME,
    serializeHubVaultDragPayload({ kind: row.kind, id: row.id })
  )
  e.dataTransfer.setData('text/plain', row.title)
  e.dataTransfer.effectAllowed = 'copy'
}

async function pinItem(target: VaultItemRef | null): Promise<void> {
  if (!target) return
  const row = allRows.value.find((r) => r.kind === target.kind && r.id === target.id)
  if (row) {
    await pinRow(row)
    return
  }
  await hubVault.refresh()
  const refreshed = allRows.value.find((r) => r.kind === target.kind && r.id === target.id)
  if (refreshed) await pinRow(refreshed)
}

async function deleteItem(kind: HubVaultItemKind, id: string): Promise<void> {
  try {
    if (kind === 'file') await window.api.hubVaultDeleteFile(id)
    else if (kind === 'wiki') await window.api.hubVaultDeleteWiki(id)
    else await window.api.hubVaultDeleteArtifact(id)
    await hubVault.refresh()
    if (inlineViewer.item.value?.kind === kind && inlineViewer.item.value?.id === id) {
      closeInlinePreview()
    }
    if (modalViewer.item.value?.kind === kind && modalViewer.item.value?.id === id) {
      modalViewer.clear()
    }
  } catch (err) {
    notifyError({
      title: "Couldn't delete Hub Vault item",
      description: errorMessage(err),
      error: err
    })
  }
}

async function deleteRow(row: VaultRow): Promise<void> {
  await deleteItem(row.kind, row.id)
}

function onVaultDragOver(e: DragEvent): void {
  const dt = e.dataTransfer
  if (!dt || dt.types.includes(HUB_VAULT_DRAG_MIME) || !dt.types.includes('Files')) return
  e.preventDefault()
  dragging.value = true
}

function onDragLeave(e: DragEvent): void {
  if (e.currentTarget === e.target) dragging.value = false
}

async function onDrop(e: DragEvent): Promise<void> {
  dragging.value = false
  const dt = e.dataTransfer
  if (!dt || dt.types.includes(HUB_VAULT_DRAG_MIME)) return
  e.preventDefault()
  const dropped = Array.from(dt.files ?? [])
  const paths = dropped.map((f) => window.api.pathForFile(f)).filter(Boolean)
  if (paths.length) await importFiles(paths)
}

watch(
  () => [props.tab, props.itemKind, props.itemId] as const,
  ([tab, kind, id]) => {
    if (tab) activeTab.value = tab
    if (kind && id) {
      inlineViewer.open(kind, id)
    } else if (!kind && !id) {
      inlineViewer.clear()
    }
  }
)

onMounted(() => {
  void hubVault.refresh()
  if (props.itemKind && props.itemId) {
    inlineViewer.open(props.itemKind, props.itemId)
  }
})
</script>
