// =============================================================================
// ArtifactViewService — the WebContentsView behind an `html` artifact (WS14-5).
// =============================================================================
// Owns two things the renderer must never touch:
//
//   1. The `artifact:<id>` partition — a non-`persist:` session, so cookies and
//      localStorage live in memory and are invisible to both the app's default
//      session and every other artifact. The `kleron-artifact://` handler and
//      the egress policy are installed on it here, because a partitioned
//      session inherits neither from the default session.
//
//   2. The `kind: 'static'` PreviewSession that mounts it. Artifacts reuse
//      PreviewSessionManager wholesale (WS14-4) rather than growing a second
//      WebContentsView owner — that shared CDP attach is what lets WS14-9 hand
//      the agent a screenshot of its own artifact.
//
// Configuration is one-way: an Electron session cannot be reconfigured after
// creation, so the allowlist is read per-request from settings rather than
// captured at setup time.
// =============================================================================

import { app, session as electronSession, shell, type Session } from 'electron'
import {
  artifactUrl,
  type ArtifactBlockedRequest,
  type ArtifactVersionRef
} from '../../../shared/artifacts'
import type { PreviewSession } from '../../../shared/preview/preview'
import { settingsService } from '../SettingsService'
import { getLivePmRoots, getPmRoot } from '../projectState'
import { getPreviewSessionManager } from '../../preview/PreviewSessionManager'
import { getExtraArtifactStores, registerArtifactProtocolHandler } from './artifactProtocol'
import { applyArtifactNetworkPolicy } from './artifactNetworkPolicy'
import { ArtifactStoreService, artifactStoreService } from './ArtifactStoreService'
import { artifactConsoleLog } from './artifactConsoleLog'
import { parseExternalHttpUrl } from '../../util/urlSafety'

/** Partition string for an artifact. Not `persist:` — storage is ephemeral. */
export function artifactPartition(id: string): string {
  return `artifact:${id}`
}

export class ArtifactViewService {
  /** artifactId → preview session id, for artifacts currently mounted. */
  private readonly mounted = new Map<string, string>()
  /** partition → configured session, so setup runs exactly once per artifact. */
  private readonly configured = new Map<string, Session>()
  /**
   * Electron `Session` → artifactId. The `web-contents-created` hook only knows
   * which session a new webContents belongs to, and console capture (WS14-9)
   * needs to file its entries under an artifact id.
   */
  private readonly sessionOwners = new Map<Session, string>()
  /** artifactId → the artifact's own `meta.network` additions. */
  private readonly extraOrigins = new Map<string, string[]>()
  /**
   * artifactId → owning artifact store (a space PM root or a Familiar personal
   * library store). Warm spaces keep their artifact views alive while another
   * space is visible, and personal artifacts live outside any space root.
   */
  private readonly artifactStores = new Map<string, ArtifactStoreService>()
  /** Serializes open/close transitions per artifact so rapid switches never race. */
  private readonly pendingOps = new Map<string, Promise<unknown>>()

  private onBlocked: ((blocked: ArtifactBlockedRequest) => void) | null = null
  private webContentsGuardsInstalled = false

  /** Run an artifact lifecycle op sequentially per `artifactId`. */
  private enqueue<T>(artifactId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.pendingOps.get(artifactId) ?? Promise.resolve()
    const next = prev
      .catch(() => {
        // prior op's error already surfaced to its caller; keep the queue moving
      })
      .then(fn)
    this.pendingOps.set(artifactId, next)
    void next.finally(() => {
      if (this.pendingOps.get(artifactId) === next) this.pendingOps.delete(artifactId)
    })
    return next
  }

  /**
   * Resolve the store that owns `artifactId`: its remembered store first, then
   * the visible space's PM root, then any other live space's PM root, then any
   * registered extra stores (e.g. Familiar personal libraries).
   */
  private resolveStoreFor(artifactId: string): {
    store: ArtifactStoreService
  } {
    const remembered = this.artifactStores.get(artifactId)
    if (remembered?.get(artifactId)) return { store: remembered }

    const candidates: string[] = []
    const visible = getPmRoot()
    if (visible) candidates.push(visible)
    for (const root of getLivePmRoots()) {
      if (!candidates.includes(root)) candidates.push(root)
    }
    for (const root of candidates) {
      const store = new ArtifactStoreService(() => root)
      if (store.get(artifactId)) {
        this.artifactStores.set(artifactId, store)
        return { store }
      }
    }
    for (const extra of getExtraArtifactStores()) {
      if (extra.get(artifactId)) {
        this.artifactStores.set(artifactId, extra)
        return { store: extra }
      }
    }
    return { store: artifactStoreService }
  }

  /** Report cancelled requests to the panel so a broken CDN fetch is visible. */
  setBlockedListener(listener: (blocked: ArtifactBlockedRequest) => void): void {
    this.onBlocked = listener
  }

  /** Preview session id for a mounted artifact, or null when it isn't mounted. */
  getSessionId(artifactId: string): string | null {
    return this.mounted.get(artifactId) ?? null
  }

  /**
   * Mount (or re-point) the view for `artifactId` at `version` and return the
   * session the renderer positions.
   *
   * A session's `staticUrl` is fixed at creation, so switching versions tears
   * the old session down and mounts a fresh one; asking for the version that is
   * already loaded reuses the live session, and revives it if it was stopped or
   * crashed.
   */
  open(artifactId: string, version: ArtifactVersionRef = 'latest'): Promise<PreviewSession> {
    return this.enqueue(artifactId, async () => {
      const { store } = this.resolveStoreFor(artifactId)
      const meta = store.get(artifactId)
      if (!meta) throw new Error(`Artifact "${artifactId}" no longer exists.`)
      if (meta.type !== 'html') {
        throw new Error(`Artifact "${artifactId}" is ${meta.type}; only html mounts a web view.`)
      }

      const resolved = store.resolveVersion(meta, version)
      if (!resolved) throw new Error(`Artifact "${artifactId}" has no version ${String(version)}.`)

      // Refreshed before the session is configured: a new version may widen the
      // artifact's own network additions.
      this.extraOrigins.set(artifactId, meta.network ?? [])

      const url = artifactUrl(artifactId, resolved.version)
      const manager = getPreviewSessionManager()

      const existingId = this.mounted.get(artifactId)
      if (existingId) {
        const existing = manager.get(existingId)
        if (existing && existing.staticUrl === url) {
          if (existing.status === 'ready' || existing.status === 'starting') return existing
          if (existing.status === 'sleeping') return manager.wake(existingId)
          // A restart re-runs the page's scripts, so the retained console output
          // describes a load that no longer exists.
          artifactConsoleLog.clear(artifactId)
          return manager.restart(existingId)
        }
        await manager.stop(existingId)
        this.mounted.delete(artifactId)
      }

      // A different version is a different document; its predecessor's console
      // output would only mislead the agent reading it back (WS14-9).
      artifactConsoleLog.clear(artifactId)

      // Protocol handler + egress policy must be live before the view loads.
      this.ensureSession(artifactId)

      const created = manager.create({
        kind: 'static',
        staticUrl: url,
        partition: artifactPartition(artifactId)
      })
      this.mounted.set(artifactId, created.id)
      return manager.start(created.id)
    })
  }

  /** Unmount the artifact's view. Idempotent; the partition itself persists. */
  close(artifactId: string): Promise<void> {
    return this.enqueue(artifactId, async () => {
      const sessionId = this.mounted.get(artifactId)
      if (!sessionId) return
      this.mounted.delete(artifactId)
      await getPreviewSessionManager().stop(sessionId)
    })
  }

  /**
   * Effective allowlist for an artifact — the user's setting plus the
   * artifact's declared extras. Read fresh on every request so an edit in
   * Settings applies on the next reload.
   */
  private allowlistFor(artifactId: string): string[] {
    const configured = settingsService.get('artifacts.networkAllowlist')
    const base = Array.isArray(configured) ? (configured as string[]) : []
    return [...base, ...(this.extraOrigins.get(artifactId) ?? [])]
  }

  /** Create and configure the artifact's partition session, once. */
  private ensureSession(artifactId: string): Session {
    const partition = artifactPartition(artifactId)
    const cached = this.configured.get(partition)
    if (cached) return cached

    const target = electronSession.fromPartition(partition)
    const pinnedStore =
      this.artifactStores.get(artifactId) ?? new ArtifactStoreService(() => getPmRoot())
    registerArtifactProtocolHandler(target, pinnedStore)
    applyArtifactNetworkPolicy(
      target,
      artifactId,
      () => this.allowlistFor(artifactId),
      (blocked) => this.onBlocked?.(blocked)
    )

    // Agent-authored markup gets no device access of any kind.
    target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    target.setPermissionCheckHandler(() => false)
    target.setDevicePermissionHandler(() => false)

    this.configured.set(partition, target)
    this.sessionOwners.set(target, artifactId)
    this.installWebContentsGuards()
    return target
  }

  /**
   * Per-webContents wiring for artifact views, installed once on `app`:
   *
   *   • `window.open` / `target="_blank"` would otherwise spawn a real
   *     BrowserWindow outside every guard above. Deny it, and hand plain web
   *     links to the user's browser instead — the click was a user gesture, and
   *     the browser is the right place for the open web.
   *
   *   • Console output is teed into `artifactConsoleLog` so an agent can read
   *     back what its own page logged and threw (WS14-9).
   *
   * Installed on `app` rather than on the view because PreviewSessionManager
   * owns the WebContentsView and does not expose it. `web-contents-created`
   * fires at construction, before `loadURL` — which is precisely why console
   * capture lives here and not behind the post-load CDP attach.
   */
  private installWebContentsGuards(): void {
    if (this.webContentsGuardsInstalled) return
    this.webContentsGuardsInstalled = true

    app.on('web-contents-created', (_event, contents) => {
      const artifactId = this.sessionOwners.get(contents.session)
      if (!artifactId) return

      contents.setWindowOpenHandler(({ url }) => {
        const safeUrl = parseExternalHttpUrl(url)
        if (safeUrl) void shell.openExternal(safeUrl)
        return { action: 'deny' }
      })

      contents.on('console-message', (details) => {
        artifactConsoleLog.record(artifactId, {
          level: details.level,
          text: details.message,
          source: details.sourceId,
          line: details.lineNumber
        })
      })

      // A renderer crash produces no console output at all, and is the one
      // failure an agent would otherwise read as "nothing went wrong".
      contents.on('render-process-gone', (_e, gone) => {
        artifactConsoleLog.record(artifactId, {
          level: 'error',
          text: `The artifact's renderer process ended (${gone.reason}).`
        })
      })

      contents.on('did-fail-load', (_e, code, description, validatedURL, isMainFrame) => {
        if (!isMainFrame || code === -3 /* ERR_ABORTED — a navigation we replaced */) return
        artifactConsoleLog.record(artifactId, {
          level: 'error',
          text: `Failed to load ${validatedURL}: ${description} (${code}).`
        })
      })
    })
  }
}

export const artifactViewService = new ArtifactViewService()
