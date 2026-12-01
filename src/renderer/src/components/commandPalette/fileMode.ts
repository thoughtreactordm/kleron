import { ref, type Ref } from 'vue'
import { join } from 'path-browserify'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { getRecents, pushRecent } from './recents'
import type { PaletteContext, PaletteGroup, PaletteItem } from './types'

// Panels that can display a file the file-open router lands on — a file-mode
// selection runs locally when the pop-out hosts one of these.
const FILE_DISPLAY_HOSTS = new Set(['editor', 'prose', 'wiki'])

export interface FileMode {
  isLoading: Ref<boolean>
  /** Re-list the project's files (on every open). */
  load: () => Promise<void>
  groups: (query: string) => PaletteGroup[]
}

/** File search: the default scope, no prefix. */
export function useFileMode(ctx: PaletteContext): FileMode {
  const { openFile } = useFileOpen()
  const isLoading = ref(false)
  const allFiles = ref<string[]>([])

  async function load(): Promise<void> {
    const projectPath = ctx.projectPath()
    if (!projectPath) return
    isLoading.value = true
    try {
      allFiles.value = await window.api.fsListAllFiles(projectPath)
    } catch (err) {
      console.warn('[palette] could not list project files', err)
      allFiles.value = []
    } finally {
      isLoading.value = false
    }
  }

  async function open(relPath: string): Promise<void> {
    // Before the close: the restore fires on unmount, and the read below may not
    // have resolved by then.
    ctx.close({ handOffFocus: true })
    const projectPath = ctx.projectPath()
    if (!projectPath) return

    pushRecent(projectPath, 'file', relPath)

    // A popped-out editor (or markdown/wiki) opens the file into itself — its
    // per-window code store backs the panel, so `openFile` lands here. A pop-out
    // that can't display the file has nowhere local to put it: route to main.
    if (ctx.isPopout && !FILE_DISPLAY_HOSTS.has(ctx.popoutHost ?? '')) {
      ctx.dispatchToMain({ kind: 'file', relPath })
      return
    }

    const absolutePath = join(projectPath, relPath)
    try {
      // The palette is a keyboard flow end to end; landing in the editor unable
      // to type is the one step that broke it.
      await openFile(absolutePath, { focus: true })
    } catch (err) {
      // Usually an unreadable file; log it rather than swallow — a silent failure
      // here reads as "the palette does nothing".
      console.error('[CommandPalette] failed to open file:', absolutePath, err)
    }
  }

  function fileItem(relPath: string, id: string): PaletteItem {
    return {
      id,
      label: relPath.split('/').pop() ?? relPath,
      suffix: relPath,
      onSelect: () => void open(relPath)
    }
  }

  function groups(rawQuery: string): PaletteGroup[] {
    const query = rawQuery.toLowerCase()
    const result: PaletteGroup[] = []

    // Show recent files when query is empty
    if (!query) {
      const fileSet = new Set(allFiles.value)
      const validRecents = getRecents(ctx.projectPath(), 'file').filter((p) => fileSet.has(p))
      if (validRecents.length) {
        result.push({
          id: 'recent-files',
          label: 'Recent',
          ignoreFilter: true,
          items: validRecents.map((relPath) => fileItem(relPath, `recent-${relPath}`))
        })
      }
    }

    const filtered = query
      ? allFiles.value.filter((f) => f.toLowerCase().includes(query))
      : allFiles.value.slice(0, 50)
    result.push({
      id: 'files',
      label: query ? 'Files' : 'All Files',
      items: filtered.map((relPath) => fileItem(relPath, relPath))
    })
    return result
  }

  return { isLoading, load, groups }
}
