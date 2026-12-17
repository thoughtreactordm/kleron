<template>
  <div
    class="chat-card diff-card"
    :class="{ 'opacity-75': rejected }"
    :style="{ '--tool-hue': hue }"
  >
    <!-- Header: same chip + wash as ChatToolCard so file changes read as tool cards. -->
    <div
      class="chat-card-header chat-card-header--clickable diff-card-header"
      :class="{ 'cursor-default!': baseMissing }"
      :role="baseMissing ? undefined : 'button'"
      :tabindex="baseMissing ? undefined : 0"
      :aria-expanded="baseMissing ? undefined : expanded"
      @click="toggle"
      @keydown.enter.prevent="toggle"
      @keydown.space.prevent="toggle"
    >
      <div class="flex flex-1 items-baseline gap-2 min-w-0">
        <span
          class="chat-card-chip inline-flex size-5 shrink-0 items-center justify-center self-center rounded-sm"
          aria-hidden="true"
        >
          <UIcon
            :name="isSlice ? 'i-lucide-file-pen' : 'i-lucide-git-compare'"
            class="size-3.5 text-(--tool-hue)"
          />
        </span>
        <span class="text-sm text-muted truncate">
          {{ headerLabel }}
        </span>
        <UBadge
          v-if="rejected"
          label="Rejected"
          icon="i-lucide-ban"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0 self-center"
        />
        <UBadge
          v-else-if="!isSlice"
          label="Net"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0 self-center"
        />
        <!-- Line counts sit right-justified, like ChatToolCard's result facts. -->
        <span
          class="-ms-2 flex-1"
          aria-hidden="true"
        />
        <template v-if="!baseMissing && !rejected">
          <span class="shrink-0 text-xs font-mono text-success">+{{ totalAdditions }}</span>
          <span class="shrink-0 text-xs font-mono text-error">&minus;{{ totalDeletions }}</span>
        </template>
      </div>
      <div
        v-if="!baseMissing"
        class="flex items-center gap-1 shrink-0"
      >
        <UButton
          v-if="isSlice && primaryFile && !rejected"
          icon="i-lucide-columns-2"
          size="xs"
          variant="ghost"
          color="neutral"
          label="Diff"
          @click.stop="openInEditor(primaryFile)"
        />
        <IconButton
          :label="expanded ? 'Collapse diff' : 'Expand diff'"
          :tooltip="false"
          :aria-expanded="expanded"
          :icon="expanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          size="xs"
          variant="ghost"
          color="neutral"
          @click.stop="expanded = !expanded"
        />
      </div>
    </div>

    <!-- The baseline commit is gone, so there is no diff to show. -->
    <UAlert
      v-if="baseMissing"
      color="neutral"
      variant="soft"
      icon="i-lucide-git-commit-horizontal"
      :description="missingBaseNote"
      class="rounded-none"
    />

    <!-- Declined edit (collapsed): show muted note rather than an applied diff preview. -->
    <p
      v-else-if="rejected && !expanded"
      class="px-3 py-2 text-xs text-dimmed"
    >
      {{ declinedNote }}
    </p>

    <!-- Collapsed: preview of first file's diff -->
    <div
      v-else-if="!expanded"
      class="diff-card-preview"
      :class="{ 'diff-card-preview--slice': isSlice }"
    >
      <CodePreview
        v-if="previewCode"
        :code="previewCode"
        language="diff"
        :show-line-numbers="false"
      />
      <p
        v-else
        class="px-3 py-2 text-xs text-muted"
      >
        No changes small enough to show inline. Expand to open each file's diff.
      </p>
    </div>

    <!-- Expanded: all files with their diffs -->
    <div
      v-else
      class="diff-card-expanded"
    >
      <p
        v-if="rejected"
        class="px-3 py-1.5 text-xs text-dimmed border-b border-muted"
      >
        {{ declinedNote }} (Proposed diff — not applied.)
      </p>
      <div
        v-for="file in files"
        :key="file.filePath"
        class="diff-file"
      >
        <div class="diff-file-header">
          <span class="text-xs font-mono text-muted truncate">{{ file.filePath }}</span>
          <div
            v-if="!rejected"
            class="flex items-center gap-1.5"
          >
            <span class="text-xs font-mono text-success">+{{ file.additions }}</span>
            <span class="text-xs font-mono text-error">&minus;{{ file.deletions }}</span>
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
        <p
          v-if="file.truncated"
          class="px-3 py-2 text-xs text-muted"
        >
          {{ truncationNote(file) }}
        </p>
        <CodePreview
          v-else
          :code="stripDiffHeaders(file.patch)"
          language="diff"
          :show-line-numbers="false"
        />
      </div>
      <p
        v-if="omittedLine"
        class="diff-file px-3 py-2 text-xs text-muted"
      >
        {{ omittedLine }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { ref, computed } from 'vue'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import type { DiffCardFile, DiffOmitted } from '@shared/diffCard'
import { notifyError } from '@renderer/utils/notifyError'
import { readWorkingTreeSide } from '@renderer/utils/readWorkingTreeSide'
import { diffPreview, diffTotals, omittedNote, truncationNote } from './diffCardView'
import CodePreview from '../shared/CodePreview.vue'
import { reconstructFromPatch, stripDiffHeaders } from '@renderer/utils/patch'
import { toolHue } from '@renderer/utils/toolPartUi'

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
    /** Files left off the card once its size budget ran out. */
    omitted?: DiffOmitted
    /** The baseline commit is no longer in the repo; show a note instead of files. */
    baseMissing?: boolean
    /** True when the edit was rejected at the permission prompt and never applied. */
    rejected?: boolean
    /** Optional denial message explaining why the edit was declined. */
    rejectionReason?: string
  }>(),
  { variant: 'summary' }
)

/** File changes share the write-tool category hue unless declined. */
const hue = computed(() => (props.rejected ? 'var(--ui-text-muted)' : toolHue('Write')))
const declinedNote = computed(
  () => props.rejectionReason?.trim() || 'Edit rejected — file was not modified.'
)

const expanded = ref(false)
const editorPanel = useEditorPanel()

const isSlice = computed(() => props.variant === 'slice')
const primaryFile = computed(() => props.files[0])

const totals = computed(() => diffTotals(props.files, props.omitted))
const totalAdditions = computed(() => totals.value.additions)
const totalDeletions = computed(() => totals.value.deletions)
const omittedLine = computed(() => omittedNote(props.omitted))

const missingBaseNote = computed(
  () =>
    `Can't show changes: the starting commit ${props.baselineSha?.slice(0, 7) ?? ''} is no longer in this repo.`
)

function toggle(): void {
  if (!props.baseMissing) expanded.value = !expanded.value
}

const headerLabel = computed(() => {
  if (props.baseMissing) return 'Net changes'
  if (isSlice.value) {
    return primaryFile.value?.filePath ?? 'File edited'
  }
  const n = totals.value.files
  return `Net changes · ${n} file${n === 1 ? '' : 's'}`
})

const previewCode = computed(() =>
  diffPreview(props.files, isSlice.value ? SLICE_PREVIEW_LINES : PREVIEW_LINES)
)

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
        // A file the turn deleted reads as ''; any other read failure lands below.
        readWorkingTreeSide(absPath)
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
    } catch (err) {
      // Unreadable on disk (no permission, outside the workspace): say so, then
      // fall back to the read-only diff rebuilt from the patch when there is one.
      notifyError({
        title: `Couldn't read ${filePath} from disk`,
        error: err,
        icon: 'i-lucide-file-x'
      })
      if (file.truncated) return
    }
  }

  // A truncated file has no patch to rebuild from; git was its only source.
  if (file.truncated) {
    notifyError({
      title: `Couldn't open the diff for ${filePath}`,
      description:
        "This card has no starting commit to load the file from, and it didn't keep the patch. Diff the file in the Git panel instead."
    })
    return
  }

  // Read-only, with nothing to apply to: this pair is *reconstructed* from the
  // patch and only contains the hunks, so writing it to `absPath` would truncate
  // the file down to the changed regions.
  const { original, modified } = reconstructFromPatch(file.patch)
  editorPanel.openDiff(absPath, original, modified, { readOnly: true, applyPath: null })
}
</script>

<style scoped>
.diff-card-preview--slice {
  max-height: 180px;
}

/* The diff body sits flush under the header, so the divider lives here. */
.diff-card-header {
  border-bottom: 1px solid color-mix(in oklab, var(--ui-border-muted) 90%, var(--tool-hue));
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
  background: linear-gradient(transparent, var(--chat-card-bg));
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
  background: color-mix(in oklab, var(--chat-card-bg) 70%, var(--ui-bg));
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
