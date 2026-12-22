// WidgetRegistryService — main-process source of truth for discovered widgets.
import { recordDiagnostic } from '../../diagnostics/record'
import { app } from 'electron'
import * as path from 'path'
import {
  WIDGET_API_VERSIONS,
  WIDGET_ID_PATTERN,
  type WidgetBackendConfig,
  type WidgetCapability,
  type WidgetDevLink,
  type WidgetDevLinkMode,
  type WidgetManifest,
  type WidgetPermissionGrant
} from '../../../shared/widgets'
import type { SpaceId } from '../../../shared/spaces'
import {
  buildWidgetCsp,
  deriveModelGrants,
  deriveWidgetGrants,
  type WidgetTrustRecord
} from '../../../shared/widgetPolicy'
import { normalizeAllowlist } from '../../../shared/hostAllowlist'
import { JsonFileStore } from '../../store/JsonFileStore'
import { TrustedFolder } from './widgetHash'

type ApprovalMap = Record<string, WidgetPermissionGrant[]>
type TrustMap = Record<string, WidgetTrustRecord>

export interface StoredWidgetDevLink {
  id: string
  mode: WidgetDevLinkMode
  dir: string
  devServerUrl?: string
}

type DevLinksStoreShape = { links: Record<string, StoredWidgetDevLink> }

export interface DevWidgetEntry {
  manifest: WidgetManifest
  link: WidgetDevLink
}

export interface ProjectWidgetEntry {
  manifest: WidgetManifest
  spaceId: SpaceId

  dir: string
  trustedHash: string
}

// Not widgetPaths.isValidWidgetId: widgetPaths reads this registry, so the registry can't import
// it back.
function isValidId(id: unknown): id is string {
  return typeof id === 'string' && WIDGET_ID_PATTERN.test(id)
}

class WidgetRegistryService {
  private manifests = new Map<string, WidgetManifest>()
  private projects = new Map<string, { spaceId: SpaceId; folder: TrustedFolder }>()
  private devLinks = new Map<string, WidgetDevLink>()
  private approvals: JsonFileStore<ApprovalMap> | null = null
  private trust: JsonFileStore<TrustMap> | null = null
  private devLinksStore: JsonFileStore<DevLinksStoreShape> | null = null
  private revokedListener: ((id: string) => void) | null = null
  private revokedListeners = new Set<(id: string) => void>()
  private unloadedListeners = new Set<(id: string) => void>()

  private approvalStore(): JsonFileStore<ApprovalMap> {
    this.approvals ??= new JsonFileStore<ApprovalMap>(
      path.join(app.getPath('userData'), 'widget-approvals.json'),
      {},
      {}
    )
    return this.approvals
  }

  approvedPermissions(id: string): WidgetPermissionGrant[] | undefined {
    const value = this.approvalStore().get(id)
    return Array.isArray(value) && value.every((g) => typeof g === 'string')
      ? (value as WidgetPermissionGrant[])
      : undefined
  }

  approve(id: string, grants: readonly WidgetPermissionGrant[]): void {
    if (!isValidId(id)) throw new Error(`Invalid widget id: ${JSON.stringify(id)}`)
    this.approvalStore().set(id, [...grants])
  }

  private trustStore(): JsonFileStore<TrustMap> {
    this.trust ??= new JsonFileStore<TrustMap>(
      path.join(app.getPath('userData'), 'widget-trust.json'),
      {},
      {}
    )
    return this.trust
  }

  trustRecord(id: string): WidgetTrustRecord | undefined {
    const value = this.trustStore().get(id) as unknown
    if (!value || typeof value !== 'object') return undefined
    const { hash, grants } = value as Partial<WidgetTrustRecord>
    if (typeof hash !== 'string' || !Array.isArray(grants)) return undefined
    if (!grants.every((g) => typeof g === 'string')) return undefined
    return { hash, grants }
  }

  trustProject(id: string, hash: string, grants: readonly WidgetPermissionGrant[]): void {
    if (!isValidId(id)) throw new Error(`Invalid widget id: ${JSON.stringify(id)}`)
    this.trustStore().set(id, { hash, grants: [...grants] })
  }

  private devLinkStore(): JsonFileStore<DevLinksStoreShape> {
    this.devLinksStore ??= new JsonFileStore<DevLinksStoreShape>(
      path.join(app.getPath('userData'), 'widget-dev-links.json'),
      { links: {} },
      {} as never
    )
    return this.devLinksStore
  }

  storedDevLinks(): StoredWidgetDevLink[] {
    const raw = this.devLinkStore().get('links')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    const out: StoredWidgetDevLink[] = []
    for (const entry of Object.values(raw)) {
      if (!entry || typeof entry !== 'object') continue
      const { id, mode, dir, devServerUrl } = entry as Partial<StoredWidgetDevLink>
      if (!isValidId(id)) continue
      if (mode !== 'folder' && mode !== 'vite') continue
      if (typeof dir !== 'string' || !dir) continue
      if (mode === 'vite' && (typeof devServerUrl !== 'string' || !devServerUrl)) continue
      out.push({ id, mode, dir, ...(devServerUrl ? { devServerUrl } : {}) })
    }
    return out
  }

  saveDevLink(link: StoredWidgetDevLink): void {
    if (!isValidId(link.id)) throw new Error(`Invalid widget id: ${JSON.stringify(link.id)}`)
    const current = this.devLinkStore().get('links') ?? {}
    current[link.id] = {
      id: link.id,
      mode: link.mode,
      dir: link.dir,
      ...(link.devServerUrl ? { devServerUrl: link.devServerUrl } : {})
    }
    this.devLinkStore().set('links', current)
  }

  removeDevLink(id: string): boolean {
    if (!isValidId(id)) return false
    const current = this.devLinkStore().get('links') ?? {}
    if (!Object.prototype.hasOwnProperty.call(current, id)) return false
    delete current[id]
    this.devLinkStore().set('links', current)
    return true
  }

  /**
   * Keeps only valid ids at the current apiVersion: the protocol must never serve, nor the
   * dispatcher grant to, a widget the renderer skipped.
   */
  setManifests(
    manifests: readonly WidgetManifest[],
    projects: readonly ProjectWidgetEntry[] = [],
    devWidgets: readonly DevWidgetEntry[] = []
  ): void {
    const previousIds = new Set(this.manifests.keys())
    this.manifests.clear()
    this.projects.clear()
    this.devLinks.clear()
    for (const manifest of manifests) {
      if (this.accepts(manifest)) this.manifests.set(manifest.id, manifest)
    }
    for (const entry of projects) {
      if (!this.accepts(entry.manifest)) continue
      this.manifests.set(entry.manifest.id, entry.manifest)
      this.projects.set(entry.manifest.id, {
        spaceId: entry.spaceId,
        folder: new TrustedFolder(entry.dir, entry.trustedHash)
      })
    }
    for (const entry of devWidgets) {
      if (!this.accepts(entry.manifest)) continue
      this.manifests.set(entry.manifest.id, entry.manifest)
      this.devLinks.set(entry.manifest.id, entry.link)
    }
    for (const id of previousIds) {
      if (!this.manifests.has(id)) {
        for (const listener of this.unloadedListeners) listener(id)
      }
    }
  }

  private accepts(manifest: WidgetManifest): boolean {
    if (!isValidId(manifest?.id)) return false
    return (WIDGET_API_VERSIONS as readonly unknown[]).includes(manifest.apiVersion)
  }

  projectOf(id: string): { spaceId: SpaceId; dir: string; trustedHash: string } | undefined {
    const entry = this.projects.get(id)
    return entry
      ? { spaceId: entry.spaceId, dir: entry.folder.dir, trustedHash: entry.folder.trustedHash }
      : undefined
  }

  devLinkOf(id: string): WidgetDevLink | undefined {
    return this.devLinks.get(id)
  }

  devLinkByOrigin(origin: string): WidgetDevLink | undefined {
    for (const link of this.devLinks.values()) {
      if (link.mode === 'vite' && link.devServerUrl === origin) return link
    }
    return undefined
  }

  verify(id: string): boolean {
    if (!this.manifests.has(id)) return false
    const project = this.projects.get(id)
    if (!project || project.folder.matches()) return true
    this.manifests.delete(id)
    this.projects.delete(id)
    recordDiagnostic({
      level: 'warn',
      tag: 'widgets',
      msg: 'project widget changed since it was trusted; revoked',
      data: { widgetId: id }
    })
    this.revokedListener?.(id)
    for (const listener of this.revokedListeners) listener(id)
    return false
  }

  onRevoked(listener: ((id: string) => void) | null): void {
    this.revokedListener = listener
  }

  addRevokedListener(listener: (id: string) => void): () => void {
    this.revokedListeners.add(listener)
    return () => this.revokedListeners.delete(listener)
  }

  addUnloadedListener(listener: (id: string) => void): () => void {
    this.unloadedListeners.add(listener)
    return () => this.unloadedListeners.delete(listener)
  }

  get(id: string): WidgetManifest | undefined {
    return this.manifests.get(id)
  }

  has(id: string): boolean {
    return this.manifests.has(id)
  }

  listIds(): string[] {
    return [...this.manifests.keys()]
  }

  grantsFor(id: string): Set<WidgetCapability> {
    const manifest = this.manifests.get(id)
    return deriveWidgetGrants(manifest?.permissions, manifest?.apiVersion)
  }

  modelGrantsFor(id: string): Set<string> {
    const manifest = this.manifests.get(id)
    return deriveModelGrants(manifest?.permissions, manifest?.apiVersion)
  }

  backendFor(id: string): WidgetBackendConfig | undefined {
    const manifest = this.manifests.get(id)
    if (!manifest || (manifest.apiVersion ?? 0) < 3) return undefined
    if (manifest.permissions?.['backend.process'] !== true) return undefined
    return manifest.backend
  }

  cspFor(id: string): string {
    const hosts = normalizeAllowlist(this.manifests.get(id)?.permissions?.network ?? [])
    return buildWidgetCsp(hosts)
  }
}

export const widgetRegistry = new WidgetRegistryService()
