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
// The real decision, not a hand-kept copy: a stub that is more permissive than
// the gateway turns a forbidden call into a passing check, which it did twice
// (rounds 24 and 25 — the phone's `role: 'agent'` row, then its compaction
// count). Node strips the types.
import { remoteInvokeAllowed, remoteSendAllowed } from '../src/shared/remote/allowlist.ts'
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
/** Every `claudeStream:start` the client made, so a send can be asserted on. */
const starts = []
/** Every prompt the client handed the agent, history injection included. */
const sent = []
let pushFrame = null
/** Roles a device tried to write that `argGuards` refuses. Must stay empty. */
const forbiddenWrites = []
/** Channels the real allowlist refused. Every one is a call the client should not make. */
const refusedByAllowlist = []

/** The scope the stub pairs at. `SMOKE_SCOPE=read` checks the read-only shell. */
const SCOPE = process.env.SMOKE_SCOPE === 'read' ? 'read' : 'control'

/**
 * `SMOKE_NO_SPACES=1`: the desktop starts on the Hub with nothing open (R1-9).
 * The run then begins at the space screen and the phone wakes the space the
 * rest of it uses — the case a phone hits when the desk was left on the Hub.
 */
const NO_SPACES = process.env.SMOKE_NO_SPACES === '1'

/** The visible space the stub reports, and the one every call must name (§3.8). */
const SPACE = 'space-smoke'
/** The space header on every `/rpc` and `/events` the client made. */
const spacesNamed = new Set()
/** Every `space:open` the client asked for (R1-6). */
const opened = []
/** Flipped at the end of the run: the desktop no longer knows this device. */
let revoked = false
/**
 * The spaces the stub desktop has open, as `/session` reports them. Mutable:
 * `space:open` adds one, which is what makes a phone's switch to a space the
 * desktop did not have open an end-to-end check rather than a mock.
 */
const liveSpaces = NO_SPACES
  ? []
  : [
      { id: 'space-hidden', name: 'Docs', visible: false },
      { id: SPACE, name: 'kleron', visible: true }
    ]

const NOW = Date.now()
const CONVERSATION = { id: 'c1', title: 'Hello from the desktop', updatedAt: NOW }
/** The thread as the desktop's database holds it — appended to on a send. */
const MESSAGES = [
  {
    id: 'm1',
    conversationId: 'c1',
    role: 'user',
    content: 'What does the gateway do?',
    timestamp: new Date(NOW - 60_000).toISOString(),
    sortOrder: 0,
    // `parts` is never null out of the real DB (`toRuntimeMessage` reads
    // `.length` straight off it), so the stub matches that.
    parts: []
  },
  {
    id: 'm2',
    conversationId: 'c1',
    // `ChatMessageRole` is user | agent | system (`src/shared/chat.ts`); an
    // 'assistant' row is not what the real database holds, and the history
    // replay below would skip it.
    role: 'agent',
    content: 'It serves `/rpc` and `/events` to a paired device.',
    timestamp: new Date(NOW - 30_000).toISOString(),
    sortOrder: 1,
    parts: []
  }
]

/** The session this thread left behind at the desk, for the cold-send check. */
const DESK_SESSION = 'sess-desk-1'
/**
 * The agent that session belongs to, which has to be the one the phone's
 * composer defaults to: `resumeSessionFor` resumes a brand's slot only when its
 * `<brand>AgentId` marker matches the agent being started.
 */
const DESK_AGENT = 'claude-sonnet'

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
    // The chat store reloads from the summaries, and reads `.length` off the
    // answer, so a stub that leaves this out logs a failure on every reload.
    case 'chat:listConversationSummaries':
      return [
        {
          ...CONVERSATION,
          pinned: false,
          agentIcon: '',
          createdAt: NOW - 120_000,
          messageCount: MESSAGES.length,
          lastMessagePreview: null,
          titleManuallySet: false
        }
      ]
    case 'chat:listGroups':
      return []
    case 'chat:getConversation':
      // A thread that ran at the desk and has since been evicted from the
      // desktop renderer's memory: it owns a session, and the phone has never
      // seen any of it. This is the case the spec's risk list names (R0-6).
      return {
        ...CONVERSATION,
        cwd: null,
        sessionIds: { claude: DESK_SESSION, claudeAgentId: DESK_AGENT },
        pinned: false,
        agentIcon: ''
      }
    case 'chat:getMessages':
      // The real handler answers a paged request with a page and a bare one
      // with the legacy array (`contract.ts`). Context injection makes the bare
      // call and slices the result, so answering it with a page breaks the
      // replay this check is about.
      return args[1] ? { messages: MESSAGES, hasMore: false } : MESSAGES
    // The send path. These answer the way the real handlers do rather than
    // falling through to `undefined`: a `null` from `chat:addMessage` means
    // "dropped because the project closed" to the chat store, which then marks
    // the thread read-only and the turn never leaves the phone.
    case 'chat:addMessage': {
      // Stored, not just acknowledged: context injection re-reads the thread
      // from the DB, and `historyBeforeCurrentTurn` cuts at the last user row —
      // so a stub that forgets this message replays nothing.
      const row = {
        ...args[0].input,
        conversationId: args[0].conversationId,
        sortOrder: MESSAGES.length,
        parts: args[0].input.parts ?? []
      }
      MESSAGES.push(row)
      return row
    }
    case 'chat:updateConversation':
    case 'chat:setConversationGroup':
      return true
    case 'claudeStream:getAgent':
      return null
    case 'claudeStream:start':
      return 'term-1'
    case 'claudeStream:sendUser':
      sent.push(args[1])
      return true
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
    // Live delegate tasks, read beside `chat:listSubagentRuns` in one `Promise.all`.
    case 'claudeStream:delegateTasks':
      return []
    // 0.30.1 replays a thread through main rather than building it in the client,
    // so a phone whose resume missed gets its history from here. The stub returns
    // what main would: the turns it was asked for, wrapped.
    case 'chat:buildHandoffContext': {
      const turns = MESSAGES.map(
        (m) =>
          `  <${m.role === 'user' ? 'user' : 'assistant'}>${m.content}</${m.role === 'user' ? 'user' : 'assistant'}>`
      ).join('\n')
      return {
        prefix: `<conversation_handoff>\n${turns}\n</conversation_handoff>`,
        mode: 'transcript',
        turnsIncluded: MESSAGES.length,
        estimatedTokens: 100,
        usedCheckpoint: false
      }
    }
    // The capability probe the agent pickers read. A real desktop answers a map;
    // answering `null` crashed every `result()` call in the store.
    case 'capabilities:detect':
      return { 'cli.claude': { available: true, version: '2.0.0' } }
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
    // The space picker (R1-6): the registry, which holds one space the desktop
    // does not have open — the case `space:open` exists for.
    case 'spaces:list':
      return [
        {
          id: SPACE,
          kind: 'project',
          name: 'kleron',
          location: { type: 'local', path: '/code/kleron' },
          pinned: false,
          lastOpened: new Date(NOW).toISOString()
        },
        {
          id: 'space-hidden',
          kind: 'project',
          name: 'Docs',
          location: { type: 'local', path: '/code/docs' },
          pinned: false,
          lastOpened: new Date(NOW).toISOString()
        },
        {
          id: 'space-parked',
          kind: 'project',
          name: 'Parked',
          location: { type: 'local', path: '/code/parked' },
          pinned: false,
          lastOpened: new Date(NOW).toISOString()
        }
      ]
    // The live set, which the space screen refreshes on mount (R1-6): names
    // come from the registry above, so this carries ids and visibility only.
    case 'space:list':
      return liveSpaces.map((space) => ({
        id: space.id,
        kind: 'project',
        pmRoot: `/code/${space.name.toLowerCase()}`,
        visible: space.visible
      }))
    case 'space:open': {
      opened.push(args[0])
      // From here on every recorded call is post-switch: the switch request
      // itself still names the space the client was on when it asked.
      spacesNamed.clear()
      // Whichever registry entry the path belongs to, so a run that starts with
      // nothing open (`SMOKE_NO_SPACES=1`) can wake the space it then uses.
      const entry = reply('spaces:list', []).find((e) => e.location.path === args[0]?.path)
      // Hidden, as `openSpaceInMain` opens it: a phone never moves what the
      // desktop is showing (R1-7).
      liveSpaces.push({ id: entry.id, name: entry.name, visible: false })
      return { ok: true, spaceId: entry.id, unavailable: [] }
    }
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
/**
 * Channels this run checks a refusal of by name. The stub refuses far more than
 * these — it asks the real allowlist (below) — but these are the ones a check
 * asserts something about.
 */
const REFUSED = new Set(['squad:avatar-renders', 'space:get', 'fs:readFile'])

/**
 * Calls the client makes that the allowlist refuses on purpose, because the
 * thing behind them is the desk's: a worktree, the desk's usage history, the
 * desk's notification centre, a model running on the desk's own machine. Each
 * one degrades quietly at its call site, so a refusal costs the phone a diff
 * card, a ping or a generated title, never a toast or a dead thread.
 *
 * `when` is the run that reaches the call, because the two scopes do not reach
 * the same ones: the send path is `control` only, and auto-titling is `read`
 * only (a control run sends, which gives the thread a second user message and
 * `maybeAutoTitle` returns on `userMessages.length !== 1`). Both halves of the
 * check below read it, so a name that stops being called in the run that is
 * supposed to call it fails just as loudly as a new name.
 */
const SWALLOWED_REFUSALS = new Map([
  // `useChatSend.ts` `.catch(() => undefined)`, `useKickoff.ts` `.catch(() => {})`,
  // and `chatPostProcess.ts` `injectDiffCard`, whose body is wrapped in a
  // `try`/`catch` that only warns. Costs the phone the diff card on a reply.
  ['invoke:git:headSha', 'control'],
  ['invoke:git:diffNames', 'control'],
  // `stores/usage.ts` `.catch(...)`, warn only. The ping counts a turn against
  // the desk's own usage window; the phone's turns are the desk's turns, which
  // the desk has already counted.
  ['invoke:usage:activity', 'any'],
  // A send, so fire-and-forget by construction (`permissions.ts`,
  // `wellbeing.ts`). An OS notification belongs to the machine the agent runs
  // on; a phone that is holding the chat open does not need one.
  ['send:notifications:notify', 'any'],
  // `autoTitle.ts` catches it and `reportNoTitleModel` only speaks for an
  // `OllamaCallError` of type `MODEL_NOT_FOUND`; a refusal rejects the invoke
  // instead, so the chat keeps the title the desk gave it. `ollama:listModels`
  // is a read and stays allowed; generating is the desk's own model doing work,
  // which is not a thing a paired phone gets to ask for.
  ['invoke:ollama:generate', 'read'],
  // `install.ts` sends it and reads nothing back. The desk's `diagnostics.jsonl`
  // is what a tester sends in, and a device may not write records into it: the
  // phone's own console keeps them instead. `on-failure`, because the renderer
  // only reports once something has already gone wrong — a clean run never sends
  // one, so this entry is accepted where it appears and never required.
  ['send:diag:report', 'on-failure']
])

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
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Last-Event-ID, X-Kleron-Space',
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
    if (revoked) {
      // What a revoked device, or the desktop's kill switch, answers. The
      // client must clear its token and go back to pairing rather than sit on
      // a failure screen (review round 18).
      res.writeHead(401, { 'Content-Type': 'application/json', ...cors })
      return res.end(JSON.stringify({ error: 'Not paired' }))
    }
    res.writeHead(200, { 'Content-Type': 'application/json', ...cors })
    return res.end(
      JSON.stringify({
        device: { id: 'd1', name: 'Pixel', scope: SCOPE, createdAt: NOW, lastSeenAt: NOW },
        desktopName: 'Kleron',
        appVersion: '0.0.0-smoke',
        projectName: 'kleron',
        windowOpen: true,
        // The client has to pick a space before it can call anything (§3.8).
        // Two, so "the visible one" is a choice rather than the only answer.
        spaces: liveSpaces
      })
    )
  }

  if (url.pathname === '/pair') {
    res.writeHead(200, { 'Content-Type': 'application/json', ...cors })
    return res.end(JSON.stringify({ token: 'smoke', device: { id: 'd1', name: 'Pixel' } }))
  }

  if (url.pathname === '/events') {
    spacesNamed.add(req.headers['x-kleron-space'] ?? null)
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
    spacesNamed.add(req.headers['x-kleron-space'] ?? null)
    if (body.channel === 'claudeStream:start') starts.push(body.args[0] ?? {})
    // `argGuards['chat:addMessage']` allows `role: 'user'` and nothing else from
    // a device, so the stub refuses the rest the way the gateway does. Without
    // this the stub accepted a write the real desktop would 403, and the smoke
    // asserted the forbidden call instead of catching it (review round 24).
    if (body.channel === 'chat:addMessage' && body.args?.[0]?.input?.role !== 'user') {
      forbiddenWrites.push(body.args?.[0]?.input?.role ?? 'unknown')
      res.writeHead(403, { 'Content-Type': 'application/json', ...cors })
      return res.end(
        JSON.stringify({
          ok: false,
          error: 'input.role must be one of: user',
          code: 'forbidden'
        })
      )
    }
    const allowed =
      body.kind === 'send'
        ? remoteSendAllowed(SCOPE, body.channel)
        : remoteInvokeAllowed(SCOPE, body.channel)
    if (REFUSED.has(body.channel) || !allowed) {
      if (!allowed) refusedByAllowlist.push(`${body.kind}:${body.channel}`)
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

  // ── Nothing open at the desk (R1-9) ───────────────────────────────────────
  // Before anything else, because it is what the phone meets first: a desktop
  // sitting on the Hub has no space to address, so the client boots into the
  // space screen and the person wakes one from there.
  if (NO_SPACES) {
    await page.waitForSelector('text=Nothing is open on the desktop', { timeout: 20_000 })
    check('a desktop with nothing open lands on the space screen', true)
    check(
      'the calls it got that far with named no space',
      spacesNamed.size === 1 && spacesNamed.has(null),
      [...spacesNamed].map((space) => space ?? 'none').join(', ')
    )
    check(
      'there is no way back to chats there are none of',
      (await page.getByRole('button', { name: 'Back to chats' }).count()) === 0
    )
    const woken = page.getByRole('button', { name: 'kleron' })
    await woken.waitFor({ timeout: 10_000 })
    check(
      SCOPE === 'control'
        ? 'a control device may wake a space from the phone'
        : 'a read device sees the spaces it may not wake, disabled',
      (await woken.isEnabled()) === (SCOPE === 'control')
    )
    if (SCOPE === 'control') {
      await woken.click()
    } else {
      // Someone sits down at the desk and opens it: a read device cannot, and
      // the rest of the run needs a space to address.
      liveSpaces.push({ id: SPACE, name: 'kleron', visible: true })
      await page.reload()
    }
    // What the picker section at the end switches to, which the desktop had
    // open from the start in an ordinary run.
    liveSpaces.push({ id: 'space-hidden', name: 'Docs', visible: false })
    await page.waitForSelector('text=Hello from the desktop', { timeout: 20_000 })
    check('the phone picks up the space it just woke', true)
    spacesNamed.clear()
  }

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
  // 0.30.0's polish layers animate a thread in, so a screenshot taken the
  // instant the text appears catches it mid-fade and reads as a contrast bug.
  await page.waitForTimeout(500)
  check(
    'the thread hydrated over /rpc',
    calls.includes('invoke:chat:getMessages'),
    calls.join(', ')
  )
  await page.screenshot({
    path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/thread.png` : undefined
  })

  // A cold-thread send: the case the spec's risk list names (R0-6). The phone
  // has never held this conversation, so everything the send decides — whether
  // to resume, and whether to replay the history — it decides from rows it just
  // read over `/rpc`.
  if (SCOPE === 'control') {
    await page.getByPlaceholder('Message').fill('Carry on from the phone')
    await page.getByRole('button', { name: 'Send' }).click()
    await page.waitForFunction(
      () => document.body.innerText.includes('Carry on from the phone'),
      undefined,
      { timeout: 20_000 }
    )
    // The turn is handed over after the start (and, when a resume misses, after
    // a second start), so wait for the prompt rather than the bubble.
    for (let waited = 0; sent.length === 0 && waited < 20_000; waited += 100) {
      await page.waitForTimeout(100)
    }
    check(
      'a cold thread resumes the session the desktop kept',
      starts[0]?.resumeSessionId === DESK_SESSION,
      starts[0] ? JSON.stringify(starts[0]) : 'no start'
    )
    // The stub answers `isAlive` false after the start, which is a resume that
    // did not land. The phone must then replay the thread it only just read
    // over `/rpc` rather than send a bare prompt — the case the spec's risk
    // list calls out, and the reason the transcript has to hydrate first.
    check(
      'a resume that did not land replays the hydrated history',
      starts.length === 2 &&
        starts[1]?.resumeSessionId === undefined &&
        sent.at(-1)?.includes('What does the gateway do?') &&
        sent.at(-1)?.includes('It serves `/rpc` and `/events` to a paired device.'),
      `${starts.length} start(s), prompt ${JSON.stringify(sent.at(-1)?.slice(0, 80) ?? null)}`
    )
  }

  // R1-10: main writes a streamed turn's reply row, and the phone is not
  // allowed to — `argGuards['chat:addMessage']` takes `role: 'user'` and
  // nothing else from a device. So what the phone must do with a turn is
  // *render* it, live, and send no row for it. This is also the check that
  // says `initStdoutParser` is running at all: without it nothing below
  // appears, because no `parser:event` reaches the store.
  {
    const before = MESSAGES.length
    const turn = (type, extra = {}) => ({
      type,
      agentId: 'stream:c1',
      timestamp: 4242,
      message: '',
      ...extra
    })
    pushFrame?.({
      seq: 2,
      channel: 'parser:event',
      args: [
        [
          turn('turn:start', { agentLabel: 'Sonnet 4.6', model: 'claude-sonnet-4-6' }),
          turn('agent:reasoning', { content: 'A reply streamed from the desk.' }),
          turn('turn:end')
        ]
      ]
    })
    await page.waitForSelector('text=A reply streamed from the desk.', { timeout: 20_000 })
    check('a streamed turn renders live on the phone', true)
    // Long enough for the whole completion chain to have run and failed, had it
    // gone to the wire: the toast is what the person would have seen per reply.
    await page.waitForTimeout(1000)
    check(
      'the phone sent no transcript row the desktop would refuse',
      forbiddenWrites.length === 0 && MESSAGES.length === before,
      `refused ${JSON.stringify(forbiddenWrites)}, ${MESSAGES.length - before} row(s) stored`
    )
    check(
      'no "Failed to save chat" toast for a reply the desktop persisted',
      (await page.getByText('Failed to save chat').count()) === 0
    )
  }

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
    "every call named the desktop's visible space",
    spacesNamed.size === 1 && spacesNamed.has(SPACE),
    [...spacesNamed].map((space) => space ?? 'none').join(', ')
  )

  // ── The space picker (R1-6) ────────────────────────────────────────────────
  // Last, because switching space reloads the client: everything above runs
  // against the space the desktop was showing, and this proves the switch.
  await page.getByRole('button', { name: 'Switch space' }).click()
  await page.waitForSelector('text=Open on the desktop', { timeout: 10_000 })
  const parked = page.getByRole('button', { name: 'Parked' })
  await parked.waitFor({ timeout: 10_000 })
  check(
    'the space screen lists one the desktop does not have open',
    true,
    'Parked, from spaces:list'
  )

  // A read device may look at any space that is open, but `space:open` is a
  // control channel — so for it the closed one is listed and disabled, and the
  // switch goes to a space the desktop already has (R1-6, R1-7).
  const control = SCOPE === 'control'
  check(
    control
      ? 'a control device may open a closed space'
      : 'a read device sees the closed space, disabled',
    (await parked.isEnabled()) === control
  )

  if (control) {
    await parked.click()
  } else {
    spacesNamed.clear()
    await page.getByRole('button', { name: 'Docs' }).click()
  }
  // The reload rebuilds the bridge against the new space, so the chat list
  // coming back is the proof it booted — and `spacesNamed` says against what.
  await page.waitForSelector('text=Hello from the desktop', { timeout: 20_000 })
  const target = control ? 'space-parked' : 'space-hidden'
  if (control) {
    check(
      'picking a closed space opens it on the desktop',
      opened.filter((o) => o?.path === '/code/parked').length === 1,
      JSON.stringify(opened.at(-1) ?? null)
    )
  }
  check(
    'after the switch every call names the new space',
    spacesNamed.size === 1 && spacesNamed.has(target),
    [...spacesNamed].map((space) => space ?? 'none').join(', ')
  )
  const header = await page.getByRole('button', { name: 'Switch space' }).textContent()
  check(
    'the header names the space it is showing',
    header?.trim() === (control ? 'Parked' : 'Docs'),
    header ?? 'none'
  )

  check(
    'every call was cross-origin, so CORS was really exercised',
    new URL(origin).host !== new URL(base).host,
    `${origin} → ${base}`
  )

  // ── The desk goes back to the Hub (review round 21) ───────────────────────
  // Only in the no-spaces run, which is the one that has a remembered space to
  // lose: the phone must keep it, and must be able to ask again, because
  // nothing can tell it — the stream needs a space to exist at all.
  if (NO_SPACES) {
    const saved = () =>
      page.evaluate(
        () => JSON.parse(globalThis.localStorage.getItem('kleron.remote.credentials')).space
      )
    const before = await saved()
    liveSpaces.length = 0
    await page.reload()
    await page.waitForSelector('text=Nothing is open on the desktop', { timeout: 20_000 })
    check(
      'a desk back on the Hub does not wipe the remembered space',
      Boolean(before) && (await saved()) === before,
      `${before || 'none'} → ${(await saved()) || 'none'}`
    )
    check(
      'the screen that stands in for the shell can still sign out',
      (await page.getByRole('button', { name: 'Sign out' }).count()) === 1
    )
    liveSpaces.push({
      id: before,
      name: before === 'space-parked' ? 'Parked' : 'Docs',
      visible: true
    })
    await page.getByRole('button', { name: 'Check again' }).click()
    await page.waitForSelector('text=Open on the desktop', { timeout: 10_000 })
    check('Check again finds a space opened at the desk', true)
  }

  // ── A revoked device (review round 18) ────────────────────────────────────
  // Last of all, because it clears the saved token: a 401 from `/session` is
  // the one failure retrying cannot fix, so the client pairs again instead of
  // landing on the failure screen.
  revoked = true
  await page.reload()
  await page.waitForSelector('text=Pair with your desktop', { timeout: 20_000 })
  const token = await page.evaluate(() =>
    globalThis.localStorage.getItem('kleron.remote.credentials')
  )
  check('a revoked device clears its token and asks to pair again', token === null, token ?? 'none')

  // Every call the real allowlist refused, minus the ones a check above is
  // deliberately about. A new name here is a call the client should not be
  // making — the shape of both the round-24 and round-25 findings.
  // Which run must make the call. `on-failure` never must: the renderer sends it
  // only once something else has gone wrong, so requiring it would mean asking a
  // clean run to break first.
  const reaches = (when) => when === 'any' || when === SCOPE
  const required = (when) => when !== 'on-failure' && reaches(when)
  // `reaches(undefined)` is false, so this catches both a name that is not
  // listed at all and one listed for the other run.
  const unexpected = refusedByAllowlist.filter(
    (c) => !reaches(SWALLOWED_REFUSALS.get(c)) && !REFUSED.has(c.split(':').slice(1).join(':'))
  )
  check(
    'the client made no call the gateway would refuse',
    unexpected.length === 0,
    [...new Set(unexpected)].join(', ') || 'none'
  )
  // The other half of the same guard: a name that stops being called in the run
  // that is supposed to call it is a line of justification above that no longer
  // earns its place.
  const unused = [...SWALLOWED_REFUSALS]
    .filter(([c, when]) => required(when) && !refusedByAllowlist.includes(c))
    .map(([c]) => c)
  check(
    `every refusal a ${SCOPE} run swallows is still one it makes`,
    unused.length === 0,
    unused.join(', ') || 'none'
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
