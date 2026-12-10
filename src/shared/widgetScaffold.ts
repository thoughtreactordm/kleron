// =============================================================================
// widgetScaffold — creating a widget from an HTML artifact (WS3-22).
// =============================================================================
// spec-widget-sdk-inspectors §4.6 items 1, 2 and 6. The shapes the renderer's
// "New widget" flow and main's writer share, plus the pure steps: the folder
// name, the manifest, and turning an HTML artifact into a page the widget CSP
// will run. No node or electron imports, so it unit-tests and bundles anywhere.
// =============================================================================

import {
  BUILTIN_WIDGET_IDS,
  WIDGET_API_VERSION,
  type WidgetBackendConfig,
  type WidgetCommandConfig,
  type WidgetManifest,
  type WidgetPermissions
} from './widgets'
import { normalizeAllowlist } from './hostAllowlist'

/** Where a new widget comes from. */
export type WidgetScaffoldSource = { kind: 'artifact'; artifactId: string; version?: number }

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
  /** Absolute path of the file to edit first: the artifact's page. */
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

/** The manifest a scaffolded widget starts with: an apiVersion 3 panel widget. */
export function scaffoldManifest(input: {
  folder: string
  name: string
  icon: string
  permissions: WidgetPermissions
  commands?: WidgetCommandConfig[]
  backend?: WidgetBackendConfig
}): WidgetManifest {
  const permissions: WidgetPermissions = {
    ...input.permissions,
    ...(input.backend ? { 'backend.process': true } : {})
  }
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
    ...(input.commands && input.commands.length > 0 ? { commands: input.commands } : {}),
    ...(input.backend ? { backend: input.backend } : {}),
    trigger: {},
    permissions
  }
}

export interface V3WidgetTemplateInput {
  name: string
  icon?: string
  /** Include a zero-dependency Node companion backend (`backend.cjs`). */
  includeBackend?: boolean
  /** When `includeBackend` is true, also wire `--mcp` dual-channel MCP server support. */
  includeMcp?: boolean
  permissions?: WidgetPermissions
  commands?: WidgetCommandConfig[]
}

export interface V3WidgetTemplate {
  folder: string
  manifest: WidgetManifest
  files: Record<string, string>
}

/**
 * Zero-dependency Node.js companion backend boilerplate supporting Kleron's
 * dual-channel v3 protocol: newline-delimited JSON-RPC 2.0 over stdin/stdout
 * for widget UI calls (`kleron.backend.call` / `onEvent`), and optional stdio
 * MCP (`--mcp` / `KLERON_BACKEND_MODE=mcp`) for agents and delegates.
 */
export function scaffoldCompanionBackendSource(input: {
  id: string
  name: string
  mcp?: boolean
}): string {
  const safeName = JSON.stringify(input.name)
  const safeId = JSON.stringify(input.id)
  const toolName = `${input.id.replace(/-/g, '_')}_ping`
  const mcpBlock = input.mcp
    ? `
if (process.argv.includes('--mcp') || process.env.KLERON_BACKEND_MODE === 'mcp') {
  runMcp()
} else {
  runRpc()
}

function runMcp() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    if (!line.trim()) return
    let req
    try {
      req = JSON.parse(line)
    } catch {
      return
    }
    if (req.method === 'notifications/initialized') return
    if (req.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: ${safeId}, version: '0.1.0' }
        }
      })
      return
    }
    if (req.method === 'tools/list') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          tools: [
            {
              name: ${JSON.stringify(toolName)},
              description: 'Check companion backend health for ' + ${safeName},
              inputSchema: { type: 'object', properties: {} }
            }
          ]
        }
      })
      return
    }
    if (req.method === 'tools/call') {
      const name = req.params && req.params.name
      if (name === ${JSON.stringify(toolName)}) {
        send({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: true, widgetId: WIDGET_ID }) }]
          }
        })
        return
      }
      send({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32601, message: 'Unknown tool: ' + String(name) }
      })
      return
    }
    send({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: 'Method not found: ' + String(req.method) }
    })
  })
}
`
    : `
runRpc()
`

  return `'use strict'
// Companion backend for ${input.name} (apiVersion 3).
// Runs under Kleron's built-in Electron Node (runtime: "node") by default.
const readline = require('readline')

const WIDGET_ID = process.env.KLERON_WIDGET_ID || ${safeId}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\\n')
}

function runRpc() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    if (!line.trim()) return
    let req
    try {
      req = JSON.parse(line)
    } catch {
      return
    }
    if (req.method === 'ping') {
      send({ jsonrpc: '2.0', id: req.id, result: { ok: true, widgetId: WIDGET_ID } })
      return
    }
    send({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: 'Unknown method: ' + String(req.method) }
    })
  })
}
${mcpBlock.trimStart()}`
}

/**
 * Scaffold a minimal, valid `apiVersion: 3` widget starter (manifest, HTML,
 * JS, and optional companion backend boilerplate).
 */
export function scaffoldV3WidgetTemplate(input: V3WidgetTemplateInput): V3WidgetTemplate {
  const folder = widgetFolderName(input.name)
  const includeBackend = input.includeBackend === true
  const includeMcp = includeBackend && input.includeMcp === true
  const backend: WidgetBackendConfig | undefined = includeBackend
    ? {
        entry: 'backend.cjs',
        runtime: 'node',
        ...(includeMcp ? { mcp: true } : {}),
        restartPolicy: 'on-failure'
      }
    : undefined
  const manifest = scaffoldManifest({
    folder,
    name: input.name,
    icon: input.icon ?? 'i-lucide-sparkles',
    permissions: input.permissions ?? {},
    commands: input.commands,
    backend
  })

  const html = [
    '<!doctype html>',
    '<html>',
    '  <head>',
    '    <meta charset="utf-8" />',
    '    <script src="/__kleron.js"></script>',
    '    <link rel="stylesheet" href="/__kleron.css" />',
    '  </head>',
    '  <body style="margin: 0; padding: 12px">',
    `    <div id="app" class="k-stack"><strong class="k-highlighted">${input.name}</strong></div>`,
    '    <script type="module" src="app.js"></script>',
    '  </body>',
    '</html>',
    ''
  ].join('\n')

  const appJs = includeBackend
    ? [
        `const app = document.getElementById('app')`,
        `kleron.backend.status().then((s) => kleron.log('backend status', s))`,
        `kleron.backend.call('ping').then((res) => {`,
        `  const p = document.createElement('p')`,
        `  p.className = 'k-muted'`,
        `  p.textContent = 'Backend ready: ' + JSON.stringify(res)`,
        `  app.append(p)`,
        `})`,
        ''
      ].join('\n')
    : [`kleron.onSpace((space) => {`, `  kleron.log('active space', space)`, `})`, ''].join('\n')

  const files: Record<string, string> = {
    'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'index.html': html,
    'app.js': appJs
  }
  if (includeBackend) {
    files['backend.cjs'] = scaffoldCompanionBackendSource({
      id: folder,
      name: input.name,
      mcp: includeMcp
    })
  }
  return { folder, manifest, files }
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
