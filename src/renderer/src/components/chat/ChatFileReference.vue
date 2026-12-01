<template>
  <!-- Overlay card shown when a file reference is expanded from chat -->
  <div
    class="flex max-h-full min-h-0 w-full flex-col overflow-hidden rounded-lg border border-default bg-elevated dark:shadow-lg"
  >
    <!-- Header row -->
    <div class="flex items-center justify-between gap-2 border-b border-muted bg-default px-3 py-2">
      <div class="flex min-w-0 flex-1 items-center gap-1.5">
        <UIcon
          name="i-lucide-file-code"
          class="size-4 shrink-0 text-primary opacity-80"
        />
        <UTooltip :text="filePath">
          <span class="truncate font-mono text-xs text-highlighted">{{ displayPath }}</span>
        </UTooltip>
        <span
          v-if="line"
          class="shrink-0 whitespace-nowrap font-mono text-xs text-primary"
          >:{{ line }}</span
        >
      </div>
      <div class="flex shrink-0 items-center gap-0.5">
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
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div
        v-if="loading"
        class="flex items-center gap-1.5 px-4 py-3 text-xs text-muted"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-3.5 animate-spin opacity-60"
        />
        <span>Loading…</span>
      </div>
      <div
        v-else-if="loadError"
        class="flex items-center gap-1.5 px-4 py-3 text-xs text-error"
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
        class="max-h-[380px] rounded-none!"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { chatFileRoots } from '@renderer/composables/chatFileRoots'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { findExistingProjectFile } from '@renderer/utils/resolveProjectFilePath'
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
/** The file the preview actually read, so Open edits that same file. */
const loadedPath = ref<string | null>(null)

// ── Derived ───────────────────────────────────────────────────────────────────

/** Show only the last two path segments to keep the header compact */
const displayPath = computed(() => {
  const parts = props.filePath.replace(/\\/g, '/').split('/')
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : parts.join('/')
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

const { openChatFile } = useFileOpen()

function handleOpen(): void {
  const loaded = fileContent.value && loadedPath.value
  // With the preview's copy, open the exact file it came from: the same
  // relative path can exist in both the worktree and the main checkout.
  void openChatFile(loaded ? loadedPath.value! : props.filePath, {
    line: props.line,
    // Hand over the preview's copy only once it has actually loaded. `content`
    // is checked for nullish, and `''` is not nullish — passing the empty
    // string while the read is still in flight (or after it failed) opened a
    // blank tab whose savedContent was empty, so a save would have truncated
    // the file. Omitting it makes the editor read from disk itself.
    ...(loaded ? { content: fileContent.value } : {}),
    // An explicit Open is a deliberate open, not a hover-glance: pin the tab so
    // the next preview does not replace it, and put the caret in it.
    pin: true,
    focus: true,
    roots: chatFileRoots()
  })
  emit('close')
}

async function loadFile(): Promise<void> {
  loading.value = true
  loadError.value = ''
  fileContent.value = ''
  loadedPath.value = null
  const path = props.filePath
  try {
    const resolvedPath = await findExistingProjectFile(path, chatFileRoots())
    if (path !== props.filePath) return
    if (!resolvedPath) {
      loadError.value = 'File not found'
      return
    }
    const content = await window.api.fsReadFile(resolvedPath)
    if (path !== props.filePath) return
    if (content == null) {
      loadError.value = 'File not found'
      return
    }
    fileContent.value = content
    loadedPath.value = resolvedPath
  } catch (err) {
    if (path === props.filePath) {
      loadError.value = err instanceof Error ? err.message : String(err)
    }
  } finally {
    if (path === props.filePath) loading.value = false
  }
}

watch(
  () => props.filePath,
  () => void loadFile(),
  { immediate: true }
)
</script>
