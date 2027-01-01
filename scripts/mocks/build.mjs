// Bundles one mock folder into a self-contained HTML file,
// `scripts/mocks/dist/<mock>[-view].html`, for publishing as a Kleron artifact. Run with `npm run
// mock -- <mock> [view]`. Mocks use fixture data only: no stores, no IPC.
import { build } from 'vite'
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
process.env.VITE_CONFIG_NATIVE_IGNORE_WARNING ??= 'true'
const mock = process.argv[2]
if (!mock) {
  console.error(
    'Usage: npm run mock -- <mock> [view]  (a folder in scripts/mocks/local or scripts/mocks)'
  )
  process.exit(1)
}
const view = process.argv[3]
if (view) process.env.VITE_MOCK_VIEW = view
const localDir = join(here, 'local', mock)
process.env.MOCK_DIR = existsSync(localDir) ? localDir : join(here, mock)
process.env.MOCK = mock
await build({ configFile: join(here, 'vite.config.mts'), logLevel: 'warn' })
const out = join(here, 'dist', mock)
let html = readFileSync(join(out, 'index.html'), 'utf8')
html = html.replace(
  /<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g,
  (_, href) => `<style>${readFileSync(join(out, href.replace(/^\.\//, '')), 'utf8')}</style>`
)
html = html.replace(
  /<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g,
  (_, src) =>
    `<script type="module">${readFileSync(join(out, src.replace(/^\.\//, '')), 'utf8').replace(/<\/script/g, '<\\/script')}</script>`
)
const file = join(here, 'dist', view ? `${mock}-${view}.html` : `${mock}.html`)
writeFileSync(file, html)
console.log(
  file,
  (html.length / 1024).toFixed(0) + ' KB',
  readdirSync(join(out, 'assets')).length,
  'assets inlined'
)
