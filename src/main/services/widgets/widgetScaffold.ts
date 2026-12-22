// widgetScaffold: writes a new widget from an HTML artifact.
import { recordDiagnostic } from '../../diagnostics/record'
import * as fs from 'fs'
import * as path from 'path'
import { ArtifactStoreService } from '../artifacts/ArtifactStoreService'
import { decideRequest } from '../artifacts/artifactNetworkPolicy'
import { settingsService } from '../SettingsService'
import {
  convertArtifactPage,
  scaffoldManifest,
  type VendorFile,
  type WidgetScaffoldSource
} from '../../../shared/widgetScaffold'
import type { WidgetManifest } from '../../../shared/widgets'

export interface WidgetPlan {
  manifest: WidgetManifest

  files: Record<string, string>

  vendor: VendorFile[]
  warnings: string[]

  editFile: string
}

export function planWidget(
  source: WidgetScaffoldSource,
  folder: string,
  name: string,
  pmRoot: string | null
): WidgetPlan {
  if (!pmRoot) throw new Error('Open the project the artifact belongs to first.')
  const store = new ArtifactStoreService(() => pmRoot)
  const meta = store.get(source.artifactId)
  if (!meta) throw new Error('That artifact no longer exists.')
  if (meta.type !== 'html') throw new Error('Only HTML artifacts can become widgets.')
  const content = store.readVersion(source.artifactId, source.version ?? 'latest')
  if (!content) throw new Error(`Version ${source.version} of that artifact no longer exists.`)

  const configured = settingsService.get('artifacts.networkAllowlist')
  const allowlist = [...(Array.isArray(configured) ? configured : []), ...(meta.network ?? [])]
  const page = convertArtifactPage(
    content.content,
    (url) => decideRequest(url, allowlist).allow,
    meta.network ?? []
  )
  const manifest = scaffoldManifest({
    folder,
    name,
    icon: 'i-tabler-app-window',
    permissions: {
      ...(page.network.length ? { network: page.network } : {}),
      contextCards: false
    }
  })
  return {
    manifest,
    files: { 'manifest.json': manifestJson(manifest), 'index.html': page.html, ...page.scripts },
    vendor: page.vendor,
    warnings: page.warnings,
    editFile: 'index.html'
  }
}

function manifestJson(manifest: WidgetManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

const MAX_VENDOR_BYTES = 5 * 1024 * 1024
const VENDOR_TIMEOUT_MS = 20_000

/**
 * Download the plan's CDN files. `allowed` is checked again on the final URL, so a redirect
 * can't pull in a host the artifact couldn't reach. A file that can't be fetched is reported,
 * not fatal: the rest of the page may still work.
 */
export async function fetchVendorFiles(
  vendor: readonly VendorFile[],
  allowed: (url: string) => boolean
): Promise<{ files: Record<string, Buffer>; warnings: string[] }> {
  const files: Record<string, Buffer> = {}
  const warnings: string[] = []
  await Promise.all(
    vendor.map(async (v) => {
      try {
        const res = await fetch(v.url, { signal: AbortSignal.timeout(VENDOR_TIMEOUT_MS) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        if (res.url && !allowed(res.url)) throw new Error(`redirected to ${new URL(res.url).host}`)
        const bytes = Buffer.from(await res.arrayBuffer())
        if (bytes.length > MAX_VENDOR_BYTES) throw new Error('larger than 5 MB')
        files[v.file] = bytes
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error)
        recordDiagnostic({
          level: 'warn',
          tag: 'widgets',
          msg: 'could not copy a CDN file into a new widget',
          data: { url: v.url, why }
        })
        warnings.push(`Couldn't copy ${v.url} into the widget (${why}), so the page may not work.`)
      }
    })
  )
  return { files, warnings }
}

/**
 * Write `files` as `<root>/<folder>/`. They go to a temporary folder beside `root` first and
 * land with one rename, so a half-written widget is never discovered. Refuses a folder that
 * already exists. Returns its path.
 */
export function writeWidgetFolder(
  root: string,
  folder: string,
  files: Record<string, string | Buffer>
): string {
  const dir = path.join(root, folder)
  if (fs.existsSync(dir)) {
    throw new Error(`A widget folder named "${folder}" already exists. Pick another name.`)
  }
  fs.mkdirSync(root, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(path.dirname(root), `.widget-${folder}-`))
  try {
    for (const [rel, data] of Object.entries(files)) {
      const abs = path.resolve(tmp, rel)
      if (!abs.startsWith(tmp + path.sep)) throw new Error(`Refusing to write ${rel}`)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, data)
    }
    fs.renameSync(tmp, dir)
  } catch (error) {
    fs.rmSync(tmp, { recursive: true, force: true })
    throw error
  }
  return dir
}
