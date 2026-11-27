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

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs'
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
      env: { ...process.env, ...(opts.env ?? authEnv()) },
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
