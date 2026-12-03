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

    <WikiMissingAnchors
      v-if="specChips.missing.length > 0"
      :groups="specChips.missing"
    />

    <WikiBacklinks
      v-if="showBacklinks && currentPath"
      :target="backlinkTarget"
      @navigate="(p, t) => emit('navigate', p, t)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { WikiTab } from '@renderer/types/wiki'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useAppStore } from '@renderer/stores/app'
import { WIKI_DIR } from '@shared/wiki'
import type { WikilinkResolver } from '@renderer/utils/markdownWikilink'
import { parseFrontmatter, type FrontmatterEntry } from '@renderer/utils/frontmatter'
import { getWikiScroll, saveWikiScroll } from '@renderer/utils/wikiScrollMemory'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import DocToc from '../_shared/DocToc.vue'
import WikiFrontmatter from './WikiFrontmatter.vue'
import WikiBacklinks from './WikiBacklinks.vue'
import WikiMissingAnchors from './WikiMissingAnchors.vue'
import WikiSectionChip from './WikiSectionChip.vue'
import { findAnchorElement, useSpecChips } from '@renderer/composables/useSpecChips'
import { useDetachedMounts } from '@renderer/composables/useDetachedMounts'
import { onlyShown } from '@renderer/composables/spaceScope'
import { pendingWikiAnchor } from '@renderer/composables/useWikiPanel'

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

// ── Section chips (K32) ─────────────────────────────────────────────────────
// The body is v-html, so each chip is mounted into a host span appended to its
// anchor's element. A re-render wipes the hosts with the HTML; a board change
// keeps the HTML, so stale hosts are removed before placing again.
const specChips = useSpecChips(
  () => currentPath.value,
  () => docBody.value
)
const chipMounts = useDetachedMounts()

function placeChips(): void {
  chipMounts.unmountAll()
  const root = viewerContentEl.value
  if (!root) return
  for (const stale of root.querySelectorAll('[data-spec-chip]')) stale.remove()
  for (const group of specChips.value.found) {
    const el = findAnchorElement(root, group)
    if (!el) continue
    const host = document.createElement('span')
    host.dataset.specChip = ''
    host.dataset.tocSkip = ''
    host.className = 'ms-2 inline-flex align-middle'
    el.append(host)
    chipMounts.mount(host, h(WikiSectionChip, { group }))
  }
}

watch([viewerRebuildKey, () => specChips.value.found], () => void nextTick(placeChips))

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

/**
 * Scroll to the anchor a card's spec link asked for (useWikiPanel.openSpecRef),
 * once this doc has rendered. Wins over the remembered offset. Returns whether
 * it scrolled.
 */
function revealPendingAnchor(): boolean {
  const pending = pendingWikiAnchor.value
  const root = viewerContentEl.value
  if (!pending || pending.path !== currentPath.value || !root || !docBody.value) return false
  pendingWikiAnchor.value = null
  const el = findAnchorElement(root, pending.anchor)
  if (!el) return false
  scrollToAnchor(el)
  return true
}

/** How long a revealed anchor is held in place while the reader settles. */
const ANCHOR_SETTLE_MS = 1500
let anchorObserver: ResizeObserver | null = null

/**
 * Scroll `el` to the top, and hold it there while the reader settles: the
 * footers (missing anchors, backlinks) render after the body and shrink the
 * scroller, which would leave an anchor near the end short of its spot. A
 * scroll by the user ends the hold.
 */
function scrollToAnchor(el: HTMLElement): void {
  anchorObserver?.disconnect()
  el.scrollIntoView({ block: 'start' })
  scrollRestored = true
  persistScroll()
  const scroller = scrollContainer.value
  if (!scroller) return
  let placed = scroller.scrollTop
  const observer = new ResizeObserver(() => {
    if (scroller.scrollTop !== placed) {
      observer.disconnect()
      return
    }
    el.scrollIntoView({ block: 'start' })
    placed = scroller.scrollTop
    persistScroll()
  })
  observer.observe(scroller)
  anchorObserver = observer
  setTimeout(() => observer.disconnect(), ANCHOR_SETTLE_MS)
}

// Restore once the real document body renders (the viewer bumps rebuildKey from
// 0 → 1 when content first appears, and again on any later reload).
watch(viewerRebuildKey, () =>
  nextTick(() => {
    if (!revealPendingAnchor()) restoreScroll()
  })
)

// The doc may already be open and rendered when a spec link targets it.
watch(pendingWikiAnchor, () => void nextTick(revealPendingAnchor))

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
  anchorObserver?.disconnect()
  if (saveTimer) clearTimeout(saveTimer)
  scrollContainer.value?.removeEventListener('scroll', onScroll)
  if (scrollRestored) persistScroll()
})

// ── Wikilink click delegation ──────────────────────────────────────────────
function buildWikiPath(name: string): string {
  const root = appStore.currentProject?.path ?? ''
  return `${root}/${WIKI_DIR}/${name}.md`
}

async function onWikilinkClick(
  target: string,
  meta: { heading?: string; ctrlKey: boolean }
): Promise<void> {
  let result
  try {
    result = await window.api.wikiResolveLink(target)
  } catch {
    return
  }

  if (result.status !== 'broken' && result.target) {
    fire(result.target.path, result.target.title, meta.ctrlKey)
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
    fire(path, created.title, meta.ctrlKey)
  } catch {
    /* creation failed — leave the user in place */
  }
}

function fire(path: string, title: string | undefined, newTab: boolean): void {
  if (!path) return
  if (newTab) emit('navigate-new-tab', path, title)
  else emit('navigate', path, title)
}
</script>

<style>
/* ---------------------------------------------------------------------------
 * Wiki typography. Scoped CSS is intentionally NOT used here: the markdown is
 * injected via v-html, so styles must reach into raw generated HTML (headings,
 * callouts, wikilink spans) which scoped data-attributes would not match.
 * ------------------------------------------------------------------------- */
.wiki-prose {
  color: var(--ui-text);
  line-height: 1.7;
  font-size: 0.95rem;
}

.wiki-prose h1,
.wiki-prose h2,
.wiki-prose h3,
.wiki-prose h4 {
  font-weight: 650;
  line-height: 1.3;
  scroll-margin-top: 1rem;
  color: var(--ui-text-highlighted);
}
.wiki-prose h1 {
  font-size: 1.7rem;
  margin: 0 0 1rem;
  padding-bottom: 0.4rem;
  border-bottom: 1px solid var(--ui-border);
}
.wiki-prose h2 {
  font-size: 1.35rem;
  margin: 1.8rem 0 0.8rem;
  padding-bottom: 0.3rem;
  border-bottom: 1px solid var(--ui-border-muted, var(--ui-border));
}
.wiki-prose h3 {
  font-size: 1.12rem;
  margin: 1.4rem 0 0.6rem;
}
.wiki-prose h4 {
  font-size: 1rem;
  margin: 1.2rem 0 0.5rem;
}

.wiki-prose p {
  margin: 0.7rem 0;
}
.wiki-prose ul,
.wiki-prose ol {
  margin: 0.7rem 0;
  padding-left: 1.5rem;
}
.wiki-prose ul {
  list-style: disc;
}
.wiki-prose ul ul {
  list-style: circle;
}
.wiki-prose ul ul ul {
  list-style: square;
}
.wiki-prose ol {
  list-style: decimal;
}
.wiki-prose ol ol {
  list-style: lower-alpha;
}
.wiki-prose ol ol ol {
  list-style: lower-roman;
}
.wiki-prose li {
  margin: 0.25rem 0;
}
.wiki-prose li > ul,
.wiki-prose li > ol {
  margin: 0.25rem 0;
}
.wiki-prose a {
  color: var(--ui-primary);
  text-decoration: none;
}
.wiki-prose a:hover {
  text-decoration: underline;
}
.wiki-prose hr {
  margin: 1.5rem 0;
  border: none;
  border-top: 1px solid var(--ui-border);
}
.wiki-prose blockquote {
  margin: 0.9rem 0;
  padding: 0.2rem 0 0.2rem 1rem;
  border-left: 3px solid var(--ui-border-accented, var(--ui-border));
  color: var(--ui-text-muted);
}
.wiki-prose table {
  border-collapse: collapse;
  margin: 1rem 0;
  font-size: 0.9rem;
}
.wiki-prose th,
.wiki-prose td {
  border: 1px solid var(--ui-border);
  padding: 0.4rem 0.7rem;
  text-align: left;
}
.wiki-prose th {
  background: var(--ui-bg-elevated);
  font-weight: 600;
}
.wiki-prose code:not(pre code) {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.85em;
  background: var(--ui-bg-elevated);
  padding: 0.1rem 0.35rem;
  border-radius: 0.3rem;
}
.wiki-prose pre {
  margin: 0.9rem 0;
  padding: 0.9rem 1rem;
  border-radius: 0.5rem;
  overflow-x: auto;
  font-size: 0.85rem;
}
.wiki-prose img {
  max-width: 100%;
  border-radius: 0.4rem;
}

/* ── Wikilinks ───────────────────────────────────────────────────────────── */
.wiki-prose .wiki-link {
  cursor: pointer;
  border-radius: 0.25rem;
  padding: 0 0.15rem;
  text-decoration: none;
  transition:
    background-color 0.12s,
    color 0.12s;
}
.wiki-prose .wiki-link--wiki {
  color: var(--ui-primary);
}
.wiki-prose .wiki-link--card {
  color: var(--ui-color-secondary-500, var(--ui-primary));
}
.wiki-prose .wiki-link--wiki:hover,
.wiki-prose .wiki-link--card:hover {
  background: var(--ui-bg-elevated);
  text-decoration: underline;
}
.wiki-prose .wiki-link--broken {
  color: var(--ui-error);
  text-decoration: underline dotted;
  text-underline-offset: 2px;
}
.wiki-prose .wiki-link--unknown {
  color: var(--ui-text-muted);
  text-decoration: underline dotted;
  text-underline-offset: 2px;
}

/* ── Callouts ────────────────────────────────────────────────────────────── */
.wiki-prose .wiki-callout {
  margin: 1rem 0;
  padding: 0.75rem 1rem;
  border-radius: 0.5rem;
  border: 1px solid var(--ui-border);
  border-left: 4px solid var(--ui-primary);
  background: var(--ui-bg-elevated);
}
.wiki-prose .wiki-callout__title {
  margin: 0 0 0.3rem;
  font-weight: 600;
  color: var(--ui-text-highlighted);
}
.wiki-prose .wiki-callout__body > :first-child {
  margin-top: 0;
}
.wiki-prose .wiki-callout__body > :last-child {
  margin-bottom: 0;
}
.wiki-prose .wiki-callout--warning,
.wiki-prose .wiki-callout--caution {
  border-left-color: var(--ui-warning);
}
.wiki-prose .wiki-callout--danger,
.wiki-prose .wiki-callout--error,
.wiki-prose .wiki-callout--bug {
  border-left-color: var(--ui-error);
}
.wiki-prose .wiki-callout--tip,
.wiki-prose .wiki-callout--success,
.wiki-prose .wiki-callout--note {
  border-left-color: var(--ui-success);
}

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
