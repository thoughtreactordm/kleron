import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type { ArtifactMeta, ArtifactType } from '@shared/artifacts'
import type {
  HubVaultFileEntry,
  HubVaultItemKind,
  HubVaultSnapshot,
  HubVaultWikiEntry
} from '@shared/hubVault'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { isMediaPath } from '@renderer/composables/useMediaPanel'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { pathContextCard } from '@renderer/utils/pathContextCard'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'

export const HUB_VAULT_DRAG_MIME = 'application/x-kleron-vault-item'

export interface HubVaultDragPayload {
  kind: HubVaultItemKind
  id: string
}

export function serializeHubVaultDragPayload(payload: HubVaultDragPayload): string {
  return JSON.stringify(payload)
}

export function parseHubVaultDragPayload(raw: string): HubVaultDragPayload | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<HubVaultDragPayload>
    if (
      (parsed.kind === 'file' || parsed.kind === 'wiki' || parsed.kind === 'artifact') &&
      typeof parsed.id === 'string' &&
      parsed.id.length > 0
    ) {
      return { kind: parsed.kind, id: parsed.id }
    }
  } catch {
    // Non-JSON drag payload from another source.
  }
  return null
}

export function vaultFileIcon(fileName: string): { icon: string; tone: string } {
  const dot = fileName.lastIndexOf('.')
  const ext = dot >= 0 ? fileName.slice(dot).toLowerCase() : ''
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico', '.avif'].includes(ext)) {
    return { icon: 'i-tabler-photo', tone: 'text-info bg-info/10' }
  }
  if (
    [
      '.ts',
      '.tsx',
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.vue',
      '.py',
      '.rs',
      '.go',
      '.css',
      '.scss',
      '.html',
      '.sh',
      '.sql'
    ].includes(ext)
  ) {
    return { icon: 'i-tabler-file-code', tone: 'text-primary bg-primary/10' }
  }
  if (['.json', '.yaml', '.yml', '.toml', '.env', '.xml'].includes(ext)) {
    return { icon: 'i-tabler-braces', tone: 'text-warning bg-warning/10' }
  }
  if (['.md', '.mdx', '.txt', '.log'].includes(ext)) {
    return { icon: 'i-tabler-file-text', tone: 'text-toned bg-elevated' }
  }
  if (ext === '.pdf') {
    return { icon: 'i-tabler-file-type-pdf', tone: 'text-error bg-error/10' }
  }
  if (['.csv', '.tsv', '.xlsx', '.xls'].includes(ext)) {
    return { icon: 'i-tabler-table', tone: 'text-success bg-success/10' }
  }
  if (['.zip', '.tar', '.gz', '.tgz', '.7z', '.rar'].includes(ext)) {
    return { icon: 'i-tabler-file-zip', tone: 'text-warning bg-warning/10' }
  }
  if (['.mp3', '.wav', '.ogg', '.m4a', '.flac'].includes(ext)) {
    return { icon: 'i-tabler-music', tone: 'text-secondary bg-secondary/10' }
  }
  if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) {
    return { icon: 'i-tabler-video', tone: 'text-secondary bg-secondary/10' }
  }
  return { icon: 'i-tabler-file', tone: 'text-muted bg-elevated' }
}

export function vaultArtifactIcon(type: ArtifactType | string): { icon: string; tone: string } {
  switch (type) {
    case 'html':
      return { icon: 'i-tabler-browser', tone: 'text-info bg-info/10' }
    case 'svg':
      return { icon: 'i-tabler-vector-bezier', tone: 'text-secondary bg-secondary/10' }
    case 'mermaid':
      return { icon: 'i-tabler-chart-dots-3', tone: 'text-success bg-success/10' }
    case 'markdown':
      return { icon: 'i-tabler-file-description', tone: 'text-primary bg-primary/10' }
    default:
      return { icon: 'i-tabler-sparkles', tone: 'text-primary bg-primary/10' }
  }
}

const snapshot = shallowRef<HubVaultSnapshot | null>(null)
const loading = ref(false)
const loaded = ref(false)
const error = ref<string | null>(null)
let subscribed = false
let inflight: Promise<void> | null = null

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  window.api?.onHubVaultChanged?.(() => {
    void refresh()
  })
}

async function refresh(): Promise<void> {
  if (inflight) return inflight
  loading.value = true
  error.value = null
  inflight = window.api
    .hubVaultSnapshot()
    .then((next) => {
      snapshot.value = next
      loaded.value = true
    })
    .catch((err) => {
      error.value = errorMessage(err)
      console.warn('[hub-vault] failed to load snapshot', err)
    })
    .finally(() => {
      loading.value = false
      inflight = null
    })
  return inflight
}

async function ensureLoaded(): Promise<void> {
  ensureSubscribed()
  if (!loaded.value) await refresh()
}

export interface HubVaultApi {
  snapshot: ShallowRef<HubVaultSnapshot | null>
  files: ComputedRef<HubVaultFileEntry[]>
  wiki: ComputedRef<HubVaultWikiEntry[]>
  artifacts: ComputedRef<ArtifactMeta[]>
  totalCount: ComputedRef<number>
  loading: Ref<boolean>
  loaded: Ref<boolean>
  error: Ref<string | null>
  refresh: () => Promise<void>
  ensureLoaded: () => Promise<void>
  hasArtifact: (id: string) => boolean
  hasWiki: (name: string) => boolean
  pinFile: (entry: HubVaultFileEntry, conversationId: string | null) => void
  pinWiki: (entry: HubVaultWikiEntry, conversationId: string | null) => void
  pinArtifact: (meta: ArtifactMeta, conversationId: string | null) => Promise<boolean>
  pinByRef: (
    kind: HubVaultItemKind,
    id: string,
    conversationId: string | null
  ) => Promise<string | null>
  /** Open a Hub Vault item in its native Space panel (Wiki, Artifact, Media, or Editor). Returns false for non-media binaries so callers can fall back to inline preview. */
  openInSpacePanel: (kind: HubVaultItemKind, id: string) => Promise<boolean>
}

export function useHubVault(): HubVaultApi {
  ensureSubscribed()
  const contextCards = useContextCardsStore()

  const files = computed<HubVaultFileEntry[]>(() => snapshot.value?.files ?? [])
  const wiki = computed<HubVaultWikiEntry[]>(() => snapshot.value?.wiki ?? [])
  const artifacts = computed<ArtifactMeta[]>(() => snapshot.value?.artifacts ?? [])
  const totalCount = computed(() => files.value.length + wiki.value.length + artifacts.value.length)

  function hasArtifact(id: string): boolean {
    return artifacts.value.some((a) => a.id === id)
  }

  function hasWiki(name: string): boolean {
    return wiki.value.some((w) => w.name === name)
  }

  function pinFile(entry: HubVaultFileEntry, conversationId: string | null): void {
    contextCards.add(
      pathContextCard({
        path: entry.fullPath,
        label: entry.name,
        panelId: 'chat-attach',
        summary: `Hub file · ${entry.relPath}`,
        metadata: { hubVaultKind: 'file', hubVaultId: entry.relPath }
      }),
      conversationId
    )
  }

  function pinWiki(entry: HubVaultWikiEntry, conversationId: string | null): void {
    contextCards.add(
      pathContextCard({
        path: entry.filePath,
        label: entry.title || entry.name,
        panelId: 'wiki',
        summary: `Hub note · ${entry.name}`,
        metadata: { hubVaultKind: 'wiki', hubVaultId: entry.name }
      }),
      conversationId
    )
  }

  async function pinArtifact(meta: ArtifactMeta, conversationId: string | null): Promise<boolean> {
    try {
      const versionPath = await window.api.hubVaultArtifactVersionPath(meta.id, 'latest')
      if (!versionPath) throw new Error('The Hub artifact has no saved version.')
      const version = meta.versions.at(-1)?.version
      contextCards.add(
        pathContextCard({
          path: versionPath,
          label: meta.title || meta.id,
          panelId: 'artifact',
          summary: `Hub ${meta.type} artifact${version ? ` · v${version}` : ''}`,
          metadata: { hubVaultKind: 'artifact', hubVaultId: meta.id }
        }),
        conversationId
      )
      return true
    } catch (err) {
      notifyError({
        title: `Couldn't attach ${meta.title || meta.id}`,
        description: `${errorMessage(err)} Reopen the picker to refresh, then try again.`,
        error: err
      })
      return false
    }
  }

  async function pinByRef(
    kind: HubVaultItemKind,
    id: string,
    conversationId: string | null
  ): Promise<string | null> {
    if (!loaded.value) await ensureLoaded()
    if (kind === 'file') {
      const entry = files.value.find((f) => f.relPath === id)
      if (!entry) return null
      pinFile(entry, conversationId)
      return entry.name
    }
    if (kind === 'wiki') {
      const entry = wiki.value.find((w) => w.name === id)
      if (!entry) return null
      pinWiki(entry, conversationId)
      return entry.title || entry.name
    }
    const meta = artifacts.value.find((a) => a.id === id)
    if (!meta) return null
    return (await pinArtifact(meta, conversationId)) ? meta.title || meta.id : null
  }

  async function openInSpacePanel(kind: HubVaultItemKind, id: string): Promise<boolean> {
    if (!loaded.value) await ensureLoaded()

    if (kind === 'wiki') {
      const entry = wiki.value.find((w) => w.name === id)
      if (!entry) {
        notifyError({ title: `Couldn't find Hub note "${id}"` })
        return false
      }
      useWikiPanel().openWiki(entry.filePath)
      return true
    }

    if (kind === 'artifact') {
      const meta = artifacts.value.find((a) => a.id === id)
      await useArtifactPanel().openArtifact({ id, title: meta?.title })
      return true
    }

    const entry = files.value.find((f) => f.relPath === id)
    if (!entry) {
      notifyError({ title: `Couldn't find Hub file "${id}"` })
      return false
    }

    if (isMediaPath(entry.fullPath)) {
      await useFileOpen().openFile(entry.fullPath)
      return true
    }

    try {
      const read = await window.api.hubVaultReadFile(entry.relPath)
      if (!read) {
        notifyError({ title: `Couldn't open "${entry.name}"` })
        return false
      }
      // Leave non-media binaries (PDFs, archives, Office docs) to the inline preview / default app
      // rather than loading raw bytes into the text editor.
      if (read.binary) return false
    } catch (err) {
      notifyError({ title: `Couldn't open "${entry.name}"`, error: err })
      return false
    }

    await useFileOpen().openFile(entry.fullPath, { preview: false })
    return true
  }

  return {
    snapshot,
    files,
    wiki,
    artifacts,
    totalCount,
    loading,
    loaded,
    error,
    refresh,
    ensureLoaded,
    hasArtifact,
    hasWiki,
    pinFile,
    pinWiki,
    pinArtifact,
    pinByRef,
    openInSpacePanel
  }
}
