import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'
import type { FileNode } from '@renderer/types'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useSettingsStore } from '@renderer/stores/settings'

/**
 * Filters a list of file nodes down to those the Explorer should render. When
 * `explorer.hideIgnoredFiles` is on, git-ignored entries are dropped entirely;
 * otherwise the list passes through untouched (they stay visible and dimmed).
 *
 * Ignored status is resolved through the git store exactly as the row dimming
 * in FileTreeNode is, so the toggle simply flips the same signal between
 * "dim" and "hide".
 */
export function useVisibleNodes(
  source: MaybeRefOrGetter<FileNode[] | undefined>
): ComputedRef<FileNode[]> {
  const appStore = useAppStore()
  const gitStore = useGitStore()
  const settingsStore = useSettingsStore()

  return computed(() => {
    const nodes = toValue(source) ?? []
    if (!settingsStore.get('explorer.hideIgnoredFiles')) return nodes
    const projectRoot = appStore.currentProject?.path
    if (!projectRoot) return nodes
    return nodes.filter((node) => {
      const status =
        node.type === 'file'
          ? gitStore.getFileStatus(node.path, projectRoot)
          : gitStore.getDirStatus(node.path, projectRoot)
      return status !== 'ignored'
    })
  })
}
