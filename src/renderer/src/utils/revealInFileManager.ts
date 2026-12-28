import { notifyError, type NotifyErrorAction } from './notifyError'

// Apart from useExplorerFileOps (which imports a .vue modal) so stores and
// node-only tests can use it.

function basename(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p
}

export function fileManagerName(): string {
  const ua = navigator.userAgent
  if (ua.includes('Mac')) return 'Finder'
  if (ua.includes('Windows')) return 'Explorer'
  return 'File Manager'
}

/** Show `path` selected in the OS file manager. */
export async function revealInFileManager(path: string): Promise<void> {
  try {
    await window.api.fsReveal(path)
  } catch (err) {
    notifyError({ title: `Couldn't reveal ${basename(path)} in ${fileManagerName()}`, error: err })
  }
}

export function revealFileAction(path: string): NotifyErrorAction {
  return {
    label: `Reveal in ${fileManagerName()}`,
    icon: 'i-tabler-folder-search',
    onClick: () => revealInFileManager(path)
  }
}
