<template>
  <div
    ref="scrollEl"
    class="min-w-0 flex-1 overflow-auto"
  >
    <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- delegated clicks on links in rendered markdown; a focused link's Enter fires the same click -->
    <article
      ref="contentEl"
      class="wiki-prose"
      :class="compact ? 'wiki-prose--compact px-3 py-2.5' : 'mx-auto max-w-3xl px-6 py-6'"
      v-bind="wikilinkAuxOpen"
      @click="onContentClick"
      @keydown.enter="onContentClick"
      v-html="html"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { WikilinkClickMeta, WikilinkResolver } from '@renderer/utils/markdownWikilink'
import { renderWikiMarkdown } from '@renderer/utils/markdown'
import { delegatedAuxOpen } from '@renderer/utils/auxOpen'

const props = withDefaults(
  defineProps<{
    content: string
    wikilinkResolver?: WikilinkResolver
    /**
     * Reset scroll to the top when the rendered content changes. Consumers that
     * restore their own scroll position (e.g. the wiki reader) set this false so
     * the reset doesn't clobber the restored offset.
     */
    autoResetScroll?: boolean
    /** Compact padding and scale for side panels (kanban card/workstream descriptions). */
    compact?: boolean
  }>(),
  { wikilinkResolver: undefined, autoResetScroll: true, compact: false }
)

const emit = defineEmits<{
  'wikilink-click': [target: string, meta: WikilinkClickMeta]
}>()

const scrollEl = ref<HTMLElement | null>(null)
const contentEl = ref<HTMLElement | null>(null)

// Highlighting follows the theme through useThemeSync's syncMarkdownTheme.
const html = computed(() => renderWikiMarkdown(props.content, props.wikilinkResolver))

const rebuildKey = ref(0)

defineExpose({
  contentEl,
  scrollEl,
  rebuildKey
})

watch(html, () => {
  rebuildKey.value++
  if (!props.autoResetScroll) return
  void nextTick(() => {
    if (scrollEl.value) scrollEl.value.scrollTop = 0
  })
})

/** A middle-click on a wikilink (Q5): `meta.aux` carries the open intent. */
const wikilinkAuxOpen = delegatedAuxOpen(
  (el) => el.closest<HTMLElement>('[data-wikilink-target]'),
  (el, intent) => {
    const target = el.getAttribute('data-wikilink-target')
    if (!target) return
    const heading = el.getAttribute('data-wikilink-heading') ?? undefined
    emit('wikilink-click', target, { heading, ctrlKey: false, aux: intent })
  }
)

function onContentClick(event: MouseEvent | KeyboardEvent): void {
  const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-wikilink-target]')
  if (!el) return
  event.preventDefault()

  const target = el.getAttribute('data-wikilink-target')
  if (!target) return

  const heading = el.getAttribute('data-wikilink-heading') ?? undefined
  const ctrlKey = (event as MouseEvent).ctrlKey || (event as MouseEvent).metaKey

  emit('wikilink-click', target, { heading, ctrlKey })
}
</script>

<style>
/* ---------------------------------------------------------------------------
 * MarkdownViewer typography. Scoped CSS is intentionally NOT used here: the
 * markdown is injected via v-html, so styles must reach into raw generated
 * HTML (headings, lists, callouts, wikilink spans) which scoped data
 * attributes would not match. Kept on MarkdownViewer (not WikiReadView) so
 * every consumer — Wiki, Kanban cards, Workstream tickets — gets full prose
 * styling even when the Wiki panel has never been opened.
 * ------------------------------------------------------------------------- */
.wiki-prose {
  color: var(--ui-text);
  line-height: 1.7;
  font-size: 0.95rem;
}
.wiki-prose--compact {
  line-height: 1.55;
  font-size: 0.85rem;
}
.wiki-prose--compact > :first-child {
  margin-top: 0;
}
.wiki-prose--compact > :last-child {
  margin-bottom: 0;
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
.wiki-prose--compact h1 {
  font-size: 1.2rem;
  margin: 0.75rem 0 0.5rem;
}
.wiki-prose--compact h2 {
  font-size: 1.05rem;
  margin: 0.75rem 0 0.4rem;
}
.wiki-prose--compact h3,
.wiki-prose--compact h4 {
  font-size: 0.92rem;
  margin: 0.6rem 0 0.3rem;
}

.wiki-prose p {
  margin: 0.7rem 0;
}
.wiki-prose--compact p {
  margin: 0.45rem 0;
}
.wiki-prose ul,
.wiki-prose ol {
  margin: 0.7rem 0;
  padding-left: 1.5rem;
}
.wiki-prose--compact ul,
.wiki-prose--compact ol {
  margin: 0.45rem 0;
  padding-left: 1.25rem;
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
.wiki-prose pre[data-lang='markdown'],
.wiki-prose pre[data-lang='md'] {
  white-space: pre-wrap;
  overflow-wrap: break-word;
  overflow-x: hidden;
}

.wiki-prose pre[data-lang='markdown'] code,
.wiki-prose pre[data-lang='md'] code,
.wiki-prose pre[data-lang='markdown'] .line,
.wiki-prose pre[data-lang='md'] .line {
  white-space: pre-wrap;
  overflow-wrap: break-word;
}
.wiki-prose img {
  max-width: 100%;
  border-radius: 0.4rem;
}
.wiki-prose--compact img {
  max-height: 20rem;
  object-fit: contain;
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

/* ── Safe HTML inline & disclosure elements ─────────────────────────────── */
.wiki-prose details {
  margin: 0.9rem 0;
  padding: 0.5rem 0.85rem;
  border: 1px solid var(--ui-border-muted, var(--ui-border));
  border-radius: var(--ui-radius);
  background: var(--ui-bg-elevated);
}
.wiki-prose details > summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  list-style: revert;
}
.wiki-prose details[open] > summary {
  margin-bottom: 0.5rem;
}
.wiki-prose details > :last-child {
  margin-bottom: 0;
}
.wiki-prose kbd {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.85em;
  padding: 0.1rem 0.4rem;
  border: 1px solid var(--ui-border);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
}
.wiki-prose mark {
  background: var(--ui-primary);
  color: var(--ui-bg);
  padding: 0 0.2em;
  border-radius: 2px;
}
.wiki-prose sub,
.wiki-prose sup {
  font-size: 0.75em;
  line-height: 0;
  position: relative;
  vertical-align: baseline;
}
.wiki-prose sup {
  top: -0.5em;
}
.wiki-prose sub {
  bottom: -0.25em;
}
.wiki-prose abbr {
  text-decoration: underline dotted;
  cursor: help;
}
</style>
