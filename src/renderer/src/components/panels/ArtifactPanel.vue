<template>
  <DockviewProviders>
    <div
      class="flex h-full w-full flex-col overflow-hidden"
      tabindex="-1"
      @keydown="onDeckKey"
    >
      <!-- Artifact directory is gone / store read failed -->
      <PanelEmpty
        v-if="entry?.error"
        icon="i-tabler-file-x"
        title="Can't open artifact"
        :description="entry.error"
      />

      <!-- Reading meta.json -->
      <div
        v-else-if="hydrating"
        class="flex flex-1 items-center justify-center"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-8 animate-spin text-muted"
        />
      </div>

      <template v-else-if="entry?.meta">
        <!-- Header — title, type, version switcher (WS14-8). Its height feeds
             the native view's rect, measured from the view area below. -->
        <PanelHeader>
          <div class="flex flex-1 items-center gap-2 min-w-0">
            <!-- The title is the Scope Deck trigger: switch to another artifact here. -->
            <PanelScopeDeck
              v-model:open="deckOpen"
              :deck-id="instanceId"
              icon="i-tabler-category"
              :label="entry.meta.title"
              :aria-label="`Artifact: ${entry.meta.title}. Open the Artifacts Scope Deck`"
              placeholder="Search artifacts…"
              search-label="Artifacts"
              :recent-groups="deckGroups"
              :items="deckItems"
              :shortcut="deckKeyHint"
              @open="openFromDeck"
            />
            <UBadge
              :label="entry.meta.type"
              size="sm"
              variant="subtle"
              color="neutral"
            />

            <!-- "v3 of 3" — a plain chip while there is nothing to switch to. -->
            <UPopover
              v-if="versions.length > 1"
              v-model:open="versionPopoverOpen"
              :modal="false"
              :content="{ align: 'start', sideOffset: 4 }"
              :ui="{ content: 'w-72 p-0 overflow-hidden' }"
            >
              <UTooltip text="Switch version">
                <UButton
                  :label="versionLabel"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  trailing-icon="i-tabler-chevron-down"
                  class="shrink-0 tabular-nums"
                />
              </UTooltip>

              <template #content>
                <UCommandPalette
                  v-model:search-term="versionSearch"
                  :groups="versionPaletteGroups"
                  :loading="versionsRefreshing"
                  placeholder="Search versions…"
                  preserve-group-order
                  :fuse="versionFuse"
                  :ui="{
                    root: 'max-h-72',
                    input: '[&>input]:text-xs',
                    viewport: `max-h-56 ${versionListClass}`,
                    item: 'py-1.5'
                  }"
                  @update:model-value="onVersionPaletteSelect"
                >
                  <template #item-trailing="{ item }">
                    <div class="flex items-center gap-1.5 shrink-0">
                      <UBadge
                        v-if="item.isLatest"
                        label="latest"
                        color="primary"
                        variant="subtle"
                        size="xs"
                      />
                      <UIcon
                        v-if="item.active"
                        name="i-tabler-check"
                        class="size-3.5 text-primary shrink-0"
                      />
                    </div>
                  </template>
                  <template #empty>
                    <div class="py-5 text-center text-xs text-muted">No matching versions</div>
                  </template>
                </UCommandPalette>
              </template>
            </UPopover>
            <span
              v-else
              class="shrink-0 text-xs tabular-nums text-dimmed"
              >{{ versionLabel }}</span
            >

            <!-- Older revisions are read-only, and getting back is one click. -->
            <UTooltip
              v-if="!onLatest"
              text="Back to the latest version"
            >
              <UButton
                label="Latest"
                icon="i-tabler-history"
                size="xs"
                variant="soft"
                color="warning"
                class="shrink-0"
                @click="selectVersion(latestVersion)"
              />
            </UTooltip>

            <div class="ml-auto flex items-center gap-0.5">
              <!-- Hand this artifact to any configured model, whatever agent is
                 driving chat (WS14-11). -->
              <UTooltip text="Refine with…">
                <UButton
                  icon="i-tabler-wand"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  aria-label="Refine with…"
                  :loading="refineRunning"
                  :disabled="refineRunning"
                  @click="refineOpen = true"
                />
              </UTooltip>
              <!-- Never disabled: for html this doubles as the recovery path
                 when the view is *not* ready, which is the only time the user
                 reaches for it. -->
              <UTooltip text="Reload">
                <UButton
                  icon="i-tabler-refresh"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  aria-label="Reload"
                  @click="reload"
                />
              </UTooltip>
              <UTooltip
                v-if="isHtml"
                text="Save a screenshot"
              >
                <UButton
                  icon="i-tabler-camera"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  aria-label="Save a screenshot"
                  :disabled="!viewReady"
                  :loading="capturing"
                  @click="saveScreenshot"
                />
              </UTooltip>
              <UTooltip text="Open in browser">
                <UButton
                  icon="i-tabler-external-link"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  aria-label="Open in browser"
                  @click="openExternal"
                />
              </UTooltip>
              <UTooltip text="Save as…">
                <UButton
                  icon="i-tabler-download"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  aria-label="Save as…"
                  @click="saveAs"
                />
              </UTooltip>
              <UDropdownMenu
                :items="actionItems"
                :content="{ align: 'end' }"
              >
                <UTooltip text="More actions">
                  <UButton
                    icon="i-tabler-dots-vertical"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    aria-label="More actions"
                  />
                </UTooltip>
              </UDropdownMenu>
            </div>
          </div>
        </PanelHeader>

        <!-- Refinement run state. The artifact underneath stays live and
             unchanged throughout — a new version only appears once the run
             lands, and a failure says so instead of no-op'ing (WS14-11). -->
        <UAlert
          v-if="refineRun"
          :icon="refineNotice.icon"
          :color="refineNotice.color"
          :description="refineNotice.description"
          variant="subtle"
          :ui="{ root: 'rounded-none border-x-0 border-t-0', description: 'text-xs' }"
          :actions="refineNotice.actions"
          :close="!refineRunning"
          @update:open="refine.dismiss()"
        />

        <!-- Blocked-request notice: a cancelled CDN fetch is otherwise a silent
             "why is this unstyled?" mystery. -->
        <UAlert
          v-if="isHtml && blocked"
          :description="`Blocked ${blocked.url} — ${blocked.reason}. Add the host under Settings → Artifacts → Network Allowlist.`"
          icon="i-tabler-shield-exclamation"
          color="warning"
          variant="subtle"
          :ui="{ root: 'rounded-none border-x-0 border-t-0', description: 'truncate text-xs' }"
          close
          @update:open="view.dismissBlocked()"
        />

        <!-- html — the content is an OS-level WebContentsView overlay owned by
             main. This element is nothing but the rectangle it tracks. -->
        <div
          v-if="isHtml"
          ref="viewAreaRef"
          class="relative min-h-0 flex-1"
        >
          <div
            v-if="viewError"
            class="absolute inset-0 z-1"
          >
            <PanelEmpty
              icon="i-tabler-alert-triangle"
              title="Can't render this artifact"
              :description="viewError"
            />
          </div>
          <div
            v-else-if="!viewReady"
            class="absolute inset-0 z-1 flex items-center justify-center"
          >
            <UIcon
              name="i-tabler-loader-2"
              class="size-8 animate-spin text-muted"
            />
          </div>

          <!-- Screen swap: the last live frame, held in place while the native
               view is hidden so a dropdown doesn't blank the artifact out. -->
          <img
            v-if="screenshotUri"
            :src="screenshotUri"
            alt=""
            class="pointer-events-none absolute inset-0 z-2 size-full object-contain"
          />
        </div>

        <!-- svg / markdown / mermaid render inline, straight in the renderer —
             no WebContentsView, so every one of them is sanitized or parsed
             before it reaches the DOM (WS14-6). -->
        <div
          v-else-if="contentLoading"
          class="flex flex-1 items-center justify-center"
        >
          <UIcon
            name="i-tabler-loader-2"
            class="size-8 animate-spin text-muted"
          />
        </div>

        <PanelEmpty
          v-else-if="contentError"
          icon="i-tabler-file-x"
          title="Can't read this artifact"
          :description="contentError"
        />

        <ArtifactSvgView
          v-else-if="entry.meta.type === 'svg'"
          :source="content ?? ''"
        />

        <ArtifactMermaidView
          v-else-if="entry.meta.type === 'mermaid'"
          :source="content ?? ''"
        />

        <MarkdownViewer
          v-else-if="entry.meta.type === 'markdown'"
          :content="content ?? ''"
          @wikilink-click="(target, meta) => openDoc(target, { newPanel: meta.aux?.newPanel })"
        />

        <!-- Unreachable through the store (it validates on ingest and on read),
             but a hand-edited `meta.json` should say what went wrong. -->
        <PanelEmpty
          v-else
          icon="i-tabler-file-unknown"
          title="Can't render this artifact"
          :description="unsupportedArtifactTypeMessage(entry.meta.type)"
        />
      </template>

      <!-- Nothing bound (e.g. spawned without an artifactId param) — the empty
           state doubles as the artifact browser, so the panel is a way *in*
           rather than a dead end (WS14-10). -->
      <ArtifactEmptyState
        v-else
        :instance-id="instanceId"
      />

      <ArtifactRefineDialog
        v-if="entry?.meta"
        v-model:open="refineOpen"
        :title="entry.meta.title"
        :from-version="entry.version"
        :submitting="starting"
        @submit="startRefine"
      />

      <CommandPickerModal
        v-if="entry"
        v-model:open="comparePickerOpen"
        :title="`Compare v${entry.version} with…`"
        description="Select a revision to diff against the current version"
        placeholder="Search versions to compare…"
        :groups="compareGroups"
        empty-text="No other versions"
        @select="onComparePicked"
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { notifyError } from '@renderer/utils/notifyError'
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import type { DockviewPanelApi } from 'dockview-core'
import type {
  AlertProps,
  CommandPaletteGroup,
  CommandPaletteItem,
  DropdownMenuItem
} from '@nuxt/ui'
import { paletteFuse, usePaletteGroups } from '@renderer/composables/usePaletteGroups'
import CommandPickerModal from '../shared/CommandPickerModal.vue'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import PanelScopeDeck from './_shared/PanelScopeDeck.vue'
import ArtifactEmptyState from './artifacts/ArtifactEmptyState.vue'
import ArtifactRefineDialog from './artifacts/ArtifactRefineDialog.vue'
import ArtifactSvgView from './artifacts/ArtifactSvgView.vue'
import ArtifactMermaidView from './artifacts/ArtifactMermaidView.vue'
import MarkdownViewer from '../shared/markdown/MarkdownViewer.vue'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import {
  getArtifactEntry,
  ensureArtifactLoaded,
  setArtifactVersion
} from '@renderer/composables/useArtifactPanel'
import { useArtifactContent } from '@renderer/composables/useArtifactContent'
import {
  artifactRefineRequests,
  hydrateArtifactRefine,
  useArtifactRefine
} from '@renderer/composables/useArtifactRefine'
import { useArtifactVersionActions } from '@renderer/composables/useArtifactVersionActions'
import { useArtifactView } from '@renderer/composables/useArtifactView'
import { unsupportedArtifactTypeMessage, type ArtifactRefineTarget } from '@shared/artifacts'
import { useWidgetCreation } from '@renderer/composables/useWidgetCreation'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { useLayoutStore } from '@renderer/stores/layout'
import { useArtifactDeckSource } from '@renderer/composables/useArtifactDeckSource'
import { useScopeDeckKey } from '@renderer/composables/useScopeDeck'

const props = defineProps<{
  params: {
    api: DockviewPanelApi
    params: Record<string, unknown>
  }
}>()

const toast = useToast()
const layout = useLayoutStore()
const { openDoc } = useWikiPanel()
const grid = useSpaceGrid()
const { startWidgetCreation } = useWidgetCreation()

const instanceId = computed(() => props.params?.api?.id ?? '')
const entry = computed(() => getArtifactEntry(instanceId.value))

const deckOpen = ref(false)
const {
  groups: deckGroups,
  items: deckItems,
  open: openFromDeck
} = useArtifactDeckSource(
  () => instanceId.value,
  () => deckOpen.value
)
const { onKeydown: onDeckKey, hint: deckKeyHint } = useScopeDeckKey(
  'artifacts.openScopeDeck',
  () => instanceId.value
)
const hydrating = ref(false)

/** Only `html` mounts a web view; the rest render in the renderer (WS14-6). */
const isHtml = computed(() => entry.value?.meta?.type === 'html')

const viewAreaRef = ref<HTMLElement | null>(null)

/**
 * Hidden while this panel is an inactive tab in its group — otherwise the
 * overlay would paint straight over whichever sibling panel is showing.
 *
 * `isVisible`, **not** `isActive`. Dockview defines active as
 * `group.api.isActive && isPanelVisible` (dockviewPanel.ts `runEvents`), so
 * `isActive` goes false the moment focus lands in any other group — clicking a
 * terminal would blank the artifact until you clicked back into it. `isVisible`
 * is the selected-tab-in-its-group signal this actually wants, and it is
 * indifferent to focus.
 */
const panelVisible = ref(props.params?.api?.isVisible ?? true)
let disposeVisibilityWatch: { dispose: () => void } | null = null

/**
 * The controller registers watchers and window listeners, so it is created
 * unconditionally in setup rather than lazily once the type resolves. It only
 * mounts a view while `artifactId` is non-null, which the `isHtml` guard below
 * ensures for every other artifact type.
 */
const view = useArtifactView({
  artifactId: computed(() => (isHtml.value ? (entry.value?.artifactId ?? null) : null)),
  version: computed(() => entry.value?.version ?? null),
  areaRef: viewAreaRef,
  panelVisible
})

const { ready: viewReady, error: viewError, lastBlocked: blocked, screenshotUri } = view
const capturing = ref(false)

/**
 * Inline types need the source text itself. `html` is excluded: its bytes go
 * straight to the web view over `kleron-artifact://` and pulling them into the
 * renderer would be a pointless copy of a whole page.
 */
const {
  content,
  loading: contentLoading,
  error: contentError,
  reload: reloadContent
} = useArtifactContent(
  computed(() => (isHtml.value ? null : (entry.value?.artifactId ?? null))),
  computed(() => entry.value?.version ?? null)
)

/** Reload means "re-run the page" for html and "re-read the file" inline. */
function reload(): void {
  if (isHtml.value) view.reload()
  else void reloadContent()
}

// ── Version history (WS14-8) ────────────────────────────────────────────────

/**
 * Newest first — the switcher is overwhelmingly used to step *back* from the
 * latest, and a long history should not push v1 off the top of the menu.
 */
const versions = computed(() => [...(entry.value?.meta?.versions ?? [])].reverse())
const latestVersion = computed(() => entry.value?.meta?.versions.at(-1)?.version ?? 0)
const onLatest = computed(() => entry.value?.version === latestVersion.value)

/** "v3 of 3" — position in the history, not just the number. */
const versionLabel = computed(() => `v${entry.value?.version ?? 0} of ${versions.value.length}`)

function selectVersion(version: number): void {
  setArtifactVersion(instanceId.value, version)
}

/** A bare list of version numbers says nothing about which one you want. */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function versionSubtitle(created: string, bytes?: number, deltaBytes?: number): string | undefined {
  const parts: string[] = []
  const date = new Date(created)
  if (!Number.isNaN(date.getTime())) parts.push(date.toLocaleString())
  if (typeof bytes === 'number' && bytes >= 0) {
    const size = formatBytes(bytes)
    if (typeof deltaBytes === 'number' && deltaBytes !== 0) {
      const sign = deltaBytes > 0 ? '+' : '−'
      parts.push(`${size} (${sign}${formatBytes(Math.abs(deltaBytes))})`)
    } else {
      parts.push(size)
    }
  }
  return parts.join(' · ') || undefined
}

const versionPopoverOpen = ref(false)
const versionSearch = ref('')
watch(versionPopoverOpen, (isOpen) => {
  if (!isOpen) versionSearch.value = ''
})

interface ArtifactVersionItem extends CommandPaletteItem {
  version: number
  isLatest: boolean
  active: boolean
}

const versionFuse = paletteFuse(['label', 'description'])

const {
  groups: versionPaletteGroups,
  refreshing: versionsRefreshing,
  listClass: versionListClass
} = usePaletteGroups<CommandPaletteItem>({
  open: () => versionPopoverOpen.value,
  view: [() => versionSearch.value],
  build: () => [
    {
      id: 'versions',
      label: `Versions (${versions.value.length})`,
      items: versions.value.map((v) => ({
        label: `v${v.version}`,
        description: versionSubtitle(v.created, v.bytes),
        icon: 'i-tabler-history',
        version: v.version,
        isLatest: v.version === latestVersion.value,
        active: v.version === entry.value?.version
      }))
    }
  ]
})

function onVersionPaletteSelect(item: unknown): void {
  const picked = item as ArtifactVersionItem | undefined
  if (!picked?.version) return
  selectVersion(picked.version)
  versionPopoverOpen.value = false
}

const comparePickerOpen = ref(false)

const compareGroups = computed<CommandPaletteGroup<ArtifactVersionItem>[]>(() => {
  const current = entry.value
  if (!current) return []
  const currentBytes = versions.value.find((v) => v.version === current.version)?.bytes
  const others = versions.value.filter((v) => v.version !== current.version)
  return [
    {
      id: 'compare',
      label: `Compare v${current.version} with`,
      items: others.map((v) => ({
        label: `v${v.version}${v.version === latestVersion.value ? ' · latest' : ''}`,
        description: versionSubtitle(
          v.created,
          v.bytes,
          typeof currentBytes === 'number' ? v.bytes - currentBytes : undefined
        ),
        icon: 'i-tabler-git-compare',
        version: v.version,
        isLatest: v.version === latestVersion.value,
        active: false
      }))
    }
  ]
})

function onComparePicked(item: CommandPaletteItem): void {
  const current = entry.value
  const target = (item as ArtifactVersionItem).version
  if (!current || !target) return
  void runVersionAction(compareVersions(current.artifactId, current.version, target))
}

const { compareVersions, openVersionSource } = useArtifactVersionActions()

async function runVersionAction(action: Promise<string | null>): Promise<void> {
  try {
    const error = await action
    if (error) notifyError({ title: 'Artifact version action failed', description: error })
  } catch (error) {
    notifyError({ title: 'Artifact version action failed', error })
  }
}

/**
 * "Compare with" pins one side to whatever the switcher is showing, so any two
 * revisions are reachable without an overflowing submenu.
 */
const actionItems = computed<DropdownMenuItem[][]>(() => {
  const current = entry.value
  if (!current) return []

  const groups: DropdownMenuItem[][] = [
    [
      {
        label: 'Open source in Editor',
        icon: 'i-tabler-file-code',
        onSelect: () =>
          void runVersionAction(openVersionSource(current.artifactId, current.version))
      }
    ]
  ]

  // §4.6 item 1: the artifact is the authoring loop; a widget keeps the result.
  if (current.meta?.type === 'html' && layout.isPanelAvailable('widget')) {
    groups.push([
      {
        label: 'Make this a widget…',
        icon: 'i-tabler-puzzle',
        onSelect: () =>
          void startWidgetCreation({
            artifact: {
              id: current.artifactId,
              title: current.meta?.title ?? 'Artifact',
              version: current.version
            },
            spaceId: grid?.spaceId
          })
      }
    ])
  }

  const others = versions.value.filter((v) => v.version !== current.version)
  if (others.length > 0) {
    groups.push([
      {
        label: `Compare v${current.version} with…`,
        icon: 'i-tabler-git-compare',
        onSelect: () => {
          comparePickerOpen.value = true
        }
      }
    ])
  }

  return groups
})

// ── Refine with… (WS14-11) ──────────────────────────────────────────────────

const refineOpen = ref(false)
const starting = ref(false)

const refine = useArtifactRefine(computed(() => entry.value?.artifactId ?? null))
const { run: refineRun, running: refineRunning } = refine

/**
 * One alert covering the whole lifecycle. The failure and cancellation copy is
 * the point of it: a run that produced nothing has to say so, since the panel
 * otherwise looks identical either way.
 */
const refineNotice = computed(
  (): {
    icon: string
    color: AlertProps['color']
    description: string
    actions?: AlertProps['actions']
  } => {
    const current = refineRun.value
    if (current?.status === 'running') {
      return {
        icon: 'i-tabler-loader-2',
        color: 'info',
        description: `Refining v${current.fromVersion} with ${current.target}…`,
        actions: [
          {
            label: 'Cancel',
            color: 'neutral',
            variant: 'subtle',
            onClick: () =>
              refine.cancel().catch((error: unknown) => {
                notifyError({ title: "Couldn't cancel the refine run", error })
              })
          }
        ]
      }
    }
    if (current?.status === 'failed') {
      return {
        icon: 'i-tabler-alert-circle',
        color: 'error',
        description: `Refinement failed — ${current.error ?? 'the model returned nothing usable'}. v${current.fromVersion} is unchanged.`
      }
    }
    if (current?.status === 'cancelled') {
      return {
        icon: 'i-tabler-ban',
        color: 'neutral',
        description: `Refinement cancelled. v${current.fromVersion} is unchanged.`
      }
    }
    if (current?.unchanged) {
      return {
        icon: 'i-tabler-equal',
        color: 'warning',
        description: `${current.target} returned the same document — no new version was added.`
      }
    }
    return {
      icon: 'i-tabler-check',
      color: 'success',
      description: `${current?.target ?? 'The model'} produced v${current?.version ?? ''}.`
    }
  }
)

async function startRefine(payload: ArtifactRefineTarget & { instruction: string }): Promise<void> {
  const current = entry.value
  if (!current) return

  starting.value = true
  try {
    await refine.start({ ...payload, artifactId: current.artifactId, version: current.version })
    refineOpen.value = false
  } catch (err) {
    notifyError({ title: 'Refine', error: err })
  } finally {
    starting.value = false
  }
}

// Palette entry (`artifact:refine`) drives whichever panel is active.
watch(
  () => artifactRefineRequests(instanceId.value),
  (count, previous) => {
    if (count > (previous ?? 0) && entry.value?.meta) refineOpen.value = true
  }
)

onMounted(async () => {
  disposeVisibilityWatch = props.params?.api?.onDidVisibilityChange?.((e) => {
    panelVisible.value = e.isVisible
  })

  // A run started before this panel existed (or before it was re-opened) is
  // still main's; adopt it rather than showing an idle header.
  if (entry.value?.artifactId) void hydrateArtifactRefine(entry.value.artifactId)

  // Re-open / layout-restore: rebind from the persisted artifactId if needed.
  if (entry.value) return
  const artifactId = props.params?.params?.artifactId
  if (typeof artifactId !== 'string') return

  hydrating.value = true
  try {
    await ensureArtifactLoaded(instanceId.value, artifactId)
  } finally {
    hydrating.value = false
  }
  void hydrateArtifactRefine(artifactId)
})

onBeforeUnmount(() => {
  disposeVisibilityWatch?.dispose()
})

// ── Toolbar actions ─────────────────────────────────────────────────────────

type ToolbarResult = { saved: boolean; path?: string; error?: string }

/** Toast a toolbar action's outcome, including an IPC call that rejected. */
async function report(
  action: string,
  pending: ToolbarResult | Promise<ToolbarResult>
): Promise<void> {
  let result: ToolbarResult
  try {
    result = await pending
  } catch (error) {
    notifyError({ title: `${action} failed`, error })
    return
  }
  if (result.error) {
    notifyError({ title: `${action} failed`, description: result.error })
    return
  }
  // `saved: false` with no error is a cancelled dialog — say nothing.
  if (!result.saved) return
  toast.add({
    title: action,
    description: result.path,
    color: 'success',
    icon: 'i-tabler-check'
  })
}

async function openExternal(): Promise<void> {
  const current = entry.value
  if (!current) return
  await report(
    'Opened in browser',
    window.api.artifactsOpenExternal(current.artifactId, current.version)
  )
}

async function saveAs(): Promise<void> {
  const current = entry.value
  if (!current) return
  await report('Artifact saved', window.api.artifactsSaveAs(current.artifactId, current.version))
}

async function saveScreenshot(): Promise<void> {
  const current = entry.value
  if (!current) return

  capturing.value = true
  try {
    const dataUri = await view.capture()
    if (!dataUri) {
      await report('Screenshot', { saved: false, error: 'The artifact view is not ready yet.' })
      return
    }
    await report(
      'Screenshot saved',
      window.api.artifactsSaveScreenshot(current.artifactId, dataUri)
    )
  } catch (error) {
    notifyError({ title: "Couldn't capture the artifact", error })
  } finally {
    capturing.value = false
  }
}
</script>
