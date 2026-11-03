import { PROSE_ASSETS_DIR } from '@shared/prose'
import { useSettingsStore } from '@renderer/stores/settings'
import { useDirListings, type DirEntry } from '@renderer/composables/useDirListings'

const MARKDOWN_RE = /\.mdx?$/i
const HIDDEN_DIRS = new Set(['node_modules'])

function keep(entry: DirEntry): boolean {
  if (entry.type === 'directory') return !entry.name.startsWith('.') && !HIDDEN_DIRS.has(entry.name)
  return MARKDOWN_RE.test(entry.name)
}

/**
 * Folder listings for the Prose navigator: markdown files and subfolders only.
 * Image `assets/` folders are listed but hidden unless the setting shows them.
 */
export function useProseDirs(): ReturnType<typeof useDirListings> {
  const settingsStore = useSettingsStore()
  return useDirListings({
    keep,
    hide: (e) =>
      e.type === 'directory' &&
      e.name === PROSE_ASSETS_DIR &&
      !settingsStore.get('prose.navigator.showAssets')
  })
}
