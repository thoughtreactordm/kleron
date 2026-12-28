import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { ARTIFACT_TYPE_INFO, type ArtifactType } from '@shared/artifacts'

/**
 * Both actions hand off to EditorPanel: artifacts are real files under `.kleron/artifacts/`, so
 * compare is the editor's diff mode and open source an ordinary editor tab. Failures return as a
 * message, not a throw, since the caller owns the toast.
 */
export function useArtifactVersionActions(): {
  compareVersions: (artifactId: string, a: number, b: number) => Promise<string | null>
  openVersionSource: (artifactId: string, version: number) => Promise<string | null>
} {
  const editorPanel = useEditorPanel()

  /**
   * Diff two revisions. Sides are ordered by version number regardless of the
   * order they were picked in, so the older one is always the "original" —
   * otherwise comparing backwards would render every addition as a deletion.
   */
  async function compareVersions(artifactId: string, a: number, b: number): Promise<string | null> {
    const [older, newer] = a <= b ? [a, b] : [b, a]

    const [original, modified, newerPath] = await Promise.all([
      window.api.artifactsReadVersion(artifactId, older),
      window.api.artifactsReadVersion(artifactId, newer),
      window.api.artifactsVersionPath(artifactId, newer)
    ])
    if (!original) return `Version ${older} is missing from the store.`
    if (!modified) return `Version ${newer} is missing from the store.`

    // A synthetic sibling of the real `vN` files: it keeps the extension so the editor picks the
    // language, and sits in the artifact's directory so tab reuse is per artifact and version
    // pair. It is not a savable file, hence `applyPath: null`.
    const ext = ARTIFACT_TYPE_INFO[modified.type as ArtifactType]?.ext ?? 'txt'
    const dir = newerPath?.replace(/[/\\][^/\\]*$/, '') ?? artifactId
    const label = `v${older}..v${newer}.${ext}`

    editorPanel.openDiff(`${dir}/${label}`, original.content, modified.content, {
      readOnly: true,
      applyPath: null
    })
    return null
  }

  /** Open a revision's `vN.<ext>` as a normal, editable editor tab. */
  async function openVersionSource(artifactId: string, version: number): Promise<string | null> {
    const path = await window.api.artifactsVersionPath(artifactId, version)
    if (!path) return `Version ${version} is missing from the store.`

    // Pinned: this is a deliberate "I want to edit this", not a preview click.
    await editorPanel.openFile(path, { pin: true })
    return null
  }

  return { compareVersions, openVersionSource }
}
