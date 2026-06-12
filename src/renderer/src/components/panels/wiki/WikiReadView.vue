<template>
  <div class="wiki-read-view flex h-full min-h-0 flex-col overflow-hidden">
    <div class="flex min-h-0 flex-1 overflow-hidden">
      <!-- Rendered document -->
      <div
        ref="scrollEl"
        class="min-w-0 flex-1 overflow-auto"
      >
        <article
          ref="contentEl"
          class="wiki-prose mx-auto max-w-3xl px-6 py-6"
          @click="onContentClick"
          @keydown.enter="onContentClick"
          v-html="html"
        />

        <WikiBacklinks
          v-if="showBacklinks && currentPath"
          :target="backlinkTarget"
          @navigate="(p, t) => emit('navigate', p, t)"
        />
      </div>

      <!-- Right-rail TOC -->
      <WikiToc
        v-if="showToc"
        :container="contentEl"
        :rebuild-key="rebuildKey"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { WikiTab } from '@renderer/types/wiki'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useAppStore } from '@renderer/stores/app'
import { WIKI_DIR } from '@shared/wiki'
import { currentTheme } from '@renderer/utils/shiki'
import { renderWikiMarkdown, syncWikiMarkdownTheme } from '@renderer/utils/markdownWikilink'
import WikiToc from './WikiToc.vue'
import WikiBacklinks from './WikiBacklinks.vue'

const props = defineProps<{
  tab: WikiTab
  showToc: boolean
  showBacklinks: boolean
}>()

const emit = defineEmits<{
  navigate: [path: string, title?: string]
  'navigate-new-tab': [path: string, title?: string]
}>()

const wikiIndex = useWikiIndex()
const appStore = useAppStore()

const scrollEl = ref<HTMLElement | null>(null)
const contentEl = ref<HTMLElement | null>(null)
const html = ref('')
// Bumped on every (re)render so WikiToc rebuilds its heading list + observer.
const rebuildKey = ref(0)

const currentPath = computed(() => props.tab.history[props.tab.historyIndex] ?? '')

/** Backlink lookup key = the doc's filename base (sans `.md`). */
const backlinkTarget = computed(() => {
  const p = currentPath.value
  if (!p) return ''
  const file = p.split(/[\\/]/).pop() ?? ''
  return file.replace(/\.md$/i, '')
})

// ── Frontmatter ────────────────────────────────────────────────────────────
// Obsidian/Kleron docs lead with a YAML `--- … ---` block; strip it for read
// rendering (the title/metadata surface via the toolbar + frontmatter UI).
const FRONTMATTER_RE = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/

function stripFrontmatter(raw: string): string {
  return raw.replace(FRONTMATTER_RE, '')
}

// ── Render ─────────────────────────────────────────────────────────────────
let docBody = ''

function render(): void {
  // resolveSync mirrors server precedence for STYLING only; click-time
  // navigation re-resolves authoritatively via window.api.wikiResolveLink.
  html.value = renderWikiMarkdown(docBody, (target) =>
    wikiIndex.ready.value ? wikiIndex.resolveSync(target) : 'unknown'
  )
  rebuildKey.value++
  void nextTick(() => {
    if (scrollEl.value) scrollEl.value.scrollTop = 0
  })
}

async function loadDoc(): Promise<void> {
  const path = currentPath.value
  if (!path) {
    docBody = ''
    html.value = ''
    return
  }
  try {
    const raw = await window.api.fsReadFile(path)
    docBody = stripFrontmatter(raw)
  } catch {
    docBody = '_Could not read this document._'
  }
  render()
}

// Ensure Shiki highlighting is wired into the wiki markdown instance, then load.
void syncWikiMarkdownTheme().finally(() => void loadDoc())

// Reload when the displayed path changes (history nav / tab switch).
watch(currentPath, () => void loadDoc())

// Re-render (no re-read) when the index mirror flips ready or its entries
// change — upgrades `unknown` wikilinks to resolved/broken styling in place.
watch([wikiIndex.ready, wikiIndex.entries], () => render())

// Re-highlight + re-render on theme change so code fences track the editor theme.
watch(currentTheme, () => {
  void syncWikiMarkdownTheme().finally(() => render())
})

// On-disk content edits to the open doc (saved from the edit view or externally).
const offWiki = window.api.onWikiChanged(() => void loadDoc())
onBeforeUnmount(() => offWiki())

// ── Wikilink click delegation ──────────────────────────────────────────────
function buildWikiPath(name: string): string {
  const root = appStore.currentProject?.path ?? ''
  return `${root}/${WIKI_DIR}/${name}.md`
}

async function onContentClick(event: MouseEvent | KeyboardEvent): Promise<void> {
  const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-wikilink-target]')
  if (!el) return
  event.preventDefault()

  const target = el.getAttribute('data-wikilink-target')
  if (!target) return

  const newTab = (event as MouseEvent).ctrlKey || (event as MouseEvent).metaKey

  let result
  try {
    result = await window.api.wikiResolveLink(target)
  } catch {
    return
  }

  if (result.status !== 'broken' && result.target) {
    fire(result.target.path, result.target.title, newTab)
    return
  }

  // Broken link → create the doc, then navigate to it.
  try {
    const created = await window.api.wikiCreate({ title: target })
    // Prefer the authoritative path from a re-resolve; fall back to a derived
    // vault path if the index hasn't caught up to the new file yet.
    let path = buildWikiPath(created.name)
    try {
      const re = await window.api.wikiResolveLink(target)
      if (re.target?.path) path = re.target.path
    } catch {
      /* keep derived path */
    }
    fire(path, created.title, newTab)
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
</style>
