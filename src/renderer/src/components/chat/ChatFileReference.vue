<template>
  <!-- Overlay card shown when a file reference is expanded from chat -->
  <div class="file-ref-card">
    <!-- Header row -->
    <div class="file-ref-header">
      <div class="file-ref-header-left">
        <UIcon
          name="i-lucide-file-code"
          class="size-4 shrink-0 text-primary opacity-80"
        />
        <UTooltip :text="filePath">
          <span class="file-ref-path">{{ displayPath }}</span>
        </UTooltip>
        <span
          v-if="line"
          class="file-ref-line"
          >:{{ line }}</span
        >
      </div>
      <div class="file-ref-header-actions">
        <!--
          `i-lucide-code` is the Editor panel's own icon (see shared/panels.ts).
          The external-link glyph this used to carry read as "opens outside the
          app", which is the one thing this button does not do.
        -->
        <UTooltip :text="loadError ? 'File could not be read' : 'Open in Editor panel'">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-code"
            :disabled="!!loadError"
            @click="handleOpen"
          />
        </UTooltip>
        <UTooltip text="Close preview">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-x"
            @click="emit('close')"
          />
        </UTooltip>
      </div>
    </div>

    <!-- Body: loading / error / code -->
    <div class="file-ref-body">
      <div
        v-if="loading"
        class="file-ref-status"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-3.5 animate-spin opacity-60"
        />
        <span>Loading…</span>
      </div>
      <div
        v-else-if="loadError"
        class="file-ref-status file-ref-error"
      >
        <UIcon
          name="i-lucide-alert-triangle"
          class="size-3.5 opacity-80"
        />
        <span>{{ loadError }}</span>
      </div>
      <CodePreview
        v-else-if="fileContent"
        :code="fileContent"
        :language="language"
        :start-line="previewStartLine"
        :end-line="previewEndLine"
        :show-line-numbers="true"
        class="file-ref-code"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { useAppStore } from '@renderer/stores/app'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'
import CodePreview from '@renderer/components/shared/CodePreview.vue'

// ── Props & emits ─────────────────────────────────────────────────────────────

const props = defineProps<{
  /** Absolute or project-relative file path */
  filePath: string
  /** Optional line number to jump to / center preview on */
  line?: number
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

// ── State ─────────────────────────────────────────────────────────────────────

const loading = ref(false)
const loadError = ref<string>('')
const fileContent = ref<string>('')

// ── Derived ───────────────────────────────────────────────────────────────────

/** Show only the last two path segments to keep the header compact */
const displayPath = computed(() => {
  const parts = props.filePath.replace(/\\/g, '/').split('/')
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : props.filePath
})

const language = computed(() => languageFromExt(props.filePath))

/** Show ±15 lines of context around the referenced line */
const CONTEXT_RADIUS = 15

const previewStartLine = computed(() => {
  if (!props.line) return undefined
  return Math.max(1, props.line - CONTEXT_RADIUS)
})

const previewEndLine = computed(() => {
  if (!props.line) return undefined
  return props.line + CONTEXT_RADIUS
})

// ── Actions ───────────────────────────────────────────────────────────────────

const editorPanel = useEditorPanel()
const appStore = useAppStore()

const resolvedFilePath = computed(() =>
  resolveProjectFilePath(props.filePath, appStore.currentProject?.path)
)

function handleOpen(): void {
  void editorPanel.openFile(resolvedFilePath.value, {
    line: props.line,
    // Hand over the preview's copy only once it has actually loaded. `content`
    // is checked for nullish, and `''` is not nullish — passing the empty
    // string while the read is still in flight (or after it failed) opened a
    // blank tab whose savedContent was empty, so a save would have truncated
    // the file. Omitting it makes the editor read from disk itself.
    ...(fileContent.value ? { content: fileContent.value } : {}),
    // An explicit Open is a deliberate open, not a hover-glance: pin the tab so
    // the next preview does not replace it, and put the caret in it.
    pin: true,
    focus: true
  })
  emit('close')
}

async function loadFile(): Promise<void> {
  loading.value = true
  loadError.value = ''
  fileContent.value = ''
  const filePath = resolvedFilePath.value
  try {
    const content = await window.api.fsReadFile(filePath)
    if (filePath === resolvedFilePath.value) fileContent.value = content
  } catch (err) {
    if (filePath === resolvedFilePath.value) {
      loadError.value = err instanceof Error ? err.message : String(err)
    }
  } finally {
    if (filePath === resolvedFilePath.value) loading.value = false
  }
}

watch(resolvedFilePath, () => void loadFile(), { immediate: true })
</script>

<style scoped>
/* ── Card shell ──────────────────────────────────────────────────────────────── */
.file-ref-card {
  background: var(--ui-bg-elevated);
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  overflow: hidden;
  box-shadow:
    0 8px 24px color-mix(in oklch, var(--ui-bg) 45%, transparent),
    0 2px 6px color-mix(in oklch, var(--ui-bg) 30%, transparent);
  width: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  max-height: 100%;
}

/* ── Header ──────────────────────────────────────────────────────────────────── */
.file-ref-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.5rem 0.75rem;
  background: var(--ui-bg);
  border-bottom: 1px solid var(--ui-border-muted);
}

.file-ref-header-left {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  min-width: 0;
  flex: 1;
}

.file-ref-path {
  font-family: 'Space Mono', monospace;
  font-size: var(--text-xs);
  color: var(--ui-text-highlighted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-ref-line {
  font-family: 'Space Mono', monospace;
  font-size: var(--text-xs);
  color: var(--ui-primary);
  white-space: nowrap;
  flex-shrink: 0;
}

.file-ref-header-actions {
  display: flex;
  align-items: center;
  gap: 0.125rem;
  flex-shrink: 0;
}

/* ── Body ────────────────────────────────────────────────────────────────────── */
.file-ref-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.file-ref-status {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.75rem 1rem;
  font-size: var(--text-xs);
  color: var(--ui-text-muted);
}

.file-ref-error {
  color: var(--ui-color-error-500, #f87171);
}

.file-ref-code {
  border-radius: 0;
  max-height: 380px;
  overflow-y: auto;
}
</style>
