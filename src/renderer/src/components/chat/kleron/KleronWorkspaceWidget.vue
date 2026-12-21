<template>
  <div class="flex flex-col gap-0.5">
    <div
      v-for="folder in spec.folders"
      :key="folder.path"
      class="flex items-center gap-1.5 px-1 py-0.5"
      :title="folder.path"
    >
      <UIcon
        :name="folder.available ? 'i-tabler-folder' : 'i-tabler-folder-x'"
        class="size-3.5 shrink-0 text-muted"
      />
      <span
        class="type-item-title min-w-0 truncate"
        :class="folder.available ? 'text-default' : 'text-dimmed line-through'"
      >
        {{ folder.name }}
      </span>
      <UBadge
        v-if="folder.isPmRoot"
        label="PM root"
        icon="i-tabler-layout-kanban"
        color="primary"
        variant="subtle"
        size="sm"
        class="shrink-0"
      />
      <UBadge
        v-if="folder.isActiveRepo"
        label="Active"
        color="success"
        variant="subtle"
        size="sm"
        class="shrink-0"
      />
      <UBadge
        v-if="!folder.available"
        label="Missing"
        color="error"
        variant="subtle"
        size="sm"
        class="shrink-0"
      />
      <span class="ml-auto flex shrink-0 items-center gap-1.5 text-dimmed">
        <span
          v-if="folder.branch"
          class="flex items-center gap-1 font-mono text-xs"
        >
          <UIcon
            name="i-tabler-git-branch"
            class="size-3.5"
          />
          {{ folder.branch }}
          <UIcon
            v-if="folder.dirty"
            name="i-tabler-circle-dot"
            class="size-3 text-warning"
            title="Uncommitted changes"
          />
        </span>
        <span
          v-if="folder.worktrees"
          class="type-micro"
        >
          {{ folder.worktrees }} {{ folder.worktrees === 1 ? 'worktree' : 'worktrees' }}
        </span>
      </span>
    </div>

    <div
      v-if="spec.worktree"
      class="type-supporting flex items-center gap-1.5 px-1 text-dimmed"
      :title="spec.worktree.path"
    >
      <UIcon
        name="i-tabler-git-fork"
        class="size-3.5 shrink-0"
      />
      Active repo is a worktree
      <span
        v-if="spec.worktree.branch"
        class="font-mono text-xs text-default"
      >
        {{ spec.worktree.branch }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * `workspace_info` result: one row per folder with its PM-root / active-repo
 * role, branch, dirty state and worktree count. The full path is the tooltip.
 */
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'

defineProps<{
  spec: Extract<WidgetSpec, { kind: 'workspace' }>
}>()
</script>
