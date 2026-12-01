import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import type { ArtifactMeta } from '@shared/artifacts'
import { getRecents, pushRecent } from './recents'
import type { AsyncPaletteMode, PaletteContext, PaletteGroup, PaletteItem } from './types'

function artifactIcon(type: string): string {
  switch (type) {
    case 'html':
      return 'i-lucide-globe'
    case 'svg':
      return 'i-lucide-image'
    case 'mermaid':
      return 'i-lucide-git-graph'
    case 'prose':
      return 'i-lucide-file-text'
    default:
      return 'i-lucide-file'
  }
}

function artifactSuffix(a: ArtifactMeta): string {
  const dateStr = new Date(a.updated).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric'
  })
  return `${a.type} · ${dateStr}`
}

/** `~` — artifacts. */
export function useArtifactMode(ctx: PaletteContext): AsyncPaletteMode {
  const { openArtifact } = useArtifactPanel()

  function open(meta: ArtifactMeta): void {
    pushRecent(ctx.projectPath(), 'artifact', meta.id)
    ctx.close({ handOffFocus: true })
    if (ctx.isPopout) {
      ctx.dispatchToMain({ kind: 'artifact', id: meta.id, title: meta.title })
      return
    }
    void openArtifact({ id: meta.id, title: meta.title })
  }

  function item(a: ArtifactMeta): PaletteItem {
    return {
      id: a.id,
      label: a.title || a.id,
      suffix: artifactSuffix(a),
      icon: artifactIcon(a.type),
      onSelect: () => open(a)
    }
  }

  async function search(query: string): Promise<PaletteGroup[]> {
    let artifacts: ArtifactMeta[]
    try {
      artifacts = await window.api.artifactsList()
    } catch {
      // No artifact store for this project: an empty scope says it, nothing to report.
      return []
    }
    if (!query) {
      const artMap = new Map(artifacts.map((a) => [a.id, a]))
      const validRecents = getRecents(ctx.projectPath(), 'artifact')
        .map((id) => artMap.get(id))
        .filter((a): a is ArtifactMeta => a != null)
      if (validRecents.length) {
        return [
          {
            id: 'recent-artifact',
            label: 'Recent',
            ignoreFilter: true,
            items: validRecents.map(item)
          }
        ]
      }
      const topArtifacts = artifacts.slice(0, 20)
      if (!topArtifacts.length) return []
      return [
        {
          id: 'artifact-all',
          label: 'Artifacts',
          ignoreFilter: true,
          items: topArtifacts.map(item)
        }
      ]
    }
    const scored = artifacts
      .map((a) => ({
        artifact: a,
        score: Math.max(fuzzyScore(query, a.title), fuzzyScore(query, a.id.toLowerCase()))
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
    if (!scored.length) return []
    return [
      {
        id: 'artifact-results',
        label: 'Artifacts',
        ignoreFilter: true,
        items: scored.map(({ artifact }) => item(artifact))
      }
    ]
  }

  return { search }
}
