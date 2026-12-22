<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{ align: 'start', side: 'top', sideOffset: TAB_JOIN_GAP }"
    :ui="{
      content: `relative w-[min(34rem,calc(100vw-2rem))] p-0 ${sheetCornerClass} ${railSurface}`
    }"
  >
    <UTooltip
      text="Attach"
      :kbds="shortcutKbds"
      :disabled="open"
    >
      <UButton
        ref="triggerRef"
        icon="i-tabler-plus"
        color="neutral"
        variant="ghost"
        size="sm"
        :ui="{ leadingIcon: 'size-5' }"
        :disabled="disabled"
        aria-label="Attach file, doc, artifact or card"
        :class="[triggerClass, railSurface]"
      />
    </UTooltip>

    <template #content>
      <TabJoinSeam :join="tabJoin" />
      <!-- Fixed height like the model picker: switching sources or a list
           arriving late must not resize the sheet. -->
      <div
        class="flex flex-col h-[min(25rem,var(--reka-popover-content-available-height,25rem))] overflow-hidden rounded-[inherit]"
      >
        <div class="flex items-stretch flex-1 min-h-0">
          <!-- Source rail. Hidden while searching so a query spans every source.
               mousedown is suppressed so a rail click keeps focus in the search
               input and arrow-key navigation survives it. -->
          <div
            v-if="!searching"
            class="w-[5.5rem] shrink-0 border-e border-default bg-(--kleron-tab-surface) p-1 overflow-y-auto"
            @mousedown.prevent
          >
            <UNavigationMenu
              orientation="vertical"
              :items="railItems"
              variant="pill"
              :ui="{
                list: 'gap-0.5',
                link: 'flex-col items-center justify-center gap-1.5 px-1 py-2.5 text-xs leading-tight text-center',
                linkLeadingIcon: 'size-6',
                linkLabel: 'truncate w-full'
              }"
            />
          </div>

          <UCommandPalette
            v-model:search-term="searchTerm"
            :groups="groups"
            :loading="loading || refreshing"
            :placeholder="searching || sources.length < 2 ? 'Search…' : `Search everything…`"
            preserve-group-order
            class="flex-1 min-w-0"
            :fuse="fuse"
            :ui="{
              root: 'min-h-0',
              input: '[&>input]:text-sm',
              content: 'flex-1 min-h-0',
              viewport: `min-h-0 ${listClass}`,
              item: 'py-2',
              footer: 'shrink-0 px-2 py-1.5'
            }"
          >
            <template #empty>
              <div class="flex flex-col items-center justify-center py-8 gap-1 text-muted">
                <UIcon
                  name="i-tabler-search-off"
                  class="size-5"
                />
                <span class="text-sm">{{ emptyLabel }}</span>
              </div>
            </template>

            <template #footer>
              <div
                class="flex items-center justify-between gap-2 px-1 type-micro text-dimmed leading-none"
              >
                <span class="truncate">{{ footerHint }}</span>
                <span class="hidden sm:flex items-center gap-1 shrink-0">
                  <UKbd value="arrowup" />
                  <UKbd value="arrowdown" />
                  <span>navigate</span>
                  <UKbd value="enter" />
                  <span>attach</span>
                </span>
              </div>
            </template>
          </UCommandPalette>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { join as joinPath } from 'path-browserify'
import type { CommandPaletteGroup, CommandPaletteItem, NavigationMenuItem } from '@nuxt/ui'
import { paletteFuse, usePaletteGroups } from '@renderer/composables/usePaletteGroups'
import type { ArtifactMeta } from '@shared/artifacts'
import type { KanbanCard } from '@shared/kanban'
import { errorMessage } from '@shared/errorStrategy'
import { useAppStore } from '@renderer/stores/app'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
import { notifyError } from '@renderer/utils/notifyError'
import { pathContextCard } from '@renderer/utils/pathContextCard'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'

type Source = 'files' | 'wiki' | 'artifact' | 'kanban'

const SOURCE_META: Record<Source, { label: string; icon: string; noun: string }> = {
  files: { label: 'Files', icon: 'i-tabler-file', noun: 'files' },
  wiki: { label: 'Wiki', icon: 'i-tabler-book', noun: 'wiki docs' },
  artifact: { label: 'Artifacts', icon: 'i-tabler-category', noun: 'artifacts' },
  kanban: { label: 'Cards', icon: 'i-tabler-layout-kanban', noun: 'kanban cards' }
}

/** Without a query, the Files tab lists this many recently changed files. */
const RECENT_FILES = 20

const props = defineProps<{
  /** The conversation whose tray picks land in. */
  conversationId: string | null
  disabled?: boolean
}>()

const emit = defineEmits<{
  /** "Browse your computer…": the composer owns the OS picker (useFileDrop). */
  browse: []
}>()

const appStore = useAppStore()
const contextCards = useContextCardsStore()
const kanbanStore = useKanbanStore()
const layout = useLayoutStore()
const wikiIndex = useWikiIndex()
const { resolve: resolveShortcut } = useShortcuts()
const shortcutKbds = computed(() => {
  const binding = resolveShortcut('chat.attach')
  return binding && !binding.includes(' ') ? binding.split('_') : []
})

const open = ref(false)
const searchTerm = ref('')
const activeSource = ref<Source>('files')
const searching = computed(() => searchTerm.value.trim().length > 0)

/**
 * The trigger joins the sheet over the source rail, so the tab takes the
 * rail's tint (useTabJoin's `--kleron-tab-surface`). Mixed opaque, as the model
 * picker's `bg-elevated/40` would composite differently on the trigger than
 * on the sheet. While searching the rail is hidden and the tab joins the list.
 */
const railSurface = computed(() =>
  searching.value
    ? ''
    : '[--kleron-tab-surface:color-mix(in_oklab,var(--ui-bg-elevated)_40%,var(--ui-bg))]'
)

const triggerRef = ref<{ $el: HTMLElement } | null>(null)
const {
  join: tabJoin,
  sheetCornerClass,
  triggerClass
} = useTabJoin(
  () => open.value,
  () => triggerRef.value?.$el,
  () => 'top'
)

// Keyboard: the `chat.attach` shortcut targets the focused composer by key.
watch(
  () => contextCards.attachPickerRequest,
  (req) => {
    if (req.key === props.conversationId && !props.disabled) open.value = true
  }
)

/** Sources whose panel is turned on; files always. */
const sources = computed<Source[]>(() =>
  (['files', 'wiki', 'artifact', 'kanban'] as const).filter(
    (s) => s === 'files' || layout.isPanelAvailable(s)
  )
)

// ── Data ─────────────────────────────────────────────────────────────────
// Lists load on each open, so a file, artifact or card made since shows up.

const projectPath = computed(() => appStore.currentProject?.path ?? '')
const allFiles = shallowRef<string[]>([])
const recentFiles = shallowRef<string[]>([])
const artifacts = shallowRef<ArtifactMeta[]>([])
const loading = ref(false)
const failed = ref(false)

async function load(): Promise<void> {
  const root = projectPath.value
  loading.value = true
  const [files, recent, arts] = await Promise.allSettled([
    root ? window.api.fsListAllFiles(root) : Promise.resolve([]),
    root ? window.api.fsRecentFiles(root, RECENT_FILES) : Promise.resolve([]),
    sources.value.includes('artifact') ? window.api.artifactsList() : Promise.resolve([]),
    sources.value.includes('kanban') && !kanbanStore.snapshot
      ? kanbanStore.load()
      : Promise.resolve()
  ])
  // A source that fails to list shows as empty; the footer says so.
  allFiles.value = files.status === 'fulfilled' ? files.value : []
  recentFiles.value = recent.status === 'fulfilled' ? recent.value.map((f) => f.path) : []
  artifacts.value = arts.status === 'fulfilled' ? arts.value : []
  failed.value = files.status === 'rejected' || arts.status === 'rejected'
  if (failed.value) {
    const reason =
      files.status === 'rejected' ? files.reason : (arts as PromiseRejectedResult).reason
    console.warn('[attach-picker] could not list attach sources', reason)
  }
  loading.value = false
}

watch(open, (isOpen) => {
  if (!isOpen) return
  searchTerm.value = ''
  if (!sources.value.includes(activeSource.value)) activeSource.value = 'files'
  // load() settles every source and reports none; nothing to catch.
  void load()
})

// ── Picks ────────────────────────────────────────────────────────────────

function pin(card: Parameters<typeof contextCards.add>[0]): void {
  contextCards.add(card, props.conversationId)
  open.value = false
}

function pickFile(relPath: string): void {
  pin(
    pathContextCard({
      path: joinPath(projectPath.value, relPath),
      label: relPath.split('/').pop() ?? relPath,
      panelId: 'chat-attach'
    })
  )
}

async function pickArtifact(meta: ArtifactMeta): Promise<void> {
  try {
    const path = await window.api.artifactsVersionPath(meta.id, 'latest')
    if (!path) throw new Error('The artifact has no saved version.')
    const version = meta.versions.at(-1)?.version
    pin(
      pathContextCard({
        path,
        label: meta.title || meta.id,
        panelId: 'artifact',
        summary: `${meta.type} artifact${version ? ` · v${version}` : ''}`
      })
    )
  } catch (err) {
    notifyError({
      title: `Couldn't attach ${meta.title || meta.id}`,
      description: `${errorMessage(err)} Reopen the picker to refresh the list, then try again.`,
      error: err
    })
  }
}

function pickCard(card: KanbanCard): void {
  const column = kanbanStore.columns.find((c) => c.id === card.status)
  pin(buildKanbanContextCard(card, column?.title))
}

// ── Groups ───────────────────────────────────────────────────────────────

type Group = CommandPaletteGroup<CommandPaletteItem>

const folderOf = (name: string): string => name.split('/').slice(0, -1).join('/')

function filesGroup(): Group {
  // A query searches the whole project; otherwise list what changed lately.
  const paths = searching.value ? allFiles.value : recentFiles.value
  const items: CommandPaletteItem[] = paths.map((rel) => ({
    id: `file:${rel}`,
    label: rel.split('/').pop() ?? rel,
    suffix: folderOf(rel),
    icon: 'i-tabler-file',
    onSelect: () => pickFile(rel)
  }))
  if (!searching.value) {
    items.unshift({
      id: 'browse',
      label: 'Browse your computer…',
      icon: 'i-tabler-disc',
      onSelect: () => {
        open.value = false
        emit('browse')
      }
    })
  }
  return { id: 'files', label: searching.value ? 'Files' : 'Recent files', items }
}

function wikiGroup(): Group {
  const docs = wikiIndex.entries.value.filter((e) => e.kind === 'wiki')
  return {
    id: 'wiki',
    label: 'Wiki',
    items: docs.map((entry) => ({
      id: `wiki:${entry.name}`,
      label: entry.title || entry.name,
      suffix: folderOf(entry.name),
      icon: 'i-tabler-file-text',
      onSelect: () =>
        pin(
          pathContextCard({
            path: wikiIndex.pathForEntry(entry),
            label: entry.title || entry.name,
            panelId: 'wiki',
            summary: `wiki doc · ${entry.name}`
          })
        )
    }))
  }
}

function artifactGroup(): Group {
  return {
    id: 'artifact',
    label: 'Artifacts',
    items: artifacts.value.map((meta) => ({
      id: `artifact:${meta.id}`,
      label: meta.title || meta.id,
      suffix: meta.type,
      icon: 'i-tabler-category',
      // pickArtifact reports its own failures.
      onSelect: () => void pickArtifact(meta)
    }))
  }
}

function kanbanGroup(): Group {
  return {
    id: 'kanban',
    label: 'Cards',
    items: kanbanStore.allCards.map((card) => ({
      id: `card:${card.taskId}`,
      label: card.title,
      suffix: card.workstreamId ?? '',
      icon: 'i-tabler-layout-kanban',
      onSelect: () => pickCard(card)
    }))
  }
}

const GROUP_BUILDERS: Record<Source, () => Group> = {
  files: filesGroup,
  wiki: wikiGroup,
  artifact: artifactGroup,
  kanban: kanbanGroup
}

const fuse = paletteFuse(['label', 'suffix'], { threshold: 0.3, resultLimit: 40 })

const { groups, refreshing, listClass } = usePaletteGroups({
  open: () => open.value,
  view: [() => searchTerm.value, () => activeSource.value],
  build: () =>
    searching.value
      ? sources.value.map((s) => GROUP_BUILDERS[s]())
      : [GROUP_BUILDERS[activeSource.value]()]
})

// ── Rail and chrome ──────────────────────────────────────────────────────

const railItems = computed<NavigationMenuItem[][]>(() => [
  sources.value.map((source) => ({
    label: SOURCE_META[source].label,
    icon: SOURCE_META[source].icon,
    active: source === activeSource.value,
    onSelect: (event: Event) => {
      event.preventDefault()
      activeSource.value = source
    }
  }))
])

const emptyLabel = computed(() =>
  searching.value ? 'Nothing matches' : `No ${SOURCE_META[activeSource.value].noun} yet`
)

const footerHint = computed(() => {
  if (failed.value) return 'Some sources could not be listed'
  if (searching.value) return 'Searching every source'
  const count = groups.value[0]?.items?.filter((i) => i.id !== 'browse').length ?? 0
  return `${count} ${SOURCE_META[activeSource.value].noun}`
})
</script>
