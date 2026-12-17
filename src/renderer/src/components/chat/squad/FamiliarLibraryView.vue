<template>
  <!-- Hybrid Familiar Library view (spec-familiar-polish-2 §6.4, WS60-6):
       search + filter pills, space-managed open via resolvePosition, inline
       preview & promote-to-space for personal items, per-item context menu,
       and one-click missing-file cleanup. -->
  <div
    class="flex h-full min-h-0 flex-col bg-default"
    data-familiar-library-view
  >
    <!-- Inline reader / preview pane for a selected personal item -->
    <template v-if="preview">
      <div class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-2">
        <UButton
          icon="i-lucide-arrow-left"
          label="Library"
          color="neutral"
          variant="ghost"
          size="xs"
          data-library-preview-back
          @click="closePreview"
        />
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 items-center gap-1.5">
            <span class="type-item-title truncate text-highlighted">
              {{ preview.item.title }}
            </span>
            <UBadge
              label="Personal"
              color="neutral"
              variant="soft"
              size="xs"
              class="shrink-0"
            />
          </div>
          <div class="type-micro truncate font-mono text-muted">
            {{ preview.item.refKey }}
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <UTooltip :text="`Ask ${familiar.name} to update`">
            <UButton
              icon="i-lucide-message-square-plus"
              :aria-label="`Ask ${familiar.name} to update`"
              color="neutral"
              variant="ghost"
              size="xs"
              data-library-preview-ask
              @click="askToUpdate(preview.item)"
            />
          </UTooltip>
          <UTooltip
            :text="
              activeSpaceName
                ? `Copy to ${activeSpaceName}`
                : 'Open a space to copy this item into .kleron/'
            "
          >
            <UButton
              icon="i-lucide-folder-symlink"
              label="Copy to space"
              color="neutral"
              variant="soft"
              size="xs"
              :disabled="!activeSpaceId || !!preview.item.missing || busyId === preview.item.id"
              :loading="busyId === preview.item.id"
              data-library-preview-promote
              @click="copyToSpace(preview.item)"
            />
          </UTooltip>
        </div>
      </div>

      <div
        v-if="previewLoading"
        class="flex flex-1 items-center justify-center p-6 text-muted"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-5 animate-spin motion-reduce:animate-none"
        />
      </div>

      <div
        v-else-if="preview.item.missing || preview.body === null"
        class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
        data-library-preview-missing
      >
        <UIcon
          name="i-lucide-triangle-alert"
          class="size-8 text-warning"
        />
        <div class="space-y-1">
          <p class="type-item-title text-highlighted">Backing file is missing</p>
          <p class="type-supporting max-w-xs text-muted">
            This item was deleted or moved on disk. Remove the stale entry to clean up the library.
          </p>
        </div>
        <UButton
          label="Clean up entry"
          icon="i-lucide-trash-2"
          color="warning"
          variant="soft"
          size="xs"
          data-library-preview-cleanup
          @click="removeItem(preview.item)"
        />
      </div>

      <div
        v-else-if="preview.item.kind === 'wiki' || preview.artifactType === 'markdown'"
        class="min-h-0 flex-1 overflow-y-auto"
        data-library-preview-markdown
      >
        <MarkdownViewer
          :content="preview.body"
          compact
        />
      </div>

      <div
        v-else-if="preview.artifactType === 'svg'"
        class="flex min-h-64 flex-1 flex-col overflow-hidden"
        data-library-preview-svg
      >
        <ArtifactSvgView :source="preview.body" />
      </div>

      <div
        v-else-if="preview.artifactType === 'mermaid'"
        class="flex min-h-64 flex-1 flex-col overflow-hidden"
        data-library-preview-mermaid
      >
        <ArtifactMermaidView :source="preview.body" />
      </div>

      <div
        v-else-if="preview.artifactType === 'html'"
        class="flex min-h-64 flex-1 flex-col overflow-hidden p-2"
        data-library-preview-html
      >
        <iframe
          :srcdoc="preview.body"
          :title="preview.item.title"
          sandbox="allow-scripts"
          class="min-h-64 w-full flex-1 rounded-md border border-default bg-default"
        />
      </div>

      <div
        v-else
        class="min-h-0 flex-1 overflow-y-auto p-3"
      >
        <pre class="type-micro whitespace-pre-wrap font-mono text-default">{{ preview.body }}</pre>
      </div>
    </template>

    <!-- Main searchable + filterable list -->
    <template v-else>
      <div class="flex shrink-0 flex-col gap-2 border-b border-default px-3 py-2.5">
        <UInput
          v-model="query"
          icon="i-lucide-search"
          placeholder="Search library…"
          size="sm"
          aria-label="Search library"
          data-library-search
        >
          <template
            v-if="query"
            #trailing
          >
            <UButton
              icon="i-lucide-x"
              aria-label="Clear search"
              color="neutral"
              variant="link"
              size="xs"
              @click="query = ''"
            />
          </template>
        </UInput>

        <div
          class="flex flex-wrap items-center gap-1"
          role="group"
          aria-label="Filter library items"
        >
          <UButton
            v-for="pill in filterPills"
            :key="pill.id"
            :label="pill.label"
            :color="activeFilter === pill.id ? 'primary' : 'neutral'"
            :variant="activeFilter === pill.id ? 'soft' : 'ghost'"
            size="xs"
            :data-library-filter="pill.id"
            :aria-pressed="activeFilter === pill.id"
            @click="activeFilter = pill.id"
          />
        </div>
      </div>

      <div
        v-if="loading && !items.length"
        class="flex flex-1 items-center justify-center p-6 text-muted"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-5 animate-spin motion-reduce:animate-none"
        />
      </div>

      <div
        v-else-if="filteredItems.length === 0"
        class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center"
        data-library-empty
      >
        <UIcon
          name="i-lucide-book-marked"
          class="size-8 text-dimmed"
        />
        <p class="type-item-title text-highlighted">
          {{ items.length === 0 ? `${familiar.name}'s library is empty` : 'No matching items' }}
        </p>
        <p class="type-supporting max-w-xs text-muted">
          {{
            items.length === 0
              ? 'Living docs, briefs, and artifacts this Familiar creates or claims will show up here.'
              : 'Try a different filter or search query.'
          }}
        </p>
        <UButton
          v-if="items.length > 0 && (query || activeFilter !== 'all')"
          label="Reset filters"
          color="neutral"
          variant="soft"
          size="xs"
          @click="resetFilters"
        />
      </div>

      <ul
        v-else
        class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
        aria-label="Library items"
      >
        <li
          v-for="item in filteredItems"
          :key="item.id"
          :data-library-item="item.id"
        >
          <UContextMenu
            :items="menuItems(item)"
            :modal="false"
          >
            <div
              class="group flex items-start gap-2.5 rounded-md border px-2.5 py-2 transition-colors"
              :class="
                item.missing
                  ? 'border-warning/30 bg-warning/5'
                  : 'border-transparent hover:border-default hover:bg-elevated/60'
              "
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 items-start gap-2.5 text-left focus-visible:outline-none"
                :class="item.missing ? 'cursor-default' : 'cursor-pointer'"
                :data-library-open="item.id"
                @click="openItem(item)"
              >
                <UIcon
                  :name="item.kind === 'wiki' ? 'i-lucide-file-text' : 'i-lucide-sparkles'"
                  class="mt-0.5 size-4 shrink-0"
                  :class="item.missing ? 'text-warning' : 'text-muted'"
                />
                <div class="min-w-0 flex-1 space-y-0.5">
                  <div class="flex min-w-0 items-center gap-1.5">
                    <UIcon
                      v-if="item.pinned"
                      name="i-lucide-pin"
                      class="size-3 shrink-0 text-primary"
                      aria-label="Pinned"
                      data-library-pinned
                    />
                    <span
                      class="type-item-title truncate"
                      :class="item.missing ? 'text-muted line-through' : 'text-highlighted'"
                    >
                      {{ item.title }}
                    </span>
                  </div>

                  <p
                    v-if="item.summary"
                    class="type-supporting truncate text-muted"
                  >
                    {{ item.summary }}
                  </p>

                  <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <UBadge
                      :label="scopeLabel(item)"
                      :color="item.scope === 'personal' ? 'neutral' : 'info'"
                      variant="soft"
                      size="xs"
                    />
                    <UBadge
                      :label="item.kind === 'wiki' ? 'Wiki' : 'Artifact'"
                      color="neutral"
                      variant="subtle"
                      size="xs"
                    />
                    <UBadge
                      v-if="item.missing"
                      label="Missing on disk"
                      icon="i-lucide-triangle-alert"
                      color="warning"
                      variant="soft"
                      size="xs"
                      data-library-missing-badge
                    />
                    <UBadge
                      v-for="tag in item.tags.slice(0, 3)"
                      :key="tag"
                      :label="tag"
                      color="neutral"
                      variant="outline"
                      size="xs"
                    />
                    <span class="type-micro truncate font-mono text-dimmed">
                      {{ item.refKey }}
                    </span>
                  </div>
                </div>
              </button>

              <div class="flex shrink-0 items-center gap-1">
                <UButton
                  v-if="item.missing"
                  label="Clean up"
                  icon="i-lucide-trash-2"
                  color="warning"
                  variant="soft"
                  size="xs"
                  :loading="busyId === item.id"
                  :data-library-cleanup="item.id"
                  @click="removeItem(item)"
                />
                <UDropdownMenu
                  :items="menuItems(item)"
                  :modal="false"
                >
                  <UButton
                    icon="i-lucide-ellipsis-vertical"
                    :aria-label="`Actions for ${item.title}`"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    :data-library-menu="item.id"
                  />
                </UDropdownMenu>
              </div>
            </div>
          </UContextMenu>
        </li>
      </ul>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import type { FamiliarLibraryItem, FamiliarLibraryReadResult } from '@shared/familiar/library'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import ArtifactMermaidView from '@renderer/components/panels/artifacts/ArtifactMermaidView.vue'
import ArtifactSvgView from '@renderer/components/panels/artifacts/ArtifactSvgView.vue'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { notifyError } from '@renderer/utils/notifyError'

type LibraryFilterId = 'all' | 'wiki' | 'artifact' | 'space' | 'personal'

const FILTER_PILLS: readonly { id: LibraryFilterId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'wiki', label: 'Wikis' },
  { id: 'artifact', label: 'Artifacts' },
  { id: 'space', label: 'This Space' },
  { id: 'personal', label: 'Personal' }
]

const props = defineProps<{
  familiar: SquadRosterEntry
}>()

const emit = defineEmits<{
  /** Emitted after opening a space item so a parent popover can dismiss itself. */
  'close-popover': []
  /** Emitted after sending an update prompt so a parent switches back to Chat. */
  'ask-update': []
}>()

const toast = useToast()
const strip = useSpacesStrip()
const wikiPanel = useWikiPanel()
const artifactPanel = useArtifactPanel()
const threads = useSquadThreads()

const items = ref<FamiliarLibraryItem[]>([])
const loading = ref(false)
const query = ref('')
const activeFilter = ref<LibraryFilterId>('all')
const busyId = ref<string | null>(null)
const preview = ref<FamiliarLibraryReadResult | null>(null)
const previewLoading = ref(false)

const filterPills = FILTER_PILLS
const activeSpaceId = computed(() => shownSpaceId.value)

const spaceNames = computed(() => {
  const map = new Map<string, string>()
  for (const s of strip.spaces.value) map.set(s.id, s.name)
  return map
})

const activeSpaceName = computed(() =>
  activeSpaceId.value ? (spaceNames.value.get(activeSpaceId.value) ?? activeSpaceId.value) : null
)

function scopeLabel(item: FamiliarLibraryItem): string {
  if (item.scope === 'personal') return 'Personal'
  if (!item.spaceId) return 'Space'
  return spaceNames.value.get(item.spaceId) ?? item.spaceId
}

const filteredItems = computed(() => {
  const q = query.value.trim().toLowerCase()
  return items.value.filter((item) => {
    if (activeFilter.value === 'wiki' && item.kind !== 'wiki') return false
    if (activeFilter.value === 'artifact' && item.kind !== 'artifact') return false
    if (activeFilter.value === 'personal' && item.scope !== 'personal') return false
    if (activeFilter.value === 'space') {
      if (item.scope !== 'space') return false
      if (activeSpaceId.value && item.spaceId !== activeSpaceId.value) return false
      if (!activeSpaceId.value) return false
    }
    if (!q) return true
    return (
      item.title.toLowerCase().includes(q) ||
      item.summary.toLowerCase().includes(q) ||
      item.refKey.toLowerCase().includes(q) ||
      item.tags.some((t) => t.toLowerCase().includes(q))
    )
  })
})

function resetFilters(): void {
  query.value = ''
  activeFilter.value = 'all'
}

function closePreview(): void {
  preview.value = null
  previewLoading.value = false
}

let refreshSeq = 0

async function refresh(): Promise<void> {
  const seq = ++refreshSeq
  loading.value = true
  try {
    const list = await window.api.squadLibraryList({ familiarId: props.familiar.id })
    if (seq === refreshSeq) items.value = list ?? []
  } catch (error) {
    if (seq === refreshSeq) {
      notifyError({
        title: `Couldn't load ${props.familiar.name}'s library`,
        error
      })
    }
  } finally {
    if (seq === refreshSeq) loading.value = false
  }
}

async function openItem(item: FamiliarLibraryItem): Promise<void> {
  if (item.missing) {
    toast.add({
      title: 'File missing on disk',
      description: 'Use Clean up to remove this stale library entry.',
      color: 'warning',
      icon: 'i-lucide-triangle-alert'
    })
    return
  }

  if (item.scope === 'space') {
    await openSpaceItem(item)
    return
  }

  // Personal item: open inline preview inside this Library view.
  previewLoading.value = true
  preview.value = { item, body: null }
  try {
    const loaded = await window.api.squadLibraryRead(item.id)
    if (!loaded) {
      preview.value = { item: { ...item, missing: true }, body: null }
      await refresh()
      return
    }
    preview.value = loaded
    if (loaded.item.missing) await refresh()
  } catch (error) {
    preview.value = null
    notifyError({ title: `Couldn't open "${item.title}"`, error })
  } finally {
    previewLoading.value = false
  }
}

async function openSpaceItem(item: FamiliarLibraryItem): Promise<void> {
  try {
    if (item.spaceId && (atHub.value || shownSpaceId.value !== item.spaceId)) {
      const entered = await strip.enterSpace(item.spaceId)
      if (!entered || shownSpaceId.value !== item.spaceId) return
    }
    if (item.kind === 'wiki') {
      wikiPanel.openDoc(item.refKey)
    } else {
      await artifactPanel.openArtifact({ id: item.refKey, title: item.title })
    }
    emit('close-popover')
  } catch (error) {
    notifyError({ title: `Couldn't open "${item.title}"`, error })
  }
}

async function togglePin(item: FamiliarLibraryItem): Promise<void> {
  busyId.value = item.id
  try {
    await window.api.squadLibraryPin({ id: item.id, pinned: !item.pinned })
    await refresh()
  } catch (error) {
    notifyError({
      title: `Couldn't ${item.pinned ? 'unpin' : 'pin'} "${item.title}"`,
      error
    })
  } finally {
    busyId.value = null
  }
}

async function askToUpdate(item: FamiliarLibraryItem): Promise<void> {
  const scopeText =
    item.scope === 'personal' ? 'your personal library' : `space "${scopeLabel(item)}"`
  const prompt = `Please review and update "${item.title}" (\`${item.refKey}\`, ${item.kind} in ${scopeText}) in place using kleron_familiar_library_save.`
  try {
    const outcome = await threads.deliver(prompt, props.familiar.id)
    if ('error' in outcome) {
      notifyError({
        title: `Couldn't ask ${props.familiar.name} to update "${item.title}"`,
        description: outcome.error,
        reportable: false
      })
      return
    }
    closePreview()
    emit('ask-update')
  } catch (error) {
    notifyError({
      title: `Couldn't ask ${props.familiar.name} to update "${item.title}"`,
      error
    })
  }
}

async function copyToSpace(item: FamiliarLibraryItem): Promise<void> {
  if (!activeSpaceId.value) {
    notifyError({
      title: 'No active space selected',
      description: 'Open a space first to copy this personal item into its .kleron/ folder.',
      reportable: false
    })
    return
  }
  busyId.value = item.id
  try {
    const promoted = await window.api.squadLibraryPromote({
      id: item.id,
      spaceId: activeSpaceId.value
    })
    toast.add({
      title: `Copied to ${activeSpaceName.value}`,
      description: `"${promoted.title}" is now tracked in the space's .kleron/ folder.`,
      color: 'success',
      icon: 'i-lucide-check'
    })
    await refresh()
  } catch (error) {
    notifyError({ title: `Couldn't copy "${item.title}" to space`, error })
  } finally {
    busyId.value = null
  }
}

async function removeItem(item: FamiliarLibraryItem): Promise<void> {
  busyId.value = item.id
  try {
    await window.api.squadLibraryRemove({ id: item.id })
    if (preview.value?.item.id === item.id) closePreview()
    await refresh()
  } catch (error) {
    notifyError({ title: `Couldn't remove "${item.title}" from library`, error })
  } finally {
    busyId.value = null
  }
}

function menuItems(item: FamiliarLibraryItem): ContextMenuItem[][] {
  const primary: ContextMenuItem[] = [
    {
      label: 'Open',
      icon: 'i-lucide-external-link',
      disabled: !!item.missing,
      onSelect: () => void openItem(item)
    },
    {
      label: item.pinned ? 'Unpin' : 'Pin',
      icon: item.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin',
      onSelect: () => void togglePin(item)
    },
    {
      label: `Ask ${props.familiar.name} to update`,
      icon: 'i-lucide-message-square-plus',
      onSelect: () => void askToUpdate(item)
    }
  ]

  if (item.scope === 'personal') {
    primary.push({
      label: 'Copy to space',
      icon: 'i-lucide-folder-symlink',
      disabled: !activeSpaceId.value || !!item.missing,
      onSelect: () => void copyToSpace(item)
    })
  }

  return [
    primary,
    [
      {
        label: 'Remove from library',
        icon: 'i-lucide-trash-2',
        color: 'error',
        onSelect: () => void removeItem(item)
      }
    ]
  ]
}

watch(
  () => props.familiar.id,
  () => {
    closePreview()
    void refresh()
  }
)

useIpcListener(window.api.onSquadChanged, () => void refresh())
onMounted(() => void refresh())
</script>
