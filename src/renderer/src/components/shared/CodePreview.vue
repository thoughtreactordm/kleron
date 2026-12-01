<template>
  <div
    class="code-preview"
    :class="{ 'with-line-numbers': showLineNumbers }"
  >
    <div
      v-if="error"
      class="code-preview__error"
    >
      <span class="text-xs text-muted font-mono">{{ error }}</span>
    </div>
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div
      v-else-if="html"
      class="code-preview__body"
      v-html="html"
    />
    <!-- Un-highlighted first paint. Shiki loads asynchronously, so a spinner or
         "Loading" line here would make the block mount at a fraction of its real
         height and jump when highlighting lands — which knocks chat auto-scroll
         off the bottom. Same markup shape and metrics as the Shiki output, so
         the swap is invisible. -->
    <div
      v-else
      class="code-preview__body"
    >
      <pre class="code-preview__fallback"><code>{{ plainCode }}</code></pre>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import {
  getHighlighter,
  loadShikiLanguage,
  resolveLanguage,
  currentTheme
} from '@renderer/utils/shiki'

const props = withDefaults(
  defineProps<{
    code: string
    language: string
    startLine?: number
    endLine?: number
    showLineNumbers?: boolean
    /** Gutter number for the first line of `code`, when `code` is already an
     *  excerpt (e.g. a Read result from line 120). Ignored with startLine. */
    firstLineNumber?: number
  }>(),
  {
    startLine: undefined,
    endLine: undefined,
    showLineNumbers: true,
    firstLineNumber: undefined
  }
)

const html = ref<string>('')
const error = ref<string>('')

/**
 * Slice `code` to the requested line range. Lines are 1-indexed per the prop
 * spec. Returns the sliced code and the starting line number offset so the
 * line-number gutter renders correctly.
 */
function applyLineRange(
  code: string,
  startLine: number | undefined,
  endLine: number | undefined
): { slicedCode: string; lineOffset: number } {
  if (startLine === undefined && endLine === undefined) {
    return { slicedCode: code, lineOffset: 1 }
  }

  const lines = code.split('\n')
  const start = Math.max(1, startLine ?? 1)
  const end = Math.min(lines.length, endLine ?? lines.length)
  const slicedCode = lines.slice(start - 1, end).join('\n')
  return { slicedCode, lineOffset: start }
}

/** The exact text Shiki will render, for the pre-highlight placeholder. */
const plainCode = computed(
  () => applyLineRange(props.code, props.startLine, props.endLine).slicedCode
)

async function highlight(): Promise<void> {
  error.value = ''
  html.value = ''

  if (!props.code) {
    html.value = ''
    return
  }

  try {
    const highlighter = await getHighlighter()
    // Unsupported languages highlight as bash (resolveLanguage); a grammar that
    // fails to load leaves the code plain.
    const lang = (await loadShikiLanguage(resolveLanguage(props.language))) ?? 'text'
    const range = applyLineRange(props.code, props.startLine, props.endLine)
    const { slicedCode } = range
    const lineOffset =
      props.startLine === undefined && props.endLine === undefined
        ? (props.firstLineNumber ?? range.lineOffset)
        : range.lineOffset

    const highlighted = highlighter.codeToHtml(slicedCode, {
      lang,
      theme: currentTheme.value,
      transformers: props.showLineNumbers ? [lineNumberTransformer(lineOffset)] : []
    })

    html.value = highlighted
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    error.value = `Highlight error: ${message}`
    // Fallback: render as escaped plain text
    html.value = `<pre class="code-preview__fallback"><code>${escapeHtml(props.code)}</code></pre>`
  }
}

// ── Line number transformer ───────────────────────────────────────────────────

/**
 * A minimal Shiki transformer that wraps each line with a `<span>` carrying a
 * CSS counter value so we can render line numbers purely via CSS — no extra DOM
 * nodes required per token.
 *
 * The transformer injects `--line-number` CSS custom property on each `.line`
 * span so the `::before` pseudo-element can display it.
 */
interface ShikiTransformer {
  name: string
  line?: (node: { properties: Record<string, unknown> }, line: number) => void
}

function lineNumberTransformer(lineOffset: number): ShikiTransformer {
  return {
    name: 'code-preview:line-numbers',
    line(node: { properties: Record<string, unknown> }, line: number): void {
      node.properties['data-line'] = String(lineOffset + line - 1)
    }
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

// ── Lifecycle ─────────────────────────────────────────────────────────────────

onMounted(() => {
  highlight()
})

watch(
  () => [
    props.code,
    props.language,
    props.startLine,
    props.endLine,
    props.showLineNumbers,
    props.firstLineNumber,
    currentTheme.value
  ],
  () => {
    highlight()
  }
)
</script>

<style scoped>
.code-preview {
  position: relative;
  overflow: auto;
  background: var(--ui-bg-elevated);
  border-radius: 6px;
  font-family: 'Space Mono', 'Fira Code', 'Cascadia Code', monospace;
  font-size: 0.875rem;
  line-height: 1.6;
}

.code-preview__error {
  padding: 0.75rem 1rem;
}

/* ── Shiki output ───────────────────────────────────────────────────────────── */

/* The <pre> element Shiki emits */
.code-preview :deep(pre) {
  margin: 0;
  padding: 1rem 0;
  overflow-x: auto;
  background: transparent !important;
}

/* The <code> wrapper */
.code-preview :deep(code) {
  display: block;
  background: transparent !important;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
}

/* Each source line */
.code-preview :deep(.line) {
  display: block;
  padding: 0 1rem;
  min-height: 1.6em;
}

/* Hover highlight for readability */
.code-preview :deep(.line:hover) {
  background: var(--ui-bg-accented);
}

/* ── Line numbers (CSS counter via data-line attr) ──────────────────────────── */

.with-line-numbers :deep(.line) {
  padding-left: 0;
}

.with-line-numbers :deep(.line::before) {
  content: attr(data-line);
  display: inline-block;
  width: 3rem;
  text-align: right;
  padding-right: 1rem;
  color: var(--color-neutral-500);
  user-select: none;
  font-size: 0.8em;
  line-height: inherit;
  vertical-align: top;
}

.code-preview__fallback {
  margin: 0;
  background: transparent;
  color: var(--ui-text-toned);
  overflow-x: auto;
}

/* Mirror the horizontal inset Shiki gets from `.line` so swapping the
   highlighted markup in doesn't shift the text sideways. */
.code-preview__fallback code {
  padding: 0 1rem;
}
</style>
