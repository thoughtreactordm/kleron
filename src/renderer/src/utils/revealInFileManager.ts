import { notifyError, type NotifyErrorAction } from './notifyError'

// Apart from useExplorerFileOps (which imports a .vue modal) so stores and
// node-only tests can use it.

function basename(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p
}

/** What the OS calls its file manager, for "Reveal in …" labels. */
export function fileManagerName(): string {
  const ua = navigator.userAgent
  if (ua.includes('Mac')) return 'Finder'
  if (ua.includes('Windows')) return 'Explorer'
  return 'File Manager'
}

/** Show `path` selected in the OS file manager (WS29-10). */
export async function revealInFileManager(path: string): Promise<void> {
  try {
    await window.api.fsReveal(path)
  } catch (err) {
    notifyError({ title: `Couldn't reveal ${basename(path)} in ${fileManagerName()}`, error: err })
  }
}

/** A toast action that reveals `path` in the OS file manager. */
export function revealFileAction(path: string): NotifyErrorAction {
  return {
    label: `Reveal in ${fileManagerName()}`,
    icon: 'i-lucide-folder-search',
    onClick: () => revealInFileManager(path)
  }
}
