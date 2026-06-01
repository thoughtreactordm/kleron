<template>
  <!-- System: centered muted -->
  <div
    v-if="msg.role === 'system'"
    class="flex justify-center py-2"
  >
    <p class="text-sm text-muted">{{ msg.content }}</p>
  </div>

  <!-- User message -->
  <UserMessage
    v-else-if="msg.role === 'user'"
    :msg="msg"
    :on-markdown-click="onMarkdownClick"
  />

  <!-- Agent message -->
  <AgentMessage
    v-else
    :msg="msg"
    :on-markdown-click="onMarkdownClick"
    @select-choice="(part, key) => emit('selectChoice', part, key)"
    @select-binary-choice="(part, key) => emit('selectBinaryChoice', part, key)"
    @approve-plan="(part) => emit('approvePlan', part)"
    @reject-plan="(part) => emit('rejectPlan', part)"
    @open-plan-markdown="(part) => emit('openPlanMarkdown', part)"
    @retry="emit('retry')"
  />

  <!-- File reference preview overlay (shared across all message roles).
       Rendered via Teleport so it escapes any overflow:hidden ancestors.
       Uses position:fixed relative to viewport. -->
  <Teleport to="body">
    <div
      v-if="activeFileRef"
      class="file-ref-overlay"
      :style="fileRefOverlayStyle"
    >
      <ChatFileReference
        :file-path="activeFileRef.filePath"
        :line="activeFileRef.line"
        @close="closePreview"
      />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { useFileRefPreview } from '@renderer/composables/useFileRefPreview'
import type {
  ChoicePart,
  BinaryChoicePart,
  PlanPart
} from '@renderer/composables/useMessageSegments'
import type { ChatMessage } from '../../types'
import UserMessage from './UserMessage.vue'
import AgentMessage from './AgentMessage.vue'
import ChatFileReference from './ChatFileReference.vue'

defineProps<{ msg: ChatMessage }>()
const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
  (e: 'retry'): void
}>()

// Shared file-reference preview overlay + delegated markdown click handler.
// Owned here so user, agent-text, and fallback markdown all funnel into one
// overlay instance.
const { activeFileRef, fileRefOverlayStyle, onMarkdownClick, closePreview } = useFileRefPreview()
</script>

<style scoped>
/* ─── Base ───────────────────────────────────────────────────────────────── */
.chat-markdown {
  font-size: 1rem;
  line-height: 1.65;
  color: var(--ui-text-muted);
}

.chat-markdown > :deep(:first-child) {
  margin-top: 0;
}

.chat-markdown > :deep(:last-child) {
  margin-bottom: 0;
}

/* ─── Paragraphs & inline ────────────────────────────────────────────────── */
.chat-markdown :deep(p) {
  margin: 0.85em 0;
  color: var(--ui-text-muted);
}

.chat-markdown :deep(strong),
.chat-markdown :deep(b) {
  font-weight: 700;
  color: var(--ui-text-highlighted);
}

.chat-markdown :deep(em),
.chat-markdown :deep(i) {
  font-style: italic;
}

.chat-markdown :deep(del),
.chat-markdown :deep(s) {
  text-decoration: line-through;
  opacity: 0.7;
}

.chat-markdown :deep(mark) {
  background: var(--ui-primary);
  color: var(--ui-bg);
  padding: 0 0.2em;
  border-radius: 2px;
}

.chat-markdown :deep(sub),
.chat-markdown :deep(sup) {
  font-size: 0.75em;
  line-height: 0;
  position: relative;
  vertical-align: baseline;
}
.chat-markdown :deep(sup) {
  top: -0.5em;
}
.chat-markdown :deep(sub) {
  bottom: -0.25em;
}

.chat-markdown :deep(abbr) {
  text-decoration: underline dotted;
  cursor: help;
}

.chat-markdown :deep(kbd) {
  font-family: 'Space Mono', monospace;
  font-size: 0.85em;
  padding: 0.1em 0.45em;
  border: 1px solid var(--ui-border);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
}

/* ─── Links & images ─────────────────────────────────────────────────────── */
.chat-markdown :deep(a) {
  color: var(--ui-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
  text-decoration-thickness: 1px;
  word-break: break-word;
}

.chat-markdown :deep(a:hover) {
  text-decoration-thickness: 2px;
}

.chat-markdown :deep(a:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
  border-radius: 2px;
}

.chat-markdown :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: var(--ui-radius);
  border: 1px solid var(--ui-border-muted);
  margin: 0.5em 0;
}

/* ─── Horizontal rule ────────────────────────────────────────────────────── */
.chat-markdown :deep(hr) {
  border: 0;
  border-top: 1px solid var(--ui-border-muted);
  margin: 2em 0;
}

/* ─── Code (inline + block) ──────────────────────────────────────────────── */
.chat-markdown :deep(code) {
  background: var(--ui-bg-elevated);
  border-radius: var(--ui-radius);
  padding: 0.15em 0.4em;
  font-weight: 500;
  font-family: 'Space Mono', monospace;
  font-size: 0.9em;
  word-break: break-word;
}

.chat-markdown :deep(pre) {
  background: var(--ui-bg-elevated);
  border-radius: var(--ui-radius);
  padding: 1.25em 1.5em;
  overflow-x: auto;
  margin: 1em 0;
  font-size: 0.95rem;
  line-height: 1.55;
  font-family: 'Space Mono', monospace;
}

/* Reset inline-code styles when nested inside <pre> so they don't double up */
.chat-markdown :deep(pre code) {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-weight: inherit;
  font-size: inherit;
}

/* Inline code inside headings inherits heading size */
.chat-markdown :deep(h1 code),
.chat-markdown :deep(h2 code),
.chat-markdown :deep(h3 code),
.chat-markdown :deep(h4 code),
.chat-markdown :deep(h5 code),
.chat-markdown :deep(h6 code) {
  font-size: 0.85em;
}

/* Inline code inside links shares the link color */
.chat-markdown :deep(a code) {
  color: var(--ui-primary);
}

/* ─── Headings ───────────────────────────────────────────────────────────── */
.chat-markdown :deep(h1),
.chat-markdown :deep(h2),
.chat-markdown :deep(h3),
.chat-markdown :deep(h4),
.chat-markdown :deep(h5),
.chat-markdown :deep(h6) {
  margin: 1.5em 0 0.5em;
  font-weight: 700;
  color: var(--ui-text-highlighted);
  line-height: 1.25;
}

.chat-markdown :deep(h1) {
  font-size: var(--text-3xl);
}
.chat-markdown :deep(h2) {
  font-size: var(--text-2xl);
}
.chat-markdown :deep(h3) {
  font-size: var(--text-xl);
}
.chat-markdown :deep(h4) {
  font-size: var(--text-lg);
}
.chat-markdown :deep(h5) {
  font-size: var(--text-base);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.chat-markdown :deep(h6) {
  font-size: var(--text-sm);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ui-text-muted);
}

/* ─── Lists ──────────────────────────────────────────────────────────────── */
.chat-markdown :deep(ul),
.chat-markdown :deep(ol) {
  margin: 0.85em 0;
  padding-left: 1.75em;
}

.chat-markdown :deep(ul) {
  list-style: disc;
}
.chat-markdown :deep(ul ul) {
  list-style: circle;
}
.chat-markdown :deep(ul ul ul) {
  list-style: square;
}

.chat-markdown :deep(ol) {
  list-style: decimal;
  padding-left: 2em;
}
.chat-markdown :deep(ol ol) {
  list-style: lower-alpha;
}
.chat-markdown :deep(ol ol ol) {
  list-style: lower-roman;
}

.chat-markdown :deep(li) {
  margin: 0.2em 0;
  color: var(--ui-text-muted);
}

.chat-markdown :deep(ul > li)::marker {
  color: var(--ui-primary);
}

.chat-markdown :deep(ol > li)::marker {
  color: var(--ui-text-muted);
  font-family: 'Space Mono', monospace;
}

/* Nested lists: tighten spacing inside parent <li> */
.chat-markdown :deep(li > ul),
.chat-markdown :deep(li > ol) {
  margin: 0.25em 0 0.4em;
}

/* Block elements inside list items — restore sensible margins */
.chat-markdown :deep(li > p) {
  margin: 0.35em 0;
}

.chat-markdown :deep(li > p:first-child) {
  margin-top: 0;
}
.chat-markdown :deep(li > p:last-child) {
  margin-bottom: 0;
}

.chat-markdown :deep(li > pre),
.chat-markdown :deep(li > blockquote) {
  margin: 0.5em 0;
}

/* GFM task lists */
.chat-markdown :deep(li.task-list-item) {
  list-style: none;
  margin-left: -1.5em;
  display: flex;
  align-items: flex-start;
  gap: 0.5em;
}

.chat-markdown :deep(li.task-list-item > input[type='checkbox']) {
  margin-top: 0.35em;
  width: 0.95em;
  height: 0.95em;
  accent-color: var(--ui-primary);
  flex-shrink: 0;
}

/* ─── Blockquotes ────────────────────────────────────────────────────────── */
.chat-markdown :deep(blockquote) {
  border-left: 3px solid var(--ui-primary);
  padding: 0.25em 0 0.25em 1em;
  margin: 1em 0;
  color: var(--ui-text-muted);
  font-style: italic;
}

.chat-markdown :deep(blockquote > :first-child) {
  margin-top: 0;
}
.chat-markdown :deep(blockquote > :last-child) {
  margin-bottom: 0;
}

.chat-markdown :deep(blockquote blockquote) {
  border-left-color: var(--ui-border);
  margin: 0.5em 0;
}

/* ─── Tables ─────────────────────────────────────────────────────────────── */
.chat-markdown :deep(table) {
  width: 100%;
  max-width: 100%;
  margin: 1.25em 0;
  border-collapse: collapse;
  border-spacing: 0;
  font-size: 0.95rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  table-layout: auto;
}

.chat-markdown :deep(thead) {
  background: var(--ui-bg-elevated);
}

.chat-markdown :deep(th) {
  padding: 0.55em 0.85em;
  text-align: left;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  border-bottom: 1px solid var(--ui-border);
  white-space: nowrap;
}

.chat-markdown :deep(td) {
  padding: 0.55em 0.85em;
  color: var(--ui-text-muted);
  border-bottom: 1px solid var(--ui-border-muted);
  vertical-align: top;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.chat-markdown :deep(tbody tr:last-child td) {
  border-bottom: none;
}

.chat-markdown :deep(tbody tr:nth-child(even)) {
  background: color-mix(in oklab, var(--ui-bg-elevated) 35%, transparent);
}

.chat-markdown :deep(tbody tr:hover) {
  background: var(--ui-bg-muted);
}

.chat-markdown :deep(th + th),
.chat-markdown :deep(td + td) {
  border-left: 1px solid var(--ui-border-muted);
}

/* GFM column alignment */
.chat-markdown :deep(th[align='center']),
.chat-markdown :deep(td[align='center']) {
  text-align: center;
}
.chat-markdown :deep(th[align='right']),
.chat-markdown :deep(td[align='right']) {
  text-align: right;
}
.chat-markdown :deep(th[align='left']),
.chat-markdown :deep(td[align='left']) {
  text-align: left;
}

.chat-markdown :deep(caption) {
  caption-side: bottom;
  padding-top: 0.5em;
  font-size: 0.85em;
  color: var(--ui-text-muted);
  text-align: left;
}

/* ─── Definition lists ───────────────────────────────────────────────────── */
.chat-markdown :deep(dl) {
  margin: 1em 0;
}

.chat-markdown :deep(dt) {
  font-weight: 700;
  color: var(--ui-text-highlighted);
  margin-top: 0.75em;
}

.chat-markdown :deep(dd) {
  margin: 0.25em 0 0 1.25em;
}

/* ─── details / summary ──────────────────────────────────────────────────── */
.chat-markdown :deep(details) {
  margin: 1em 0;
  padding: 0.5em 0.85em;
  border: 1px solid var(--ui-border-muted);
  border-radius: var(--ui-radius);
  background: var(--ui-bg-elevated);
}

.chat-markdown :deep(details > summary) {
  cursor: pointer;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  list-style: revert;
}

.chat-markdown :deep(details[open] > summary) {
  margin-bottom: 0.5em;
}

/* ─── Footnotes (marked-footnote extension, when enabled) ────────────────── */
.chat-markdown :deep(sup.footnote-ref a),
.chat-markdown :deep(a.footnote-ref) {
  text-decoration: none;
  font-weight: 600;
}

.chat-markdown :deep(.footnotes) {
  margin-top: 2em;
  padding-top: 1em;
  border-top: 1px solid var(--ui-border-muted);
  font-size: 0.9rem;
}

.chat-markdown :deep(.footnotes ol) {
  padding-left: 1.5em;
}

.chat-markdown :deep(.footnote-backref) {
  text-decoration: none;
  margin-left: 0.35em;
}

/* ─── Code block copy button ─────────────────────────────────────────────── */

.chat-markdown :deep(.code-block-wrapper) {
  position: relative;
  margin: 1em 0;
}

/* Remove the margin from <pre> itself since the wrapper carries it */
.chat-markdown :deep(.code-block-wrapper > pre) {
  margin: 0;
}

.chat-markdown :deep(.code-copy-btn) {
  position: absolute;
  top: 0.4rem;
  right: 0.4rem;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: var(--ui-radius);
  border: 1px solid transparent;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 0.15s,
    background 0.12s,
    color 0.12s;
}

.chat-markdown :deep(.code-block-wrapper:hover .code-copy-btn) {
  opacity: 1;
}

.chat-markdown :deep(.code-copy-btn:hover) {
  background: var(--ui-bg-muted);
  color: var(--ui-text-highlighted);
  border-color: var(--ui-border-muted);
}

/* Icon swap: show copy icon by default, check icon when copied */
.chat-markdown :deep(.code-copy-btn .icon-check) {
  display: none;
}

.chat-markdown :deep(.code-copy-btn--copied .icon-copy) {
  display: none;
}

.chat-markdown :deep(.code-copy-btn--copied .icon-check) {
  display: block;
  color: var(--ui-color-success-500, #22c55e);
}

/* ─── File references ────────────────────────────────────────────────────── */

/**
 * Styles for `.chat-file-ref` elements emitted by the markdownFileRef plugin.
 * These are plain <code> or <span> tags that receive interactive styling and
 * a distinct visual treatment to signal "this is a clickable file path".
 *
 * Left ~75% of the element opens the file in the editor.
 * Right ~25% (cursor: pointer cue) triggers the preview overlay.
 */
.chat-markdown :deep(.chat-file-ref) {
  display: inline-flex;
  align-items: center;
  gap: 0.2em;
  padding: 0.1em 0.5em;
  border-radius: 4px;
  font-family: 'Space Mono', monospace;
  font-size: 0.85em;
  font-weight: 500;
  line-height: 1.5;
  cursor: pointer;
  background: color-mix(in oklab, var(--ui-primary) 10%, var(--ui-bg));
  color: var(--ui-primary);
  border: 1px solid color-mix(in oklab, var(--ui-primary) 22%, transparent);
  text-decoration: none;
  transition:
    background 0.12s,
    border-color 0.12s;
  vertical-align: middle;
  /* Override the generic code background */
  background-image: none;
}

.chat-markdown :deep(.chat-file-ref:hover) {
  background: color-mix(in oklab, var(--ui-primary) 18%, var(--ui-bg));
  border-color: color-mix(in oklab, var(--ui-primary) 40%, transparent);
}

.chat-markdown :deep(.chat-file-ref:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
</style>

<!-- Scoped: .file-ref-overlay is rendered within this component's template -->
<style scoped>
.file-ref-overlay {
  position: fixed;
  z-index: 50;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
}
</style>
