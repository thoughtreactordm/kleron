<template>
  <div class="diff-card">
    <!-- Header -->
    <div class="diff-card-header">
      <div class="flex items-center gap-2 min-w-0">
        <UIcon
          name="i-lucide-git-compare"
          class="size-4 shrink-0 text-primary"
        />
        <span class="text-sm font-medium text-highlighted truncate">
          {{ files.length }} file{{ files.length === 1 ? '' : 's' }} changed
        </span>
        <span class="text-xs font-mono text-green-400">+{{ totalAdditions }}</span>
        <span class="text-xs font-mono text-red-400">&minus;{{ totalDeletions }}</span>
      </div>
      <div class="flex items-center gap-1">
        <UButton
          :icon="expanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="expanded = !expanded"
        />
      </div>
    </div>

    <!-- Collapsed: preview of first file's diff -->
    <div
      v-if="!expanded"
      class="diff-card-preview"
    >
      <CodePreview
        :code="previewCode"
        language="diff"
        :show-line-numbers="false"
      />
    </div>

    <!-- Expanded: all files with their diffs -->
    <div
      v-else
      class="diff-card-expanded"
    >
      <div
        v-for="file in files"
        :key="file.filePath"
        class="diff-file"
      >
        <div class="diff-file-header">
          <span class="text-xs font-mono text-muted truncate">{{ file.filePath }}</span>
          <div class="flex items-center gap-1.5">
            <span class="text-xs font-mono text-green-400">+{{ file.additions }}</span>
            <span class="text-xs font-mono text-red-400">&minus;{{ file.deletions }}</span>
            <UButton
              icon="i-lucide-columns-2"
              size="xs"
              variant="ghost"
              color="neutral"
              label="Diff"
              @click="openInEditor(file)"
            />
          </div>
        </div>
        <CodePreview
          :code="stripDiffHeaders(file.patch)"
          language="diff"
          :show-line-numbers="false"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import type { DiffCardFile } from '../../types/chat'
import CodePreview from '../shared/CodePreview.vue'

const PREVIEW_LINES = 12

const props = defineProps<{
  baselineSha: string
  cwd: string
  files: DiffCardFile[]
}>()

const expanded = ref(false)
const editorPanel = useEditorPanel()

const totalAdditions = computed(() => props.files.reduce((s, f) => s + f.additions, 0))
const totalDeletions = computed(() => props.files.reduce((s, f) => s + f.deletions, 0))

function stripDiffHeaders(patch: string): string {
  const lines = patch.split('\n')
  const hunkStart = lines.findIndex((l) => l.startsWith('@@'))
  return hunkStart >= 0 ? lines.slice(hunkStart).join('\n') : patch
}

const previewCode = computed(() => {
  if (props.files.length === 0) return ''
  const stripped = stripDiffHeaders(props.files[0].patch)
  const lines = stripped.split('\n')
  const preview = lines.slice(0, PREVIEW_LINES).join('\n')
  return lines.length > PREVIEW_LINES ? preview + '\n...' : preview
})

async function openInEditor(file: DiffCardFile): Promise<void> {
  const filePath = file.filePath.replace(/\\/g, '/')
  const absPath = props.cwd.replace(/\\/g, '/') + '/' + filePath

  try {
    const [original, modified] = await Promise.all([
      window.api.gitGetFileAtRef(props.baselineSha, filePath).catch(() => ''),
      window.api.fsReadFile(absPath).catch(() => '')
    ])
    editorPanel.openDiff(absPath, original, modified, { readOnly: true })
  } catch {
    editorPanel.openDiff(absPath, '', '', { readOnly: true })
  }
}
</script>

<style scoped>
.diff-card {
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  background: var(--ui-bg-elevated);
  overflow: hidden;
}

.diff-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--ui-border-muted);
}

.diff-card-preview {
  max-height: 280px;
  overflow: hidden;
  position: relative;
}

.diff-card-preview::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 2rem;
  background: linear-gradient(transparent, var(--ui-bg-elevated));
  pointer-events: none;
}

.diff-card-expanded {
  max-height: 600px;
  overflow-y: auto;
}

.diff-file + .diff-file {
  border-top: 1px solid var(--ui-border-muted);
}

.diff-file-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.35rem 0.75rem;
  background: color-mix(in oklab, var(--ui-bg-elevated) 60%, var(--ui-bg));
  border-bottom: 1px solid var(--ui-border-muted);
}

.diff-card :deep(.code-preview) {
  border-radius: 0;
}

.diff-card :deep(.code-preview__body pre) {
  margin: 0;
  padding: 0.5rem 0.75rem;
  font-size: 0.8rem;
  line-height: 1.5;
  background: transparent;
}
</style>
