/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
/**
 * End-to-end smoke for the remote client (spec-kleron-remote §10).
 *
 *   npm run build:remote && npm run smoke:remote
 *
 * The unit tests cover the shim against a fake gateway. This covers the one
 * thing they cannot: that the *built bundle* assembles `window.api` from the
 * real `src/preload` over the shim and that a renderer call round-trips. If
 * finding 1 ever stops being true — a preload module reaches for an Electron
 * API the stub doesn't have, a build define drifts — this is what says so.
 *
 * It stubs the gateway rather than running one: the gateway needs Electron,
 * and its own behaviour is covered by `src/main/remote/__tests__`.
 */
import { createServer } from 'http'
import { readFile } from 'fs/promises'
import { createRequire } from 'module'
import { dirname, extname, join, normalize, resolve } from 'path'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
// Resolved rather than imported: this script is ESM and playwright is CJS, and
// it is a devDependency the rest of the repo reaches the same way.
const { chromium } = require('playwright')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'out/remote')

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml'
}

const calls = []
let pushFrame = null

/** The scope the stub pairs at. `SMOKE_SCOPE=read` checks the read-only shell. */
const SCOPE = process.env.SMOKE_SCOPE === 'read' ? 'read' : 'control'

const NOW = Date.now()
const CONVERSATION = { id: 'c1', title: 'Hello from the desktop', updatedAt: NOW }

const AVATAR = { species: 'fox', color: 'amber', eye: 'amber', tone: 'soft' }
const SCOUT = { id: 'scout', name: 'Scout', avatar: AVATAR }
const ASK = {
  id: 'ask-1',
  ask: { kind: 'tool', question: 'Run the migration?' },
  familiar: SCOUT,
  spaceId: null,
  label: 'Run the migration?',
  job: null,
  options: [],
  createdAt: NOW - 120_000
}

/** Enough of a desktop for a thread to open: a conversation and two messages. */
function reply(channel, args) {
  switch (channel) {
    case 'chat:listConversations':
      return [CONVERSATION]
    case 'chat:getConversation':
      return { ...CONVERSATION, cwd: null, sessionIds: null, pinned: false, agentIcon: '' }
    case 'chat:getMessages':
      return {
        messages: [
          {
            id: 'm1',
            conversationId: args[0],
            role: 'user',
            content: 'What does the gateway do?',
            timestamp: new Date(NOW - 60_000).toISOString(),
            sortOrder: 0,
            // `parts` is never null out of the real DB (`toRuntimeMessage`
            // reads `.length` straight off it), so the stub matches that.
            parts: []
          },
          {
            id: 'm2',
            conversationId: args[0],
            role: 'assistant',
            content: 'It serves `/rpc` and `/events` to a paired device.',
            timestamp: new Date(NOW - 30_000).toISOString(),
            sortOrder: 1,
            parts: []
          }
        ],
        hasMore: false
      }
    case 'settings:getAll':
      return { 'appearance.colorMode': 'dark' }
    case 'claudeStream:isAlive':
      return false
    // Both are allowlisted and both return arrays on a real desktop; a `null`
    // here makes the stores that read them throw, which is the stub's fault
    // rather than the client's.
    case 'chat:listSubagentRuns':
    case 'chat:listAgentRuns':
      return []
    case 'wiki:getIndex':
      return { entries: [] }
    // The Familiars tab reads the squad through the renderer's own store, so
    // the stub answers every read that store makes (§3.6).
    case 'squad:list':
      return { familiars: [{ ...SCOUT, builtIn: true }], broken: [], removedBuiltIns: [] }
    case 'squad:asks':
      return [ASK]
    case 'squad:status':
      return [
        {
          familiar: 'scout',
          state: 'needs-you',
          asks: [{ id: ASK.id, label: ASK.label, createdAt: ASK.createdAt }],
          job: {
            id: 'j1',
            title: 'Port the importer',
            spaceId: null,
            chatId: 'c1',
            startedAt: NOW
          },
          nextUp: [],
          tally: { doneToday: 0, inReview: 0, nextUp: 0 },
          waitReason: null,
          paused: false,
          squadPaused: false,
          lastFinishedAt: null
        }
      ]
    case 'squad:summary':
      return null
    case 'squad:list-parked':
      return []
    case 'squad:act-ask':
      return { ok: true }
    default:
      return null
  }
}

/**
 * Channels a real gateway refuses but the renderer's stores still call. Refusing
 * them here is the point: it proves the client degrades the way the desktop code
 * already expects (each of these is caught at its call site) rather than only
 * working against a stub that answers everything.
 */
const REFUSED = new Set(['squad:avatar-renders', 'space:get', 'fs:readFile'])

/**
 * The same origin rule `RemoteGateway.applyCors` applies, deliberately no
 * wider (review, round 4).
 *
 * An earlier version of this stub answered every origin with `*`, which made
 * the run pass while the real gateway sent no CORS headers at all and would
 * have been blocked by the browser on every call. Matching the gateway is what
 * stops that happening again; the gateway's own list is covered by tests in
 * `src/main/remote/__tests__/gateway.test.ts`.
 *
 * `DEV_ORIGIN` is behind a flag here for the same reason it is in the gateway
 * (review, round 6): the real one takes `!app.isPackaged`, so it allows
 * `http://localhost:<port>` in `dev:remote` and nothing like it in a shipped
 * build. This smoke serves the bundle from exactly such an origin, so it is a
 * dev run by definition — the flag is on, and spelled out rather than implied.
 */
const ALLOWED_ORIGINS = ['https://localhost', 'capacitor://localhost', 'ionic://localhost']
const DEV_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/
const ALLOW_DEV_ORIGIN = true

function corsFor(req) {
  const origin = req.headers.origin
  if (typeof origin !== 'string') return {}
  if (!ALLOWED_ORIGINS.includes(origin) && !(ALLOW_DEV_ORIGIN && DEV_ORIGIN.test(origin))) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Last-Event-ID',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600'
  }
}

/** The stub desktop: `/pair`, `/rpc` and `/events`, on its own origin. */
const gateway = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const cors = corsFor(req)
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()

  if (url.pathname === '/session') {
    calls.push('session')
    res.writeHead(200, { 'Content-Type': 'application/json', ...cors })
    return res.end(
      JSON.stringify({
        device: { id: 'd1', name: 'Pixel', scope: SCOPE, createdAt: NOW, lastSeenAt: NOW },
        desktopName: 'Kleron',
        appVersion: '0.0.0-smoke',
        projectName: 'kleron',
        windowOpen: true
      })
    )
  }

  if (url.pathname === '/pair') {
    res.writeHead(200, { 'Content-Type': 'application/json', ...cors })
    return res.end(JSON.stringify({ token: 'smoke', device: { id: 'd1', name: 'Pixel' } }))
  }

  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', ...cors })
    res.write(': connected\n\n')
    pushFrame = (frame) => res.write(`id: ${frame.seq}\ndata: ${JSON.stringify(frame)}\n\n`)
    return
  }

  if (url.pathname === '/rpc') {
    const body = await new Promise((done) => {
      let text = ''
      req.on('data', (chunk) => (text += chunk))
      req.on('end', () => done(JSON.parse(text)))
    })
    calls.push(`${body.kind}:${body.channel}`)
    if (REFUSED.has(body.channel)) {
      res.writeHead(403, { 'Content-Type': 'application/json', ...cors })
      return res.end(
        JSON.stringify({
          ok: false,
          error: `${body.channel} is not available remotely`,
          code: 'forbidden'
        })
      )
    }
    const result = reply(body.channel, body.args)
    res.writeHead(200, { 'Content-Type': 'application/json', ...cors })
    return res.end(JSON.stringify({ ok: true, result }))
  }

  res.writeHead(404, cors).end('not found')
})

/**
 * The client's own origin, a second server on a second port.
 *
 * This is the point of the split: in the shipped app the client is served by
 * Capacitor and the gateway lives on the tailnet, so every call it makes is
 * cross-origin. Serving both from one port, as this script used to, meant the
 * browser never ran a CORS check and the run proved less than it looked.
 */
const site = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname
  const rel = path === '/' ? '/index.html' : path
  try {
    const file = await readFile(join(OUT, normalize(rel).replace(/^(\.\.[/\\])+/, '')))
    res.writeHead(200, { 'Content-Type': MIME[extname(rel)] ?? 'application/octet-stream' })
    res.end(file)
  } catch {
    // favicon.ico and nothing else, in practice.
    res.writeHead(404).end('not found')
  }
})

const failures = []
function check(label, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures.push(label)
}

await new Promise((done) => gateway.listen(0, '127.0.0.1', done))
await new Promise((done) => site.listen(0, '127.0.0.1', done))
/** Where the desktop answers. `127.0.0.1` so it is a different origin to the site. */
const base = `http://127.0.0.1:${gateway.address().port}`
/** Where the client is served from: `localhost`, a different origin to `base`. */
const origin = `http://localhost:${site.address().port}`

// `executablePath` because this container's Chromium build may not match the
// one the pinned playwright expects; the env provides exactly one.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
  args: ['--no-sandbox']
})
const page = await browser.newPage({ viewport: { width: 412, height: 915 } })
const pageErrors = []
page.on('pageerror', (err) => pageErrors.push(`${err.message}\n${err.stack ?? ''}`))
if (process.env.SMOKE_VERBOSE) {
  page.on('console', (m) => console.log(`  [page:${m.type()}]`, m.text().slice(0, 300)))
}

try {
  await page.goto(origin, { waitUntil: 'networkidle' })
  await page.waitForSelector('text=Pair with your desktop', { timeout: 20_000 })
  check('the pairing screen renders', true)

  await page.getByPlaceholder('https://desktop.tailnet.ts.net').fill(base)
  await page.getByPlaceholder('Paste or type the code').fill('0'.repeat(32))
  await page.getByRole('button', { name: 'Pair' }).click()

  await page.waitForSelector('text=Hello from the desktop', { timeout: 20_000 })
  check('a conversation loads over /rpc', true)

  const api = await page.evaluate(() =>
    window.api
      ? {
          methods: Object.keys(window.api).length,
          chat: typeof window.api.chatListConversations === 'function',
          platform: window.api.platform
        }
      : null
  )
  // The number only has to be large: it is the real preload's surface, and
  // pinning it exactly would make every new preload method fail this script.
  check(
    'window.api is the real preload surface',
    Boolean(api && api.chat && api.methods > 100),
    api ? `${api.methods} methods, platform ${api.platform}` : 'missing'
  )

  const heard = page.evaluate(
    () =>
      new Promise((done) => {
        const off = window.api.onKanbanChanged((tag) => {
          off()
          done(`heard:${tag}`)
        })
        setTimeout(() => done('timeout'), 8000)
      })
  )
  await page.waitForTimeout(250)
  pushFrame?.({ seq: 1, channel: 'kanban:changed', args: ['hub'] })
  const frame = await heard
  check('an SSE frame reaches a renderer subscription', frame === 'heard:hub', frame)

  check('the theme was read from the desktop', calls.includes('invoke:settings:getAll'))

  // The thread view mounts the renderer's own ChatMessageList. This is the
  // check that says whether finding 1 holds past a list of titles.
  await page.getByText('Hello from the desktop').click()
  await page.waitForSelector('text=What does the gateway do?', { timeout: 20_000 })
  check("the renderer's transcript renders a thread", true)
  check(
    'the thread hydrated over /rpc',
    calls.includes('invoke:chat:getMessages'),
    calls.join(', ')
  )
  await page.screenshot({
    path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/thread.png` : undefined
  })

  // Familiars: the half of the feature the spec says justifies it (D10). A
  // Needs you has to render, and answering it has to reach `squad:act-ask`.
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await page.getByRole('button', { name: 'Familiars' }).click()
  await page.waitForSelector('text=Run the migration?', { timeout: 20_000 })
  check('a Needs you renders on the Familiars tab', true)

  if (SCOPE === 'control') {
    await page.getByRole('button', { name: 'Do it' }).click()
    await page.waitForTimeout(500)
    check(
      'answering a Needs you reaches squad:act-ask',
      calls.includes('invoke:squad:act-ask'),
      calls.filter((c) => c.includes('squad')).join(', ')
    )
  } else {
    // Pairing hands out `read` (D11), so this is the default device: it shows
    // what is waiting and says where to answer it, rather than offering buttons
    // the gateway would refuse one toast at a time.
    const acting = await page.getByRole('button', { name: 'Do it' }).count()
    const told = await page.getByText('paired to read').count()
    check(
      'a read device is told where to answer instead of 403ing',
      acting === 0 && told > 0,
      `${acting} buttons, ${told} notes`
    )
  }
  check(
    'a refused channel degrades instead of breaking the screen',
    calls.includes('invoke:squad:avatar-renders'),
    'squad:avatar-renders answered 403'
  )
  await page.screenshot({
    path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/familiars.png` : undefined
  })

  check('the device scope reached the client', calls.includes('session'), `scope ${SCOPE}`)

  check(
    'every call was cross-origin, so CORS was really exercised',
    new URL(origin).host !== new URL(base).host,
    `${origin} → ${base}`
  )

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join('; '))
} finally {
  await browser.close()
  gateway.close()
  site.close()
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
