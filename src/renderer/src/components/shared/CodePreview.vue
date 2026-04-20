<template>
  <div class="code-preview" :class="{ 'with-line-numbers': showLineNumbers }">
    <div v-if="error" class="code-preview__error">
      <span class="text-xs text-muted font-mono">{{ error }}</span>
    </div>
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div v-else-if="html" class="code-preview__body" v-html="html" />
    <div v-else class="code-preview__loading">
      <span class="text-xs text-muted">Loading...</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted } from 'vue'
import { getSingletonHighlighter } from 'shiki'
import type { HighlighterGeneric, BundledLanguage, BundledTheme } from 'shiki'

// ── Props ─────────────────────────────────────────────────────────────────────

const props = withDefaults(
  defineProps<{
    code: string
    language: string
    startLine?: number
    endLine?: number
    showLineNumbers?: boolean
  }>(),
  {
    startLine: undefined,
    endLine: undefined,
    showLineNumbers: true
  }
)

// ── State ─────────────────────────────────────────────────────────────────────

const html = ref<string>('')
const error = ref<string>('')

// The supported language set we load into the highlighter.
const SUPPORTED_LANGUAGES: BundledLanguage[] = [
  'typescript',
  'javascript',
  'vue',
  'json',
  'css',
  'html',
  'markdown',
  'yaml',
  'python',
  'bash'
]

const THEME: BundledTheme = 'one-dark-pro'

// Language aliases → Shiki bundle names
const LANG_ALIASES: Record<string, BundledLanguage> = {
  ts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  tsx: 'typescript',
  md: 'markdown',
  yml: 'yaml',
  sh: 'bash',
  zsh: 'bash',
  py: 'python',
  htm: 'html'
}

// ── Highlighter singleton ─────────────────────────────────────────────────────

// Typed loosely so we don't have to drag in the full generic signature.
let highlighterPromise: Promise<HighlighterGeneric<BundledLanguage, BundledTheme>> | null = null

function getHighlighter(): Promise<HighlighterGeneric<BundledLanguage, BundledTheme>> {
  if (!highlighterPromise) {
    highlighterPromise = getSingletonHighlighter<BundledLanguage, BundledTheme>({
      themes: [THEME],
      langs: SUPPORTED_LANGUAGES
    })
  }
  return highlighterPromise
}

// ── Rendering ─────────────────────────────────────────────────────────────────

function resolveLanguage(lang: string): BundledLanguage {
  const normalized = lang.toLowerCase().replace(/^\./, '')
  if (LANG_ALIASES[normalized]) return LANG_ALIASES[normalized]
  if (SUPPORTED_LANGUAGES.includes(normalized as BundledLanguage)) {
    return normalized as BundledLanguage
  }
  // Fallback: treat as plain text by using bash (minimal false-positives)
  return 'bash'
}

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

async function highlight(): Promise<void> {
  error.value = ''
  html.value = ''

  if (!props.code) {
    html.value = ''
    return
  }

  try {
    const highlighter = await getHighlighter()
    const lang = resolveLanguage(props.language)
    const { slicedCode, lineOffset } = applyLineRange(props.code, props.startLine, props.endLine)

    const highlighted = highlighter.codeToHtml(slicedCode, {
      lang,
      theme: THEME,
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
  () => [props.code, props.language, props.startLine, props.endLine, props.showLineNumbers],
  () => {
    highlight()
  }
)
</script>

<style scoped>
.code-preview {
  position: relative;
  overflow: auto;
  background: #282c34; /* one-dark-pro base */
  border-radius: 6px;
  font-family: 'Space Mono', 'Fira Code', 'Cascadia Code', monospace;
  font-size: 0.875rem;
  line-height: 1.6;
}

.code-preview__error,
.code-preview__loading {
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
  background: rgba(255, 255, 255, 0.04);
}

/* ── Line numbers (CSS counter via data-line attr) ──────────────────────────── */

.with-line-numbers :deep(.line) {
  padding-left: 0;
  display: grid;
  grid-template-columns: 3rem 1fr;
}

.with-line-numbers :deep(.line::before) {
  content: attr(data-line);
  display: inline-block;
  text-align: right;
  padding-right: 1.25rem;
  color: #636d83; /* one-dark-pro gutter color */
  user-select: none;
  flex-shrink: 0;
  font-size: 0.8em;
  line-height: 1.6;
}

/* Widen gutter for files with 4+ digit line counts */
.with-line-numbers :deep(.line[data-line='1000']),
.with-line-numbers :deep(.line[data-line='9999']) {
  grid-template-columns: 3.5rem 1fr;
}

.code-preview__fallback {
  margin: 0;
  padding: 1rem;
  background: transparent;
  color: #abb2bf;
  overflow-x: auto;
}
</style>
