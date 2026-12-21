// The privileged `kleron-artifact://` scheme. The id is the URL host, which Chromium lowercases,
// so artifact ids must be lowercase.
import { protocol, type Session } from 'electron'
import { ARTIFACT_ID_PATTERN, ARTIFACT_SCHEME } from '../../../shared/artifacts'
import {
  artifactStoreService,
  parseVersionRef,
  type ArtifactStoreService
} from './ArtifactStoreService'
import { createRepeatCollapser, serializeError } from '../../../shared/diagnostics'
import { recordDiagnostic } from '../../diagnostics/record'

const artifactReadFold = createRepeatCollapser(60_000)

function recordArtifactReadFailure(id: string, ref: string, err: unknown): void {
  const { report: first, repeats } = artifactReadFold(
    `artifact:read-failed\u0000${id}\u0000${ref}`,
    Date.now()
  )
  if (!first) return
  recordDiagnostic({
    level: 'debug',
    tag: 'artifact:read-failed',
    msg: 'artifact read failed',
    data: { id, ref, ...(repeats ? { repeats } : {}), error: serializeError(err) }
  })
}

let extraStoresProvider: (() => ArtifactStoreService[]) | null = null

export function setExtraArtifactStoresProvider(
  provider: (() => ArtifactStoreService[]) | null
): void {
  extraStoresProvider = provider
}

export function getExtraArtifactStores(): ArtifactStoreService[] {
  if (!extraStoresProvider) return []
  try {
    return extraStoresProvider()
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'squad:artifact-stores',
      msg: 'resolving personal artifact stores failed',
      data: { error: serializeError(err) }
    })
    return []
  }
}

/**
 * Declare the scheme as privileged. MUST run before `app.whenReady()` — Chromium locks its
 * scheme registry at startup.
 */
export function registerArtifactScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ARTIFACT_SCHEME,
      privileges: {
        standard: true,

        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ])
}

/**
 * Called again per `artifact:<id>` partition: a partitioned session doesn't inherit the default
 * session's protocol handlers.
 */
export function registerArtifactProtocolHandler(
  session?: Session,
  store: ArtifactStoreService = artifactStoreService
): void {
  const target = session ? session.protocol : protocol
  if (target.isProtocolHandled(ARTIFACT_SCHEME)) return
  target.handle(ARTIFACT_SCHEME, (request) => serveArtifactRequest(request.url, store))
}

export function serveArtifactRequest(
  url: string,
  store: ArtifactStoreService = artifactStoreService
): Response {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return text(400, 'Malformed artifact URL')
  }

  const id = parsed.hostname
  if (!ARTIFACT_ID_PATTERN.test(id)) return text(400, 'Invalid artifact id')

  const segments = parsed.pathname.split('/').filter(Boolean)
  if (segments.length > 1) return text(404, 'Not found')

  const ref = parseVersionRef(segments[0])
  if (ref === null) return text(400, 'Malformed artifact version')

  let found: ReturnType<ArtifactStoreService['readVersionBytes']> = null
  try {
    found = store.readVersionBytes(id, ref)
  } catch (err) {
    recordArtifactReadFailure(id, segments[0] ?? '', err)
  }
  if (!found) {
    for (const extra of getExtraArtifactStores()) {
      try {
        found = extra.readVersionBytes(id, ref)
        if (found) break
      } catch (err) {
        recordArtifactReadFailure(id, segments[0] ?? '', err)
      }
    }
  }
  if (!found) return text(404, 'Not found')

  return new Response(new Uint8Array(found.bytes), {
    status: 200,
    headers: {
      'content-type': found.mime,

      // `latest` is mutable and versions are re-ingestable during authoring — never let a sandboxed
      // view hold a stale copy.
      'cache-control': 'no-store',
      'x-artifact-version': String(found.version.version)
    }
  })
}

function text(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' }
  })
}
