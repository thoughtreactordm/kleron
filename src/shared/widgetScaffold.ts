// =============================================================================
// widgetScaffold — creating a widget from an artifact or a template (WS3-22).
// =============================================================================
// spec-widget-sdk-inspectors §4.6 items 1, 2 and 6. The shapes the renderer's
// "New widget" flow and main's writer share, plus the pure steps: the folder
// name, the manifest, and turning an HTML artifact into a page the widget CSP
// will run. No node or electron imports, so it unit-tests and bundles anywhere.
// =============================================================================

import {
  BUILTIN_WIDGET_IDS,
  WIDGET_API_VERSION,
  type WidgetManifest,
  type WidgetPermissions
} from './widgets'
import { normalizeAllowlist } from './hostAllowlist'

/** The templates that ship in the app. Each reads the records of one model type. */
export const WIDGET_TEMPLATES = [
  {
    id: 'table',
    label: 'Table with detail',
    description: 'A searchable list of records, with every field of the one you pick.',
    icon: 'i-lucide-table-2'
  },
  {
    id: 'timeline',
    label: 'Timeline',
    description: 'Records in order of a date field, grouped by year.',
    icon: 'i-lucide-calendar-range'
  },
  {
    id: 'graph',
    label: 'Graph',
    description: 'Records as nodes, joined by the fields that point at each other.',
    icon: 'i-lucide-waypoints'
  },
  {
    id: 'media',
    label: 'Media grid',
    description: 'Records as cards, with the image a field links to.',
    icon: 'i-lucide-layout-grid'
  }
] as const

export type WidgetTemplateId = (typeof WIDGET_TEMPLATES)[number]['id']

export function isWidgetTemplateId(value: unknown): value is WidgetTemplateId {
  return WIDGET_TEMPLATES.some((t) => t.id === value)
}

/** Where a new widget comes from. */
export type WidgetScaffoldSource =
  | { kind: 'artifact'; artifactId: string; version?: number }
  | { kind: 'template'; template: WidgetTemplateId; typeId: string }

/** Project widgets live in a space's `.kleron/widgets/`; global ones in `~/.kleron/widgets/`. */
export type WidgetScaffoldScope = 'project' | 'global'

export interface WidgetScaffoldRequest {
  source: WidgetScaffoldSource
  scope: WidgetScaffoldScope
  /** Display name. The folder (and id) is derived from it. */
  name: string
  /** The space a project widget goes into, and whose artifacts and model are read. */
  spaceId?: string
}

/** What creating the widget would write, shown on the consent step. */
export interface WidgetScaffoldDraft {
  folder: string
  /** The id it runs as: the folder, or `<folder>--<space key>` for a project widget. */
  widgetId: string
  /** Where it goes, for display: `.kleron/widgets/<folder>` or `~/.kleron/widgets/<folder>`. */
  location: string
  /** The space a project widget belongs to. */
  spaceName?: string
  manifest: WidgetManifest
  /** The atomic grants the manifest asks for (`widgetPermissionList`). */
  grants: string[]
  /** Every file it writes, relative to the folder. */
  files: string[]
  /** What won't carry over from the artifact, in plain language. */
  warnings: string[]
  /** A folder of that name is already there: pick another name. */
  exists: boolean
}

export interface WidgetScaffoldResult {
  widgetId: string
  /** Absolute path of the file to edit first (the template's `app.js`, the artifact's page). */
  editPath: string
  /** Problems found while writing, such as a CDN file that couldn't be fetched. */
  warnings: string[]
}

/** A project widget's id appends `--` and 8 hex digits, and must fit a 63-character host. */
const MAX_FOLDER_LENGTH = 40

/**
 * The folder (and manifest id) for a widget called `name`: lowercase, a-z 0-9
 * and single hyphens, starting with a letter. Never a built-in widget's id, and
 * never the `--<hex>` shape reserved for project widgets.
 */
export function widgetFolderName(name: string): string {
  let slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, MAX_FOLDER_LENGTH)
    .replace(/-+$/, '')
  if (!slug) slug = 'widget'
  if ((BUILTIN_WIDGET_IDS as readonly string[]).includes(slug)) slug = `${slug}-widget`
  return slug
}

/** The manifest a scaffolded widget starts with: a v2 panel widget. */
export function scaffoldManifest(input: {
  folder: string
  name: string
  icon: string
  permissions: WidgetPermissions
}): WidgetManifest {
  return {
    apiVersion: WIDGET_API_VERSION,
    id: input.folder,
    name: input.name,
    author: 'You',
    type: 'thin',
    icon: input.icon,
    entry: 'index.html',
    surfaces: ['panel'],
    panel: { title: input.name, defaultSlot: 'right', minWidth: 280 },
    trigger: {},
    permissions: input.permissions
  }
}

/** The quoted type id a template's `app.js` names, replaced when it is written. */
export const TEMPLATE_TYPE_PLACEHOLDER = "'__KLERON_TYPE_ID__'"

/** Fill a template file in for `typeId`. Type ids are `[a-z0-9.-]`, so JSON quoting is enough. */
export function fillWidgetTemplate(source: string, typeId: string): string {
  return source.split(TEMPLATE_TYPE_PLACEHOLDER).join(JSON.stringify(typeId))
}

// =============================================================================
// Artifact → widget page
// =============================================================================
// An artifact runs with inline scripts and CDN scripts allowed. A widget runs
// under `script-src 'self'` (buildWidgetCsp), so neither would run as-is. The
// page is rewritten: inline scripts move to files, CDN scripts and stylesheets
// are copied into `vendor/`, the SDK is loaded first, and the hosts the page
// still reaches (fetch, images) become its `network` permission.

/** A remote file to copy into the widget folder. */
export interface VendorFile {
  url: string
  /** Path inside the widget folder, e.g. `vendor/1-react.js`. */
  file: string
  kind: 'script' | 'style'
}

export interface ConvertedArtifactPage {
  html: string
  /** Inline scripts moved into files: path → source. */
  scripts: Record<string, string>
  vendor: VendorFile[]
  /** Bare hosts the page still reaches, for `permissions.network`. */
  network: string[]
  warnings: string[]
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
const LINK_RE = /<link\b[^>]*>/gi
const URL_RE = /\bhttps?:\/\/[^\s"'`<>()\\]+/gi
const EXECUTABLE_TYPES = new Set([
  '',
  'text/javascript',
  'application/javascript',
  'module',
  'text/ecmascript',
  'application/ecmascript'
])

/** One attribute's value from a tag's attribute text, or null when absent. */
function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(
    ` ${attrs}`
  )
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null
}

function withoutAttr(attrs: string, name: string): string {
  return attrs.replace(new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+)`, 'gi'), '')
}

/** `//host/x` reads as https; anything else not http(s) is null. */
function absoluteUrl(raw: string): string | null {
  const value = raw.trim()
  const url = value.startsWith('//') ? `https:${value}` : value
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch {
    // not an absolute URL: a relative path, handled by the caller
    return null
  }
}

/** A short file name for a vendored URL, always ending in the extension its MIME needs. */
function vendorName(url: string, n: number, ext: 'js' | 'css'): string {
  const base =
    new URL(url).pathname
      .split('/')
      .filter(Boolean)
      .pop()
      ?.replace(/\.(m?js|css)$/i, '')
      .replace(/[^a-zA-Z0-9.-]+/g, '-')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, 40) || 'file'
  return `vendor/${n}-${base}.${ext}`
}

/**
 * Rewrite an HTML artifact into a page that runs under the widget CSP.
 * `allowed(url)` is the artifact's own network policy, so the widget never
 * reaches a host the artifact couldn't. `extraHosts` (the artifact's
 * `meta.network`) are always asked for.
 */
export function convertArtifactPage(
  source: string,
  allowed: (url: string) => boolean,
  extraHosts: readonly string[] = []
): ConvertedArtifactPage {
  const scripts: Record<string, string> = {}
  const vendor: VendorFile[] = []
  const warnings = new Set<string>()
  const blocked = new Set<string>()
  const remoteImports = new Set<string>()
  let inline = 0

  const vendorUrl = (url: string, kind: VendorFile['kind']): string => {
    const known = vendor.find((v) => v.url === url)
    if (known) return known.file
    const file = vendorName(url, vendor.length + 1, kind === 'script' ? 'js' : 'css')
    vendor.push({ url, file, kind })
    if (new URL(url).hostname === 'fonts.googleapis.com') {
      warnings.add("Web fonts don't load in widgets, so text falls back to the theme's font.")
    }
    return file
  }

  let html = source.replace(SCRIPT_RE, (whole, attrs: string, body: string) => {
    const src = attr(attrs, 'src')
    if (src !== null) {
      const url = absoluteUrl(src)
      if (!url) {
        warnings.add(`The script "${src}" isn't part of the artifact, so it was left out.`)
        return ''
      }
      if (!allowed(url)) {
        blocked.add(new URL(url).hostname)
        return whole
      }
      return `<script${withoutAttr(attrs, 'src')} src="${vendorUrl(url, 'script')}"></script>`
    }
    const type = (attr(attrs, 'type') ?? '').trim().toLowerCase()
    if (!EXECUTABLE_TYPES.has(type)) return whole // data blocks (JSON, templates) don't run
    if (!body.trim()) return ''
    for (const m of body.matchAll(/\b(?:from|import)\s*\(?\s*["'`](https?:\/\/[^"'`]+)/g)) {
      remoteImports.add(m[1])
    }
    const file = `script-${++inline}.js`
    scripts[file] = body.replace(/^\s*\n/, '')
    return `<script${attrs} src="${file}"></script>`
  })

  html = html.replace(LINK_RE, (tag) => {
    const rel = (attr(tag.slice(5), 'rel') ?? '').toLowerCase()
    const href = attr(tag.slice(5), 'href')
    if (!rel.split(/\s+/).includes('stylesheet') || href === null) return tag
    const url = absoluteUrl(href)
    if (!url) return tag
    if (!allowed(url)) {
      blocked.add(new URL(url).hostname)
      return tag
    }
    return tag.replace(href, vendorUrl(url, 'style'))
  })

  if (remoteImports.size > 0) {
    warnings.add(
      `Modules imported from a URL won't load (${[...remoteImports].join(', ')}). Copy them into the widget folder and import them by path.`
    )
  }
  if (
    /<[a-z][^>]*\son[a-z]+\s*=\s*["']/i.test(html) ||
    /\bhref\s*=\s*["']\s*javascript:/i.test(html)
  ) {
    warnings.add(
      'Inline event handlers (onclick="…") and javascript: links don\'t run in widgets. Move them into the script with addEventListener.'
    )
  }
  if (/\b(?:eval|new\s+Function)\s*\(/.test(Object.values(scripts).join('\n'))) {
    warnings.add(
      "eval and new Function are blocked in widgets, so code that relies on them won't run."
    )
  }
  for (const host of blocked) {
    warnings.add(`${host} isn't allowed for this artifact, so what it loads from there stays out.`)
  }

  // The hosts the page and its scripts still reach at run time.
  const reached = new Set<string>(normalizeAllowlist(extraHosts))
  const vendored = new Set(vendor.map((v) => v.url))
  for (const text of [html, ...Object.values(scripts)]) {
    for (const m of text.matchAll(URL_RE)) {
      const url = m[0].replace(/[.,;]+$/, '')
      if (vendored.has(url) || !allowed(url)) continue
      try {
        reached.add(new URL(url).hostname.toLowerCase())
      } catch {
        // a URL-looking fragment that doesn't parse grants nothing
      }
    }
  }

  return {
    html: withSdk(html),
    scripts,
    vendor,
    network: [...reached].sort(),
    warnings: [...warnings]
  }
}

/** Load the SDK before anything else on the page. */
function withSdk(html: string): string {
  const tag = '<script src="/__kleron.js"></script>'
  const head = /<head\b[^>]*>/i.exec(html)
  if (head) return html.replace(head[0], `${head[0]}\n    ${tag}`)
  const root = /<html\b[^>]*>/i.exec(html)
  if (root) return html.replace(root[0], `${root[0]}\n<head>${tag}</head>`)
  return `${tag}\n${html}`
}
