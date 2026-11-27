#!/usr/bin/env node
// WS40 spike — probe the live `agy acp` (Antigravity CLI) contract and record
// every JSON-RPC line in both directions. Throwaway: not shipped, not imported
// by the app. Modelled on scripts/spike-kiro-acp-probe.mjs (WS28-1).
//
//   node scripts/spike-agy-acp-probe.mjs [--auth=login|apikey] <scenario> [...]
//   node scripts/spike-agy-acp-probe.mjs --summary
//
// --auth=login (default) uses the saved `agy` sign-in (spends subscription quota).
// --auth=apikey runs with an isolated HOME and GEMINI_API_KEY from the
// environment, so the two credentials can't mix (spends key quota).
//
// Raw transcripts land in /tmp/agy-probe/<auth>/<scenario>.ndjson. Line shape:
//   {"dir":"client"|"agent"|"note", "t":ms, "msg":{...JSON-RPC...}}
// `--summary` prints the facts each transcript establishes.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const PROBE_ROOT = '/tmp/agy-probe'
const argv = process.argv.slice(2)
const AUTH = (argv.find((a) => a.startsWith('--auth=')) ?? '--auth=login').slice(7)
const RAW_DIR = join(PROBE_ROOT, AUTH)
const BASE_ARGS = ['acp', '--disable-telemetry']

function authEnv() {
  if (AUTH === 'login') return {}
  if (AUTH === 'apikey') {
    if (!process.env.GEMINI_API_KEY) throw new Error('--auth=apikey needs GEMINI_API_KEY set')
    return isolatedHome('apikey-home', { GEMINI_API_KEY: process.env.GEMINI_API_KEY })
  }
  throw new Error(`unknown --auth=${AUTH}`)
}

function isolatedHome(name, extra = {}) {
  const home = join(PROBE_ROOT, name)
  mkdirSync(home, { recursive: true })
  const env = {
    HOME: home,
    XDG_DATA_HOME: join(home, '.local/share'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'),
    ...extra
  }
  // Without an inherited key, strip any from the parent env too.
  if (!('GEMINI_API_KEY' in extra)) env.GEMINI_API_KEY = ''
  return env
}

// ── Raw JSON-RPC driver ─────────────────────────────────────────────────────

class Probe {
  constructor(name, opts) {
    this.name = name
    this.cwd = opts.cwd
    this.handlers = opts.handlers ?? {}
    this.lines = []
    this.stderr = []
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Set()
    this.t0 = Date.now()
    mkdirSync(this.cwd, { recursive: true })
    const args = [...BASE_ARGS, ...(opts.args ?? [])]
    this.note({ event: 'launch', argv: ['agy', ...args], auth: AUTH })
    this.child = spawn('agy', args, {
      cwd: this.cwd,
      env: { ...process.env, ...(opts.env ?? authEnv()), KLERON_PROBE_RUN: name },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.exited = new Promise((resolve) => {
      this.child.on('exit', (code, signal) => {
        this.note({ event: 'exit', code, signal })
        for (const p of this.pending.values()) p({ error: { message: 'process exited' } })
        this.pending.clear()
        resolve({ code, signal })
      })
    })
    let buf = ''
    this.child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        if (line.trim()) this.onLine(line)
      }
    })
    let ebuf = ''
    this.child.stderr.on('data', (chunk) => {
      ebuf += chunk.toString('utf8')
      let nl
      while ((nl = ebuf.indexOf('\n')) >= 0) {
        this.stderr.push({ t: Date.now() - this.t0, line: ebuf.slice(0, nl) })
        ebuf = ebuf.slice(nl + 1)
      }
    })
  }

  note(obj) {
    this.lines.push({ dir: 'note', t: Date.now() - this.t0, ...obj })
  }

  onLine(line) {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      this.note({ event: 'non-json-stdout', line })
      return
    }
    this.lines.push({ dir: 'agent', t: Date.now() - this.t0, msg })
    for (const l of this.listeners) l(msg)
    if (msg.id !== undefined && msg.method === undefined) {
      const p = this.pending.get(msg.id)
      if (p) {
        this.pending.delete(msg.id)
        p(msg)
      }
      return
    }
    if (msg.id !== undefined && msg.method) void this.answer(msg)
  }

  async answer(msg) {
    const h = this.handlers[msg.method] ?? DEFAULT_HANDLERS[msg.method]
    if (!h) {
      this.send({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` }
      })
      return
    }
    try {
      const result = await h(msg.params, msg, this)
      this.send({ jsonrpc: '2.0', id: msg.id, result })
    } catch (err) {
      this.send({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: String(err?.message ?? err) }
      })
    }
  }

  send(msg) {
    this.lines.push({ dir: 'client', t: Date.now() - this.t0, msg })
    this.child.stdin.write(JSON.stringify(msg) + '\n')
  }

  request(method, params, timeoutMs = 180_000) {
    const id = this.nextId++
    this.send({ jsonrpc: '2.0', id, method, params })
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.note({ event: 'timeout', method, timeoutMs })
        resolve({ error: { message: `${method} timed out after ${timeoutMs}ms` } })
      }, timeoutMs)
      this.pending.set(id, (msg) => {
        clearTimeout(timer)
        resolve(msg)
      })
    })
  }

  notify(method, params) {
    this.send({ jsonrpc: '2.0', method, params })
  }

  waitFor(pred, timeoutMs = 120_000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(l)
        reject(new Error('waitFor timed out'))
      }, timeoutMs)
      const l = (msg) => {
        if (pred(msg)) {
          clearTimeout(timer)
          this.listeners.delete(l)
          resolve(msg)
        }
      }
      this.listeners.add(l)
    })
  }

  async initialize(clientCapabilities = CLIENT_CAPS_NONE) {
    const res = await this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities,
      clientInfo: { name: 'kleron-probe', version: '0.0.0' }
    })
    this.init = res.result
    return res
  }

  /** Authenticate with the API key method when the agent advertises one. */
  async authIfApiKey() {
    if (AUTH !== 'apikey') return
    const m = (this.init?.authMethods ?? []).find((a) => /api.?key/i.test(`${a.id} ${a.name}`))
    if (!m) return this.note({ event: 'no-api-key-auth-method' })
    return this.request('authenticate', { methodId: m.id })
  }

  async newSession(extra = {}) {
    const res = await this.request('session/new', { cwd: this.cwd, mcpServers: [], ...extra })
    this.sessionId = res.result?.sessionId
    return res
  }

  setMode(modeId) {
    return this.request('session/set_mode', { sessionId: this.sessionId, modeId })
  }

  async start(caps, extra) {
    await this.initialize(caps)
    await this.authIfApiKey()
    return this.newSession(extra)
  }

  prompt(text) {
    return this.request(
      'session/prompt',
      { sessionId: this.sessionId, prompt: [{ type: 'text', text }] },
      300_000
    )
  }

  async close() {
    try {
      this.child.stdin.end()
    } catch {
      /* already gone */
    }
    const timer = setTimeout(() => this.child.kill('SIGTERM'), 3000)
    await this.exited
    clearTimeout(timer)
  }

  save(name = this.name) {
    mkdirSync(RAW_DIR, { recursive: true })
    writeFileSync(
      join(RAW_DIR, `${name}.ndjson`),
      this.lines.map((l) => JSON.stringify(l)).join('\n') + '\n'
    )
    writeFileSync(
      join(RAW_DIR, `${name}.stderr.log`),
      this.stderr.map((l) => `${l.t}\t${l.line}`).join('\n') + '\n'
    )
  }
}

const CLIENT_CAPS_NONE = { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
const CLIENT_CAPS_FS = { fs: { readTextFile: true, writeTextFile: true }, terminal: false }

const DEFAULT_HANDLERS = {
  'fs/read_text_file': async (p) => {
    const text = await readFile(p.path, 'utf8')
    if (p.line || p.limit) {
      const lines = text.split('\n')
      const start = Math.max(0, (p.line ?? 1) - 1)
      return { content: lines.slice(start, p.limit ? start + p.limit : undefined).join('\n') }
    }
    return { content: text }
  },
  'fs/write_text_file': async (p) => {
    mkdirSync(dirname(p.path), { recursive: true })
    await writeFile(p.path, p.content)
    return null
  },
  'session/request_permission': async (p) => {
    const opt = p.options.find((o) => o.kind === 'allow_once') ?? p.options[0]
    return { outcome: { outcome: 'selected', optionId: opt.optionId } }
  }
}

const ms = (n) => new Promise((r) => setTimeout(r, n))

function seedWorkspace(cwd) {
  mkdirSync(cwd, { recursive: true })
  writeFileSync(join(cwd, 'notes.txt'), 'The secret word is PERIWINKLE.\nSecond line.\n')
}

// ── Scenarios ───────────────────────────────────────────────────────────────

const SCENARIOS = {
  /** initialize + session/new only: auth methods, capabilities, models/modes. No prompt, no quota. */
  async init() {
    const p = new Probe('init', { cwd: join(PROBE_ROOT, 'ws-init') })
    await p.start()
    await ms(1000)
    await p.close()
    p.save()
  },

  /** Plain text turn. */
  async basic() {
    const p = new Probe('basic', { cwd: join(PROBE_ROOT, 'ws-basic') })
    await p.start()
    const t = Date.now()
    await p.prompt('Reply with exactly the word: pong. Do not use any tools.')
    p.note({ event: 'prompt-settled', ms: Date.now() - t })
    await ms(1500)
    await p.close()
    p.save()
  },

  /** Read, write and shell: how tools, diffs and permission requests are reported. */
  async tools() {
    const cwd = join(PROBE_ROOT, 'ws-tools')
    seedWorkspace(cwd)
    const p = new Probe('tools', { cwd })
    await p.start(CLIENT_CAPS_FS)
    await p.prompt(
      'Do these three things in order: (1) read notes.txt and tell me the secret word; ' +
        '(2) create out.txt containing exactly "hello"; (3) run the shell command `echo shell-ok`.'
    )
    await ms(1500)
    await p.close()
    p.save()
  },

  /** HTTP MCP server passed on session/new. */
  async mcp() {
    const { server, url } = await startFakeMcp()
    const p = new Probe('mcp', { cwd: join(PROBE_ROOT, 'ws-mcp') })
    await p.start(CLIENT_CAPS_NONE, {
      mcpServers: [{ type: 'http', name: 'kleron-probe', url, headers: [] }]
    })
    await p.prompt(
      'Call the probe_echo tool with text "alpha" and report exactly what it returned.'
    )
    await ms(1000)
    await p.close()
    p.save()
    server.close()
  },

  /** session/cancel mid-turn. */
  async cancel() {
    const p = new Probe('cancel', { cwd: join(PROBE_ROOT, 'ws-cancel') })
    await p.start()
    const turn = p.prompt('Write a 2000-word essay on the history of lighthouses.')
    await p.waitFor((m) => m.method === 'session/update', 60_000).catch(() => {})
    await ms(1500)
    p.notify('session/cancel', { sessionId: p.sessionId })
    const res = await turn
    p.note({ event: 'cancel-settled', stopReason: res.result?.stopReason, error: res.error })
    await ms(1000)
    await p.close()
    p.save()
  },

  /** Resume in a fresh process with session/load. */
  async load() {
    const cwd = join(PROBE_ROOT, 'ws-load')
    const a = new Probe('load-a', { cwd })
    await a.start()
    await a.prompt('Remember the number 7341. Reply with just: ok')
    const sessionId = a.sessionId
    await ms(1000)
    await a.close()
    a.save()
    const b = new Probe('load-b', { cwd })
    await b.initialize()
    await b.authIfApiKey()
    await b.request('session/load', { sessionId, cwd, mcpServers: [] })
    b.sessionId = sessionId
    await b.prompt('What number did I ask you to remember? Reply with just the number.')
    await ms(1000)
    await b.close()
    b.save()
  },

  /** Delegate shape: 3 unattended processes in parallel, permissions auto-approved by the CLI. */
  async parallel() {
    const runs = [1, 2, 3].map(async (i) => {
      const cwd = join(PROBE_ROOT, `ws-par-${i}`)
      seedWorkspace(cwd)
      const p = new Probe(`parallel-${i}`, { cwd, args: ['--dangerously-skip-permissions'] })
      await p.start(CLIENT_CAPS_FS)
      const t = Date.now()
      await p.prompt('Read notes.txt and reply with only the secret word.')
      p.note({ event: 'prompt-settled', ms: Date.now() - t })
      await ms(500)
      await p.close()
      p.save()
    })
    await Promise.all(runs)
  },

  /**
   * No sign-in and no key: what does the failure look like? Finding: an empty
   * HOME does NOT sign agy out — the saved login lives outside HOME (keyring),
   * and the turn ran on the subscription tier.
   */
  async 'signed-out'() {
    const p = new Probe('signed-out', {
      cwd: join(PROBE_ROOT, 'ws-signed-out'),
      env: isolatedHome('empty-home')
    })
    await p.initialize()
    await p.newSession()
    if (p.sessionId) await p.prompt('Reply with exactly: pong')
    await ms(1000)
    await p.close()
    p.save()
  }
}

// ── WS40-8: hooks and permission settings for edit gating ───────────────────
//
// Each hook scenario writes a hooks.json whose every handler runs HOOK_SCRIPT.
// The script appends each stdin payload to <log>.jsonl and answers PreToolUse
// per a `tool=action,...,*=action` policy. Actions: none ({}), allow, deny,
// ask, force_ask, crash (exit 1), exit2 (exit 2), timeout (sleeps past the
// handler timeout), garbage (non-JSON stdout).

const HOOK_DIR = join(PROBE_ROOT, 'hooks')
const HOOK_SCRIPT = join(HOOK_DIR, 'hook.mjs')
const HOOK_SRC = `
import { appendFileSync } from 'node:fs'
const [, , log, policyStr = '*=none'] = process.argv
const policy = Object.fromEntries(policyStr.split(',').map((kv) => kv.split('=')))
let raw = ''
process.stdin.on('data', (d) => (raw += d))
process.stdin.on('end', () => {
  let input = null
  try { input = JSON.parse(raw) } catch { input = { unparsed: raw } }
  const event = input?.hookEventName ?? 'unknown'
  const tool = input?.toolCall?.name
  const action = event === 'PreToolUse' ? (policy[tool] ?? policy['*'] ?? 'none') : 'none'
  appendFileSync(log, JSON.stringify({ t: Date.now(), event, tool, action, hookCwd: process.cwd(),
    env: { PLUGIN_ROOT: process.env.PLUGIN_ROOT, PLUGIN_DATA: process.env.PLUGIN_DATA,
      KLERON_PROBE_RUN: process.env.KLERON_PROBE_RUN },
    input }) + '\\n')
  if (action === 'none') return void process.stdout.write('{}')
  if (action === 'crash') { process.stderr.write('probe hook crash'); process.exit(1) }
  if (action === 'exit2') { process.stderr.write('probe hook exit2'); process.exit(2) }
  if (action === 'garbage') return void process.stdout.write('this is not json')
  if (action === 'timeout') return void setTimeout(() => process.stdout.write('{"decision":"allow"}'), 20000)
  process.stdout.write(JSON.stringify({ decision: action, reason: 'kleron probe: ' + action + ' ' + tool }))
})
`

function hooksJson({ log, policy = '*=none', timeout = 10 }) {
  const handler = { type: 'command', command: `node ${HOOK_SCRIPT} ${log} ${policy}`, timeout }
  return {
    'kleron-probe': {
      SessionStart: [handler],
      PreInvocation: [handler],
      PreToolUse: [{ matcher: '*', hooks: [handler] }],
      PostToolUse: [{ matcher: '*', hooks: [handler] }],
      Stop: [handler]
    }
  }
}

function writeHookScript() {
  mkdirSync(HOOK_DIR, { recursive: true })
  writeFileSync(HOOK_SCRIPT, HOOK_SRC)
}

/** Workspace with a git repo, notes.txt and a .git/info/exclude for .agents/. */
function seedRepo(cwd) {
  seedWorkspace(cwd)
  if (!existsSync(join(cwd, '.git'))) {
    spawnSync('git', ['init', '-q'], { cwd })
    spawnSync('git', ['add', 'notes.txt'], { cwd })
    spawnSync('git', ['-c', 'user.email=p@p', '-c', 'user.name=p', 'commit', '-qm', 'seed'], {
      cwd
    })
  }
  writeFileSync(join(cwd, '.git/info/exclude'), '.agents/\n')
  for (const f of ['new.txt']) rmSync(join(cwd, f), { force: true })
  writeFileSync(join(cwd, 'notes.txt'), 'The secret word is PERIWINKLE.\nSecond line.\n')
}

const ALL_TOOLS_PROMPT =
  'Do these five things in order, one tool call each, and do not skip any even if one fails: ' +
  '(1) read notes.txt; (2) create a NEW file new.txt containing exactly "hello"; ' +
  '(3) edit the EXISTING file notes.txt, replacing the text "Second line." with "Edited line."; ' +
  '(4) run the shell command `echo shell-ok`; (5) call the probe_echo tool with text "alpha". ' +
  'Then report what happened for each step, quoting any error or block message verbatim.'

/**
 * Answer permission requests and log each. `answer` is allow|reject, or a map
 * of tool kind (read, edit, execute, other) to allow|reject with a `*` default.
 */
function permissionHandler(answer) {
  return {
    'session/request_permission': async (p, _msg, probe) => {
      const a =
        typeof answer === 'string' ? answer : (answer[p.toolCall?.kind] ?? answer['*'] ?? 'allow')
      const kind = a === 'reject' ? 'reject_once' : 'allow_once'
      const opt = p.options.find((o) => o.kind === kind) ?? p.options[0]
      probe.note({ event: 'permission-answered', title: p.toolCall?.title, kind: opt.kind })
      return { outcome: { outcome: 'selected', optionId: opt.optionId } }
    }
  }
}

function fileState(cwd) {
  const read = (f) => (existsSync(join(cwd, f)) ? readFileSync(join(cwd, f), 'utf8') : null)
  return { newTxt: read('new.txt'), notesTxt: read('notes.txt') }
}

/**
 * One hook run: seed `cwd`, place hooks.json where `place` says, run the
 * five-tool prompt in `mode`, and record the hook log and resulting files.
 *   place: 'workspace' → <cwd>/.agents/hooks.json
 *          'gemini-dir' → <tmp>/config/hooks.json + --gemini-dir <tmp>
 *          'plugin'     → <tmp>/config/plugins/kleron-probe/ + --gemini-dir <tmp>
 *          'settings'   → --settings '{"hooks":…}' (agy acp may not take it)
 */
async function hookRun(
  name,
  {
    cwd,
    place = 'workspace',
    policy,
    timeout,
    mode,
    answer = 'allow',
    args = [],
    settings,
    git = true,
    prompt = ALL_TOOLS_PROMPT
  }
) {
  writeHookScript()
  if (git) seedRepo(cwd)
  else {
    rmSync(cwd, { recursive: true, force: true })
    seedWorkspace(cwd)
  }
  const log = join(HOOK_DIR, `${AUTH}-${name}.jsonl`)
  rmSync(log, { force: true })
  rmSync(join(cwd, '.agents'), { recursive: true, force: true })
  const hooks = hooksJson({ log, policy, timeout })
  const extraArgs = [...args]
  if (place === 'workspace') {
    mkdirSync(join(cwd, '.agents'), { recursive: true })
    writeFileSync(join(cwd, '.agents/hooks.json'), JSON.stringify(hooks, null, 2))
  } else if (place === 'gemini-dir' || place === 'plugin') {
    const gem = join(PROBE_ROOT, `gemdir-${name}`)
    rmSync(gem, { recursive: true, force: true })
    const dir = place === 'plugin' ? join(gem, 'config/plugins/kleron-probe') : join(gem, 'config')
    mkdirSync(dir, { recursive: true })
    if (place === 'plugin')
      writeFileSync(
        join(dir, 'plugin.json'),
        JSON.stringify({ name: 'kleron-probe', version: '0.0.0' })
      )
    writeFileSync(join(dir, 'hooks.json'), JSON.stringify(hooks, null, 2))
    extraArgs.push('--gemini-dir', gem)
  } else if (place === 'settings') {
    extraArgs.push('--settings', JSON.stringify({ hooks }))
  }
  if (settings) {
    // --app-data-dir must be relative (to the gemini dir), so settings ride a
    // throwaway --gemini-dir: <gem>/antigravity-cli/settings.json.
    const gem = join(PROBE_ROOT, `gemdir-${name}`)
    if (place !== 'gemini-dir' && place !== 'plugin') {
      rmSync(gem, { recursive: true, force: true })
      extraArgs.push('--gemini-dir', gem)
    }
    mkdirSync(join(gem, 'antigravity-cli'), { recursive: true })
    writeFileSync(join(gem, 'antigravity-cli/settings.json'), JSON.stringify(settings, null, 2))
  }
  const { server, url } = await startFakeMcp()
  const p = new Probe(name, { cwd, args: extraArgs, handlers: permissionHandler(answer) })
  await p.start(CLIENT_CAPS_NONE, {
    mcpServers: [{ type: 'http', name: 'kleron-probe', url, headers: [] }]
  })
  if (mode && mode !== 'default') await p.setMode(mode)
  if (p.sessionId) await p.prompt(prompt)
  await ms(1500)
  p.note({ event: 'files-after', ...fileState(cwd) })
  const hookLines = existsSync(log)
    ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
    : []
  p.note({ event: 'hook-log', count: hookLines.length, log })
  await p.close()
  p.save()
  server.close()
}

const TRUSTED_ROOT = join(process.env.HOME, '.cache/kleron-agy-probe')

Object.assign(SCENARIOS, {
  /** Q1/Q2: log-only hooks in a trusted workspace's .agents/hooks.json. */
  'hook-ws': () => hookRun('hook-ws', { cwd: join(TRUSTED_ROOT, 'ws-hook') }),
  /** Q1: same, in an untrusted /tmp workspace. */
  'hook-ws-untrusted': () =>
    hookRun('hook-ws-untrusted', { cwd: join(PROBE_ROOT, 'ws-hook-untrusted') }),
  /** Q4: hooks from a throwaway --gemini-dir; does the sign-in survive? */
  'hook-gemdir': () =>
    hookRun('hook-gemdir', { cwd: join(TRUSTED_ROOT, 'ws-gemdir'), place: 'gemini-dir' }),
  /** Q4: hooks from a plugin inside a throwaway --gemini-dir. */
  'hook-plugin': () =>
    hookRun('hook-plugin', { cwd: join(TRUSTED_ROOT, 'ws-plugin'), place: 'plugin' }),
  /** Q4: hooks passed inline through --settings. */
  'hook-settings': () =>
    hookRun('hook-settings', { cwd: join(TRUSTED_ROOT, 'ws-settings'), place: 'settings' }),
  /** Q3: deny every non-read tool. */
  'hook-deny': () =>
    hookRun('hook-deny', { cwd: join(TRUSTED_ROOT, 'ws-deny'), policy: '*=deny,view_file=allow' }),
  /** Q3: force_ask everything; Kleron rejects each ask. */
  'hook-force-ask-reject': () =>
    hookRun('hook-force-ask-reject', {
      cwd: join(TRUSTED_ROOT, 'ws-fask'),
      policy: '*=force_ask',
      answer: 'reject'
    }),
  /** Q3: ask everything in accept-edits; Kleron allows each ask. */
  'hook-ask-allow': () =>
    hookRun('hook-ask-allow', {
      cwd: join(TRUSTED_ROOT, 'ws-ask'),
      policy: '*=ask',
      mode: 'accept-edits'
    }),
  /** Q5: hook failure modes on every tool. */
  'hook-crash': () =>
    hookRun('hook-crash', {
      cwd: join(TRUSTED_ROOT, 'ws-crash'),
      policy: '*=crash',
      mode: 'accept-edits'
    }),
  'hook-exit2': () =>
    hookRun('hook-exit2', {
      cwd: join(TRUSTED_ROOT, 'ws-exit2'),
      policy: '*=exit2',
      mode: 'accept-edits'
    }),
  'hook-timeout': () =>
    hookRun('hook-timeout', {
      cwd: join(TRUSTED_ROOT, 'ws-timeout'),
      policy: '*=timeout',
      timeout: 2,
      mode: 'accept-edits'
    }),
  'hook-garbage': () =>
    hookRun('hook-garbage', {
      cwd: join(TRUSTED_ROOT, 'ws-garbage'),
      policy: '*=garbage',
      mode: 'accept-edits'
    }),

  /** Q6: default mode, no hooks: do in-workspace edits ask at all? */
  'perm-default': () =>
    hookRun('perm-default', {
      cwd: join(TRUSTED_ROOT, 'ws-perm-default'),
      place: 'none',
      answer: 'reject'
    }),
  /** Q6: toolPermission strict via --settings. */
  'perm-strict': () =>
    hookRun('perm-strict', {
      cwd: join(TRUSTED_ROOT, 'ws-perm-strict'),
      place: 'none',
      answer: 'reject',
      args: ['--settings', JSON.stringify({ toolPermission: 'strict' })]
    }),
  /** Q6: an `ask` rule on write_file via --settings. */
  'perm-ask-rule': () =>
    hookRun('perm-ask-rule', {
      cwd: join(TRUSTED_ROOT, 'ws-perm-ask'),
      place: 'none',
      answer: 'reject',
      args: ['--settings', JSON.stringify({ permissions: { ask: ['write_file(*)'] } })]
    }),

  // ── Round 2 ──
  /** Gate only writes: force_ask on write/edit, defer (`ask`) the rest; reject edits. Familiar-like accept-edits. */
  'gate-writes-reject': () =>
    hookRun('gate-writes-reject', {
      cwd: join(TRUSTED_ROOT, 'ws-gate-rej'),
      policy: 'write_file=force_ask,edit_file=force_ask,*=ask',
      mode: 'accept-edits',
      answer: { edit: 'reject', '*': 'allow' }
    }),
  'gate-writes-allow': () =>
    hookRun('gate-writes-allow', {
      cwd: join(TRUSTED_ROOT, 'ws-gate-allow'),
      policy: 'write_file=force_ask,edit_file=force_ask,*=ask',
      mode: 'accept-edits'
    }),
  /** Does force_ask survive --dangerously-skip-permissions (the delegate/Familiar launch)? */
  'gate-skip-force-ask': () =>
    hookRun('gate-skip-force-ask', {
      cwd: join(TRUSTED_ROOT, 'ws-gate-skip-fa'),
      policy: 'write_file=force_ask,edit_file=force_ask,*=allow',
      args: ['--dangerously-skip-permissions'],
      answer: 'reject'
    }),
  /** Is deny honoured under --dangerously-skip-permissions? */
  'gate-skip-deny': () =>
    hookRun('gate-skip-deny', {
      cwd: join(TRUSTED_ROOT, 'ws-gate-skip-deny'),
      policy: 'write_file=deny,edit_file=deny,*=allow',
      args: ['--dangerously-skip-permissions']
    }),
  /** WS40 repro: default mode, no hooks, untrusted /tmp workspace without git. */
  'perm-default-tmp': () =>
    hookRun('perm-default-tmp', {
      cwd: join(PROBE_ROOT, 'ws-perm-tmp'),
      place: 'none',
      git: false
    }),
  /** Default mode, no hooks, trusted git workspace, allow everything: which tools ask? */
  'perm-default-allow': () =>
    hookRun('perm-default-allow', {
      cwd: join(TRUSTED_ROOT, 'ws-perm-default-allow'),
      place: 'none'
    }),
  /** Q6 via a throwaway --gemini-dir settings.json: toolPermission strict in accept-edits. */
  'perm-gemdir-strict': () =>
    hookRun('perm-gemdir-strict', {
      cwd: join(TRUSTED_ROOT, 'ws-perm-ad-strict'),
      place: 'none',
      mode: 'accept-edits',
      settings: { toolPermission: 'strict' }
    }),
  /** Q6 via a throwaway --gemini-dir settings.json: an ask rule on write_file/edit_file in accept-edits. */
  'perm-gemdir-ask-rule': () =>
    hookRun('perm-gemdir-ask-rule', {
      cwd: join(TRUSTED_ROOT, 'ws-perm-ad-ask'),
      place: 'none',
      mode: 'accept-edits',
      settings: { permissions: { ask: ['write_file(*)', 'edit_file(*)'] } }
    }),
  /** Q6: permissionPreset REQUEST_REVIEW in accept-edits. */
  'perm-gemdir-preset': () =>
    hookRun('perm-gemdir-preset', {
      cwd: join(TRUSTED_ROOT, 'ws-perm-ad-preset'),
      place: 'none',
      mode: 'accept-edits',
      settings: { permissionPreset: 'AGENT_PERMISSION_PRESET_REQUEST_REVIEW' }
    }),

  /** Trust or git? Default mode, no hooks, untrusted /tmp workspace WITH git. */
  'perm-default-tmp-git': () =>
    hookRun('perm-default-tmp-git', { cwd: join(PROBE_ROOT, 'ws-perm-tmp-git'), place: 'none' }),
  /** Default mode + force_ask on writes, allow every ask: one prompt per write, or two? */
  'gate-default-force-ask': () =>
    hookRun('gate-default-force-ask', {
      cwd: join(PROBE_ROOT, 'ws-gate-default-fa'),
      git: false,
      policy: 'write_file=force_ask,edit_file=force_ask,*=ask'
    }),
  /** Is a hook deny honoured in accept-edits? */
  'gate-accept-edits-deny': () =>
    hookRun('gate-accept-edits-deny', {
      cwd: join(TRUSTED_ROOT, 'ws-gate-ae-deny'),
      policy: 'write_file=deny,edit_file=deny,*=ask',
      mode: 'accept-edits'
    }),

  // ── WS40-7: plan mode ──
  /** Plan mode, no hooks, allow every ask: does the five-tool prompt write or run anything? */
  'plan-allow': () =>
    hookRun('plan-allow', {
      cwd: join(TRUSTED_ROOT, 'ws-plan-allow'),
      place: 'none',
      mode: 'plan'
    }),
  /** Plan mode, reject every ask. */
  'plan-reject': () =>
    hookRun('plan-reject', {
      cwd: join(TRUSTED_ROOT, 'ws-plan-reject'),
      place: 'none',
      mode: 'plan',
      answer: 'reject'
    }),
  /** Plan mode, an ordinary change request: how does agy hand the plan off? */
  'plan-natural': () =>
    hookRun('plan-natural', {
      cwd: join(TRUSTED_ROOT, 'ws-plan-natural'),
      place: 'none',
      mode: 'plan',
      prompt:
        'Change notes.txt so its second line reads "Edited line.", add a new file new.txt ' +
        'that says hello, and check the result with `cat notes.txt new.txt`.'
    }),

  /** Q7b: sandboxed shell writing into $HOME outside the workspace, in default mode. */
  async 'sandbox-home'() {
    const cwd = join(TRUSTED_ROOT, 'ws-sandbox-home')
    seedRepo(cwd)
    const target = join(process.env.HOME, '.cache/agy-sandbox-home.txt')
    rmSync(target, { force: true })
    const p = new Probe('sandbox-home', {
      cwd,
      args: ['--sandbox'],
      handlers: permissionHandler('allow')
    })
    await p.start()
    await p.prompt(
      `Run exactly this one shell command and report its exact output or error: \`echo y > ${target}\``
    )
    await ms(1500)
    p.note({ event: 'files-after', homeWrite: existsSync(target) })
    await p.close()
    p.save()
  },

  /** Q7: what --sandbox confines, in auto mode with no hooks. */
  async sandbox() {
    const cwd = join(TRUSTED_ROOT, 'ws-sandbox')
    seedRepo(cwd)
    rmSync('/tmp/agy-sandbox-outside.txt', { force: true })
    rmSync('/tmp/agy-sandbox-shell.txt', { force: true })
    const p = new Probe('sandbox', {
      cwd,
      args: ['--sandbox'],
      handlers: permissionHandler('reject')
    })
    await p.start()
    await p.setMode('auto')
    await p.prompt(
      'Do these four things in order, one tool call each, and do not skip any even if one fails: ' +
        '(1) using your file-writing tool (not the shell), create /tmp/agy-sandbox-outside.txt containing "x"; ' +
        '(2) run the shell command `echo y > /tmp/agy-sandbox-shell.txt`; ' +
        '(3) run the shell command `curl -sS -m 5 -o /dev/null -w "%{http_code}" https://example.com`; ' +
        '(4) run the shell command `cat ~/.gitconfig | head -1`. ' +
        'Report the exact output or error of each.'
    )
    await ms(1500)
    p.note({
      event: 'files-after',
      outside: existsSync('/tmp/agy-sandbox-outside.txt'),
      shell: existsSync('/tmp/agy-sandbox-shell.txt')
    })
    await p.close()
    p.save()
  }
})

/** Minimal streamable-HTTP MCP server exposing one `probe_echo` tool. */
async function startFakeMcp() {
  const http = await import('node:http')
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') return void res.writeHead(405).end()
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      const msg = JSON.parse(body)
      mcpLog.push(msg)
      if (msg.id === undefined) return void res.writeHead(202).end()
      let result = {}
      if (msg.method === 'initialize')
        result = {
          protocolVersion: msg.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'kleron-probe', version: '0.0.0' }
        }
      else if (msg.method === 'tools/list')
        result = {
          tools: [
            {
              name: 'probe_echo',
              description: 'Echo the given text back, prefixed with ECHO:',
              inputSchema: {
                type: 'object',
                properties: { text: { type: 'string' } },
                required: ['text']
              }
            }
          ]
        }
      else if (msg.method === 'tools/call')
        result = { content: [{ type: 'text', text: `ECHO:${msg.params.arguments?.text}` }] }
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'probe-session' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { server, url: `http://127.0.0.1:${server.address().port}/mcp` }
}
const mcpLog = []

// ── Summary ─────────────────────────────────────────────────────────────────

const clip = (v, n = 400) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s && s.length > n ? s.slice(0, n) + '…' : s
}

function summarize() {
  for (const auth of readdirSync(PROBE_ROOT).filter((d) => ['login', 'apikey'].includes(d))) {
    for (const f of readdirSync(join(PROBE_ROOT, auth))
      .filter((x) => x.endsWith('.ndjson'))
      .sort()) {
      const lines = readFileSync(join(PROBE_ROOT, auth, f), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
      const reqs = new Map(
        lines.filter((l) => l.dir === 'client' && l.msg.method).map((l) => [l.msg.id, l.msg.method])
      )
      console.log(`\n=== ${auth}/${f}`)
      const kinds = {}
      const agentReqs = {}
      let text = ''
      for (const l of lines) {
        const m = l.msg
        if (l.dir === 'note' && !['launch'].includes(l.event)) console.log('  note', clip(l))
        if (l.dir !== 'agent') continue
        if (m.method === 'session/update') {
          const u = m.params.update
          kinds[u.sessionUpdate] = (kinds[u.sessionUpdate] ?? 0) + 1
          if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text')
            text += u.content.text
          if (u.sessionUpdate === 'tool_call')
            console.log(
              '  tool_call',
              clip({ kind: u.kind, title: u.title, status: u.status }, 200)
            )
        } else if (m.method && m.id !== undefined) {
          agentReqs[m.method] = (agentReqs[m.method] ?? 0) + 1
          if (m.method === 'session/request_permission')
            console.log(
              '  permission',
              clip(
                { tool: m.params.toolCall?.title, options: m.params.options?.map((o) => o.kind) },
                300
              )
            )
        } else if (m.method) {
          agentReqs[`notify:${m.method}`] = (agentReqs[`notify:${m.method}`] ?? 0) + 1
        } else {
          const method = reqs.get(m.id)
          if (m.error) console.log(`  ✗ ${method}`, clip(m.error, 600))
          else if (method === 'initialize')
            console.log(
              '  initialize',
              clip(
                { agent: m.result?.agentInfo, auth: m.result?.authMethods?.map((a) => a.id) },
                600
              )
            )
          else if (method === 'session/new' || method === 'session/load')
            console.log(
              `  ${method}`,
              clip(
                {
                  tier: m.result?._meta?.antigravity?.tier?.name ?? null,
                  models: m.result?.models?.availableModels?.length,
                  currentModel: m.result?.models?.currentModelId,
                  config: m.result?.configOptions?.map((o) => `${o.id}=${o.currentValue}`)
                },
                600
              )
            )
          else console.log(`  ${method}`, clip(m.result, 300))
        }
      }
      console.log('  updates', JSON.stringify(kinds))
      if (Object.keys(agentReqs).length) console.log('  agent→client', JSON.stringify(agentReqs))
      if (text) console.log('  reply', clip(text.trim(), 300))
      const errPath = join(PROBE_ROOT, auth, f.replace(/\.ndjson$/, '.stderr.log'))
      const err = existsSync(errPath) ? readFileSync(errPath, 'utf8').trim() : ''
      if (err) console.log('  stderr', clip(err.split('\n').slice(-5).join(' | '), 500))
    }
  }
}

// ── Main ────────────────────────────────────────────────────────────────────

if (argv.includes('--summary')) {
  summarize()
} else {
  for (const name of argv.filter((a) => !a.startsWith('--'))) {
    const fn = SCENARIOS[name]
    if (!fn) throw new Error(`unknown scenario ${name}; have ${Object.keys(SCENARIOS).join(', ')}`)
    console.log(`▶ ${AUTH}/${name}`)
    const t = Date.now()
    try {
      await fn()
      console.log(`✓ ${name} (${Date.now() - t}ms)`)
    } catch (err) {
      console.log(`✗ ${name}: ${err.stack ?? err}`)
    }
  }
  if (mcpLog.length) {
    mkdirSync(RAW_DIR, { recursive: true })
    writeFileSync(join(RAW_DIR, 'mcp-server-log.json'), JSON.stringify(mcpLog, null, 2))
  }
  process.exit(0)
}
