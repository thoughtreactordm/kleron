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
        @wikilink-click="onWikilinkClick"
      />

      <!-- Right-rail TOC -->
      <Transition name="wiki-aside-r">
        <WikiToc
          v-if="showToc"
          :container="viewerContentEl"
          :rebuild-key="viewerRebuildKey"
        />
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
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { WikiTab } from '@renderer/types/wiki'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useAppStore } from '@renderer/stores/app'
import { WIKI_DIR } from '@shared/wiki'
import type { WikilinkResolver } from '@renderer/utils/markdownWikilink'
import { parseFrontmatter, type FrontmatterEntry } from '@renderer/utils/frontmatter'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import WikiToc from './WikiToc.vue'
import WikiFrontmatter from './WikiFrontmatter.vue'
import WikiBacklinks from './WikiBacklinks.vue'

const props = defineProps<{
  tab: WikiTab
  showToc: boolean
  showMeta: boolean
  showBacklinks: boolean
}>()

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
  } catch {
    docBody.value = '_Could not read this document._'
    frontmatter.value = []
  }
}

void loadDoc()

watch(currentPath, () => void loadDoc())

const offWiki = window.api.onWikiChanged(() => void loadDoc())
onBeforeUnmount(() => offWiki())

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
  color: var(--ui-color-error-500, #ef4444);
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
  border-left-color: var(--ui-color-warning-500, #f59e0b);
}
.wiki-prose .wiki-callout--danger,
.wiki-prose .wiki-callout--error,
.wiki-prose .wiki-callout--bug {
  border-left-color: var(--ui-color-error-500, #ef4444);
}
.wiki-prose .wiki-callout--tip,
.wiki-prose .wiki-callout--success,
.wiki-prose .wiki-callout--note {
  border-left-color: var(--ui-color-success-500, var(--ui-primary));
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
