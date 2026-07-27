<template>
  <div class="diff-card">
    <!-- Header -->
    <div class="diff-card-header">
      <div class="flex items-center gap-2 min-w-0">
        <UIcon
          :name="isSlice ? 'i-lucide-file-pen' : 'i-lucide-git-compare'"
          class="size-4 shrink-0 text-primary"
        />
        <span class="type-item-title text-highlighted truncate">
          {{ headerLabel }}
        </span>
        <UBadge
          v-if="!isSlice"
          label="Net"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0"
        />
        <span class="text-xs font-mono text-green-400">+{{ totalAdditions }}</span>
        <span class="text-xs font-mono text-red-400">&minus;{{ totalDeletions }}</span>
      </div>
      <div class="flex items-center gap-1">
        <UButton
          v-if="isSlice && primaryFile"
          icon="i-lucide-columns-2"
          size="xs"
          variant="ghost"
          color="neutral"
          label="Diff"
          @click="openInEditor(primaryFile)"
        />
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
      :class="{ 'diff-card-preview--slice': isSlice }"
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
const SLICE_PREVIEW_LINES = 8

const props = withDefaults(
  defineProps<{
    /** Git baseline SHA for summary cards; unused for mid-stream slices. */
    baselineSha?: string
    /** Absolute project cwd for opening the editor diff. */
    cwd?: string
    files: DiffCardFile[]
    /**
     * `summary` — end-of-turn aggregate git diff (net working-tree truth).
     * `slice` — per-edit inline slice from a single tool invocation.
     */
    variant?: 'summary' | 'slice'
  }>(),
  { variant: 'summary' }
)

const expanded = ref(false)
const editorPanel = useEditorPanel()

const isSlice = computed(() => props.variant === 'slice')
const primaryFile = computed(() => props.files[0])

const totalAdditions = computed(() => props.files.reduce((s, f) => s + f.additions, 0))
const totalDeletions = computed(() => props.files.reduce((s, f) => s + f.deletions, 0))

const headerLabel = computed(() => {
  if (isSlice.value) {
    return primaryFile.value?.filePath ?? 'File edited'
  }
  const n = props.files.length
  return `Net changes · ${n} file${n === 1 ? '' : 's'}`
})

function stripDiffHeaders(patch: string): string {
  const lines = patch.split('\n')
  const hunkStart = lines.findIndex((l) => l.startsWith('@@'))
  return hunkStart >= 0 ? lines.slice(hunkStart).join('\n') : patch
}

const previewCode = computed(() => {
  if (props.files.length === 0) return ''
  const stripped = stripDiffHeaders(props.files[0].patch)
  const lines = stripped.split('\n')
  const limit = isSlice.value ? SLICE_PREVIEW_LINES : PREVIEW_LINES
  const preview = lines.slice(0, limit).join('\n')
  return lines.length > limit ? preview + '\n...' : preview
})

async function openInEditor(file: DiffCardFile): Promise<void> {
  const filePath = file.filePath.replace(/\\/g, '/')
  const cwd = (props.cwd ?? '').replace(/\\/g, '/')
  const absPath = cwd ? `${cwd}/${filePath}` : filePath

  // Slice cards reconstruct before/after from the patch when no git baseline
  // is available; summary cards load baseline-at-ref vs working tree.
  if (props.baselineSha && cwd) {
    try {
      const [original, modified] = await Promise.all([
        window.api.gitGetFileAtRef(props.baselineSha, filePath).catch(() => ''),
        window.api.fsReadFile(absPath).catch(() => '')
      ])
      // Editable: `modified` here is the real working-tree content, so chunk
      // accept/revert and apply write meaningful bytes back to `absPath` — and
      // an open editor's unsaved buffer supersedes the read, for the same
      // reason it is safe to write to.
      editorPanel.openDiff(absPath, original, modified, {
        readOnly: false,
        modifiedFromDisk: true
      })
      return
    } catch {
      /* fall through */
    }
  }

  // Read-only, with nothing to apply to: this pair is *reconstructed* from the
  // patch and only contains the hunks, so writing it to `absPath` would truncate
  // the file down to the changed regions.
  const { original, modified } = reconstructFromPatch(file.patch)
  editorPanel.openDiff(absPath, original, modified, { readOnly: true, applyPath: null })
}

/** Best-effort before/after from a unified patch (enough for slice Diff view). */
function reconstructFromPatch(patch: string): { original: string; modified: string } {
  const original: string[] = []
  const modified: string[] = []
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue
    if (line.startsWith('+')) modified.push(line.slice(1))
    else if (line.startsWith('-')) original.push(line.slice(1))
    else if (line.startsWith(' ')) {
      const body = line.slice(1)
      original.push(body)
      modified.push(body)
    }
  }
  return { original: original.join('\n'), modified: modified.join('\n') }
}
</script>

<style scoped>
.diff-card {
  --diff-card-bg: color-mix(in oklab, var(--ui-bg-elevated) 55%, var(--ui-bg));
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  background: var(--diff-card-bg);
  overflow: hidden;
}

.diff-card-preview--slice {
  max-height: 180px;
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
  background: linear-gradient(transparent, var(--diff-card-bg));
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
  background: color-mix(in oklab, var(--diff-card-bg) 70%, var(--ui-bg));
  border-bottom: 1px solid var(--ui-border-muted);
}

/* Kill CodePreview/Shiki surface so the card bg reads as one plane. */
.diff-card :deep(.code-preview) {
  border-radius: 0;
  background: transparent;
}

.diff-card :deep(.code-preview__body pre) {
  margin: 0;
  padding: 0.5rem 0.75rem;
  font-size: 0.8rem;
  line-height: 1.5;
  background: transparent !important;
}

.diff-card :deep(.code-preview__body code) {
  background: transparent !important;
}
</style>
