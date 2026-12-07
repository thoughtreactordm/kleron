// =============================================================================
// widgetScaffold — write a new widget from an artifact or a template (WS3-22).
// =============================================================================
// spec-widget-sdk-inspectors §4.6 items 1, 2 and 6. `planWidget` works out the
// manifest and files (pure but for reading the artifact); `writeWidgetFolder`
// puts them on disk in one rename, so discovery never sees half a widget.
// Trust and approval are the caller's: widgetHandlers records them right after
// the rename, before the file watcher's change event is handled.
// =============================================================================

import * as fs from 'fs'
import * as path from 'path'
import { ArtifactStoreService } from '../artifacts/ArtifactStoreService'
import { decideRequest } from '../artifacts/artifactNetworkPolicy'
import { settingsService } from '../SettingsService'
import {
  convertArtifactPage,
  fillWidgetTemplate,
  scaffoldManifest,
  WIDGET_TEMPLATES,
  type VendorFile,
  type WidgetScaffoldSource,
  type WidgetTemplateId
} from '../../../shared/widgetScaffold'
import { WIDGET_MODEL_TYPE_PATTERN, type WidgetManifest } from '../../../shared/widgets'
import tableHtml from './templates/table/index.html?raw'
import tableJs from './templates/table/app.js?raw'
import timelineHtml from './templates/timeline/index.html?raw'
import timelineJs from './templates/timeline/app.js?raw'
import graphHtml from './templates/graph/index.html?raw'
import graphJs from './templates/graph/app.js?raw'
import mediaHtml from './templates/media/index.html?raw'
import mediaJs from './templates/media/app.js?raw'

const TEMPLATE_FILES: Record<WidgetTemplateId, { html: string; js: string }> = {
  table: { html: tableHtml, js: tableJs },
  timeline: { html: timelineHtml, js: timelineJs },
  graph: { html: graphHtml, js: graphJs },
  media: { html: mediaHtml, js: mediaJs }
}

/** What a new widget is made of, before anything is written. */
export interface WidgetPlan {
  manifest: WidgetManifest
  /** Text files, by path inside the folder. `manifest.json` included. */
  files: Record<string, string>
  /** Remote files to copy in when the widget is created. */
  vendor: VendorFile[]
  warnings: string[]
  /** The file to open for editing first. */
  editFile: string
}

/**
 * Work out a widget's manifest and files. `pmRoot` is the project whose
 * artifacts are read (the request's space). Throws with a message the user can
 * act on when the source can't be used.
 */
export function planWidget(
  source: WidgetScaffoldSource,
  folder: string,
  name: string,
  pmRoot: string | null
): WidgetPlan {
  if (source.kind === 'template') {
    const template = WIDGET_TEMPLATES.find((t) => t.id === source.template)
    if (!template) throw new Error(`There is no "${String(source.template)}" template.`)
    if (typeof source.typeId !== 'string' || !WIDGET_MODEL_TYPE_PATTERN.test(source.typeId)) {
      throw new Error('Pick a model type for the template to read.')
    }
    const manifest = scaffoldManifest({
      folder,
      name,
      icon: template.icon,
      permissions: { 'model.read': [source.typeId] }
    })
    const files = TEMPLATE_FILES[template.id]
    return {
      manifest,
      files: {
        'manifest.json': manifestJson(manifest),
        'index.html': files.html,
        'app.js': fillWidgetTemplate(files.js, source.typeId)
      },
      vendor: [],
      warnings: [],
      editFile: 'app.js'
    }
  }

  if (!pmRoot) throw new Error('Open the project the artifact belongs to first.')
  const store = new ArtifactStoreService(() => pmRoot)
  const meta = store.get(source.artifactId)
  if (!meta) throw new Error('That artifact no longer exists.')
  if (meta.type !== 'html') throw new Error('Only HTML artifacts can become widgets.')
  const content = store.readVersion(source.artifactId, source.version ?? 'latest')
  if (!content) throw new Error(`Version ${source.version} of that artifact no longer exists.`)

  // The widget may reach what the artifact could, and nothing more.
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
    icon: 'i-lucide-app-window',
    // The page never calls kleron.select, so it doesn't ask for context cards.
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

/** Largest CDN file copied into a widget. */
const MAX_VENDOR_BYTES = 5 * 1024 * 1024
const VENDOR_TIMEOUT_MS = 20_000

/**
 * Download the plan's CDN files. `allowed` is checked again on the final URL,
 * so a redirect can't pull in a host the artifact couldn't reach. A file that
 * can't be fetched is reported, not fatal: the rest of the page may still work.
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
        console.warn('[widgets] could not copy a CDN file into a new widget', { url: v.url, why })
        warnings.push(`Couldn't copy ${v.url} into the widget (${why}), so the page may not work.`)
      }
    })
  )
  return { files, warnings }
}

/**
 * Write `files` as `<root>/<folder>/`. They go to a temporary folder beside
 * `root` first and land with one rename, so a half-written widget is never
 * discovered. Refuses a folder that already exists. Returns its path.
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
