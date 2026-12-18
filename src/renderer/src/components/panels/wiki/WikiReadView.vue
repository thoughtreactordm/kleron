<template>
  <div class="wiki-read-view flex h-full min-h-0 flex-col overflow-hidden">
    <div class="flex min-h-0 flex-1 overflow-hidden">
      <!-- Left-rail frontmatter metadata -->
      <Transition name="wiki-aside-l">
        <WikiFrontmatter
          v-if="showMeta"
          :entries="frontmatter"
        />
      </Transition>

      <!-- Rendered document -->
      <MarkdownViewer
        ref="viewerRef"
        :content="docBody"
        :wikilink-resolver="resolver"
        :auto-reset-scroll="false"
        @wikilink-click="onWikilinkClick"
      />

      <!-- Right-rail TOC -->
      <Transition name="wiki-aside-r">
        <div
          v-if="showToc"
          class="shrink-0 w-56 overflow-hidden border-l border-default"
        >
          <!-- Fixed-width inner so content never reflows while the rail animates -->
          <DocToc
            class="w-56"
            :container="viewerContentEl"
            :scroll-root="scrollContainer"
            :rebuild-key="viewerRebuildKey"
          />
        </div>
      </Transition>
    </div>

    <WikiBacklinks
      v-if="showBacklinks && currentPath"
      :target="backlinkTarget"
      @navigate="(p, t) => emit('navigate', p, t)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { WikiTab } from '@renderer/types/wiki'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useAppStore } from '@renderer/stores/app'
import { WIKI_DIR } from '@shared/wiki'
import type { WikilinkClickMeta, WikilinkResolver } from '@renderer/utils/markdownWikilink'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { parseFrontmatter, type FrontmatterEntry } from '@renderer/utils/frontmatter'
import { getWikiScroll, saveWikiScroll } from '@renderer/utils/wikiScrollMemory'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import DocToc from '../_shared/DocToc.vue'
import WikiFrontmatter from './WikiFrontmatter.vue'
import WikiBacklinks from './WikiBacklinks.vue'
import { onlyShown } from '@renderer/composables/spaceScope'

const props = withDefaults(
  defineProps<{
    tab: WikiTab
    showToc: boolean
    showMeta: boolean
    showBacklinks: boolean
    /** Whether this reader's Dockview panel is the active tab in its group. */
    panelActive?: boolean
  }>(),
  { panelActive: true }
)

const emit = defineEmits<{
  navigate: [path: string, title?: string]
  'navigate-new-tab': [path: string, title?: string]
}>()

const wikiIndex = useWikiIndex()
const appStore = useAppStore()
const { openWiki } = useWikiPanel()

const viewerRef = ref<InstanceType<typeof MarkdownViewer> | null>(null)
const docBody = ref('')
const frontmatter = ref<FrontmatterEntry[]>([])

const viewerContentEl = computed(() => viewerRef.value?.contentEl ?? null)
const viewerRebuildKey = computed(() => viewerRef.value?.rebuildKey ?? 0)

const currentPath = computed(() => props.tab.history[props.tab.historyIndex] ?? '')

const backlinkTarget = computed(() => {
  const p = currentPath.value
  if (!p) return ''
  const file = p.split(/[\\/]/).pop() ?? ''
  return file.replace(/\.md$/i, '')
})

const resolver = computed<WikilinkResolver | undefined>(() => {
  if (!wikiIndex.ready.value) return undefined
  void wikiIndex.entries.value
  return (target: string) => wikiIndex.resolveSync(target)
})

const FRONTMATTER_RE = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/

function stripFrontmatter(raw: string): string {
  return raw.replace(FRONTMATTER_RE, '')
}

async function loadDoc(): Promise<void> {
  const path = currentPath.value
  if (!path) {
    docBody.value = ''
    frontmatter.value = []
    return
  }
  try {
    const raw = await window.api.fsReadFile(path)
    docBody.value = stripFrontmatter(raw)
    frontmatter.value = parseFrontmatter(raw)
  } catch (err) {
    console.warn('[wiki:read] could not read the document', err)
    docBody.value = '_Could not read this document._'
    frontmatter.value = []
  }
}

void loadDoc()

watch(currentPath, () => void loadDoc())

useIpcListener(
  window.api.onWikiChanged,
  onlyShown(() => void loadDoc())
)

// ── Scroll position memory ──────────────────────────────────────────────────
// The reader is remounted per doc (keyed in WikiPanel), so this instance owns a
// single doc's scroll. We persist the offset per project + doc and restore it
// once the body has laid out — restoring before layout lands at 0 or the wrong
// spot. autoResetScroll is disabled on the viewer so its scroll-to-top doesn't
// clobber the restored offset.
const scrollContainer = computed<HTMLElement | null>(() => viewerRef.value?.scrollEl ?? null)
let scrollRestored = false
let saveTimer: ReturnType<typeof setTimeout> | null = null

function projectPath(): string {
  return appStore.currentProject?.path ?? ''
}

function restoreScroll(): void {
  const el = scrollContainer.value
  const path = currentPath.value
  // Bail if the container isn't attached/laid out yet (e.g. Dockview hasn't
  // finished re-attaching the panel) — setting scrollTop there would be lost.
  if (!el || !el.isConnected || !path) return
  const saved = getWikiScroll(projectPath(), path)
  const max = Math.max(0, el.scrollHeight - el.clientHeight)
  el.scrollTop = Math.min(saved, max)
  scrollRestored = true
}

function persistScroll(): void {
  const el = scrollContainer.value
  // Skip while detached (e.g. a pending save firing after Dockview has pulled the
  // panel out of the DOM) — scrollTop reads 0 there and would clobber the offset.
  if (!el || !el.isConnected || !currentPath.value) return
  saveWikiScroll(projectPath(), currentPath.value, el.scrollTop)
}

function onScroll(): void {
  // Ignore events until the saved offset has been reapplied, so an early scroll
  // (e.g. a layout reflow) can't overwrite the remembered position with 0.
  if (!scrollRestored || saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    persistScroll()
  }, 150)
}

// Restore once the real document body renders (the viewer bumps rebuildKey from
// 0 → 1 when content first appears, and again on any later reload).
watch(viewerRebuildKey, () => nextTick(restoreScroll))

watch(scrollContainer, (el, prev) => {
  prev?.removeEventListener('scroll', onScroll)
  el?.addEventListener('scroll', onScroll, { passive: true })
})

// A Dockview tab switch keeps this component mounted but detaches/re-attaches the
// panel DOM, which resets the scroll container to 0 without any remount or content
// re-render. Capture the offset as the panel goes inactive (still attached here)
// and re-apply it once it becomes active again.
watch(
  () => props.panelActive,
  (active) => {
    // On re-activation wait for Dockview to re-attach the DOM and the browser to
    // lay it out (nextTick → rAF) before re-applying the offset.
    if (active) void nextTick(() => requestAnimationFrame(restoreScroll))
    else persistScroll()
  }
)

onBeforeUnmount(() => {
  if (saveTimer) clearTimeout(saveTimer)
  scrollContainer.value?.removeEventListener('scroll', onScroll)
  if (scrollRestored) persistScroll()
})

// ── Wikilink click delegation ──────────────────────────────────────────────
function buildWikiPath(name: string): string {
  const root = appStore.currentProject?.path ?? ''
  return `${root}/${WIKI_DIR}/${name}.md`
}

async function onWikilinkClick(target: string, meta: WikilinkClickMeta): Promise<void> {
  let result
  try {
    result = await window.api.wikiResolveLink(target)
  } catch {
    return
  }

  if (result.status !== 'broken' && result.target) {
    fire(result.target.path, result.target.title, meta)
    return
  }

  try {
    const created = await window.api.wikiCreate({ title: target })
    let path = buildWikiPath(created.name)
    try {
      const re = await window.api.wikiResolveLink(target)
      if (re.target?.path) path = re.target.path
    } catch {
      /* keep derived path */
    }
    fire(path, created.title, meta)
  } catch {
    /* creation failed — leave the user in place */
  }
}

function fire(path: string, title: string | undefined, meta: WikilinkClickMeta): void {
  if (!path) return
  // Middle-click (Q5) leaves this tab where it is: focus or open the doc in a
  // tab of its own, or in a new Wiki panel with Shift.
  if (meta.aux) openWiki(path, { newPanel: meta.aux.newPanel })
  else if (meta.ctrlKey) emit('navigate-new-tab', path, title)
  else emit('navigate', path, title)
}
</script>

<style>
/* ---------------------------------------------------------------------------
 * Aside open/close transitions — the frontmatter rail (left) and TOC rail
 * (right) slide + fade from their docked edge while their width collapses, so
 * the central MarkdownViewer reflows smoothly instead of snapping. Global (not
 * scoped) so the <Transition> classes reach the aside components' root nodes.
 * ------------------------------------------------------------------------- */
.wiki-aside-l-enter-active,
.wiki-aside-l-leave-active,
.wiki-aside-r-enter-active,
.wiki-aside-r-leave-active {
  transition:
    width 0.2s ease,
    opacity 0.2s ease;
  overflow: hidden;
}
.wiki-aside-l-enter-from,
.wiki-aside-l-leave-to,
.wiki-aside-r-enter-from,
.wiki-aside-r-leave-to {
  width: 0 !important;
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .wiki-aside-l-enter-active,
  .wiki-aside-l-leave-active,
  .wiki-aside-r-enter-active,
  .wiki-aside-r-leave-active {
    transition: none;
  }
}
</style>
