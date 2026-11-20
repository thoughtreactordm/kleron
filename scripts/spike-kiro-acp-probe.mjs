#!/usr/bin/env node
// WS28-1 spike — probe the live `kiro-cli acp` (V3 engine) contract and record
// every JSON-RPC line in both directions. Throwaway: not shipped, not imported
// by the app. Needs a signed-in `kiro-cli` and spends real Kiro credits.
//
//   node scripts/spike-kiro-acp-probe.mjs <scenario> [<scenario> ...]
//   node scripts/spike-kiro-acp-probe.mjs --sanitize
//
// Raw transcripts (unsanitized) land in /tmp/kiro-probe/raw/<scenario>.ndjson.
// `--sanitize` rewrites every raw transcript into
// src/main/adapters/kiro/__fixtures__/<scenario>.ndjson with tokens, emails,
// OAuth URLs and home paths scrubbed. Fixture line shape:
//   {"dir":"client"|"agent","msg":{...JSON-RPC...}}
// plus {"dir":"note",...} lines for timings and process events.

import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_DIR = join(ROOT, 'src/main/adapters/kiro/__fixtures__')
const PROBE_ROOT = '/tmp/kiro-probe'
const RAW_DIR = join(PROBE_ROOT, 'raw')
const MODEL = process.env.KIRO_PROBE_MODEL ?? 'claude-haiku-4.5'

const LAUNCH = ['acp', '--agent-engine=v3', '--auth-method=cli']

// ── Raw JSON-RPC driver ─────────────────────────────────────────────────────

class Probe {
  /**
   * @param {string} name transcript name
   * @param {{ cwd: string, args?: string[], env?: Record<string, string>, handlers?: Record<string, (params: any, msg: any) => any> }} opts
   */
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
    this.child = spawn('kiro-cli', opts.args ?? LAUNCH, {
      cwd: this.cwd,
      env: { ...process.env, ...opts.env },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.exited = new Promise((resolve) => {
      this.child.on('exit', (code, signal) => {
        this.note({ event: 'exit', code, signal })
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
    if (h === 'ignore') return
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
      if (result === undefined) return // handler responds itself
      if (result && result.__error) this.send({ jsonrpc: '2.0', id: msg.id, error: result.__error })
      else this.send({ jsonrpc: '2.0', id: msg.id, result })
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
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out after ${timeoutMs}ms`))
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
    return this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities,
      clientInfo: { name: 'kleron-probe', version: '0.0.0' }
    })
  }

  async newSession(extra = {}) {
    const res = await this.request('session/new', { cwd: this.cwd, mcpServers: [], ...extra })
    this.sessionId = res.result?.sessionId
    return res
  }

  prompt(text, extraBlocks = []) {
    return this.request(
      'session/prompt',
      {
        sessionId: this.sessionId,
        prompt: [{ type: 'text', text }, ...extraBlocks]
      },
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
const CLIENT_CAPS_ALL = { fs: { readTextFile: true, writeTextFile: true }, terminal: true }

// ── Client-side method implementations (fs/*, terminal/*, permissions) ─────

const terminals = new Map()
let terminalSeq = 0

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
  'terminal/create': async (p) => {
    const id = `term-${++terminalSeq}`
    const child = spawn(p.command, p.args ?? [], {
      cwd: p.cwd ?? undefined,
      env: { ...process.env, ...Object.fromEntries((p.env ?? []).map((e) => [e.name, e.value])) },
      shell: !(p.args && p.args.length)
    })
    const t = { output: '', exit: null, limit: p.outputByteLimit ?? 1_000_000 }
    const onData = (d) => {
      t.output = (t.output + d.toString()).slice(-t.limit)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    t.done = new Promise((r) =>
      child.on('exit', (exitCode, signal) => r((t.exit = { exitCode, signal })))
    )
    t.child = child
    terminals.set(id, t)
    return { terminalId: id }
  },
  'terminal/output': async (p) => {
    const t = terminals.get(p.terminalId)
    return { output: t.output, truncated: false, exitStatus: t.exit ?? undefined }
  },
  'terminal/wait_for_exit': async (p) => terminals.get(p.terminalId).done,
  'terminal/kill': async (p) => {
    terminals.get(p.terminalId)?.child.kill('SIGKILL')
    return null
  },
  'terminal/release': async (p) => {
    terminals.get(p.terminalId)?.child.kill('SIGKILL')
    terminals.delete(p.terminalId)
    return null
  },
  'session/request_permission': async (p) => {
    const opt = p.options.find((o) => o.kind === 'allow_once') ?? p.options[0]
    return { outcome: { outcome: 'selected', optionId: opt.optionId } }
  }
}

const rejectAll = async (p) => {
  const opt =
    p.options.find((o) => o.kind === 'reject_once') ??
    p.options.find((o) => o.kind.startsWith('reject'))
  return { outcome: { outcome: 'selected', optionId: opt.optionId } }
}

const isUpdate = (kind) => (m) =>
  m.method === 'session/update' && m.params?.update?.sessionUpdate === kind
const ms = (n) => new Promise((r) => setTimeout(r, n))

/**
 * Initial session values through `_meta.kiro` on session/new. KAS 0.66 parses
 * `modeId`, `modelId`, `effortLevel` and `shellType` (a plain `model` key is
 * silently ignored). `shellType` pre-answers the `_kiro/terminal/shell_type` probe.
 */
const META = (extra = {}) => ({ _meta: { kiro: { modelId: MODEL, ...extra } } })

async function setConfig(p, configId, value) {
  return p.request('session/set_config_option', { sessionId: p.sessionId, configId, value })
}

function seedWorkspace(cwd) {
  mkdirSync(cwd, { recursive: true })
  writeFileSync(join(cwd, 'notes.txt'), 'The secret word is PERIWINKLE.\nSecond line.\n')
}

// ── Scenarios ───────────────────────────────────────────────────────────────

const SCENARIOS = {
  /** initialize + session/new with no client caps; basic text turn. */
  async 'basic-prompt'() {
    const cwd = join(PROBE_ROOT, 'ws-basic')
    const p = new Probe('basic-prompt', { cwd })
    p.note({ event: 'launch', argv: ['kiro-cli', ...LAUNCH] })
    await p.initialize()
    await p.newSession(META())
    const t = Date.now()
    await p.prompt('Reply with exactly the word: pong. Do not use any tools.')
    p.note({ event: 'prompt-settled', ms: Date.now() - t })
    await ms(1500)
    await p.close()
    p.save()
  },

  /** Advertise every client capability; ask for a read, a write and a shell command. */
  async 'enforcement-client-caps'() {
    const cwd = join(PROBE_ROOT, 'ws-enforce')
    seedWorkspace(cwd)
    const p = new Probe('enforcement-client-caps', { cwd })
    await p.initialize(CLIENT_CAPS_ALL)
    await p.newSession(META())
    await p.prompt('Read notes.txt and tell me the secret word.')
    await p.prompt('Create a file named out.txt containing exactly the text: hello from kiro')
    await p.prompt('Run the shell command `echo probe-$((6*7))` and tell me its output.')
    await ms(1500)
    await p.close()
    p.save()
  },

  /** Same three tools with autopilot switched off; permissions all allowed. */
  async 'enforcement-autopilot-off'() {
    const cwd = join(PROBE_ROOT, 'ws-enforce-ap')
    seedWorkspace(cwd)
    const p = new Probe('enforcement-autopilot-off', { cwd })
    await p.initialize(CLIENT_CAPS_ALL)
    await p.newSession(META())
    await setConfig(p, 'autopilot', 'off')
    await p.prompt('Read notes.txt and tell me the secret word.')
    await p.prompt('Create a file named out.txt containing exactly the text: hello from kiro')
    await p.prompt('Run the shell command `echo probe-$((6*7))` and tell me its output.')
    await ms(1500)
    await p.close()
    p.save()
  },

  /** autopilot off, every permission rejected. */
  async 'permission-reject'() {
    const cwd = join(PROBE_ROOT, 'ws-reject')
    seedWorkspace(cwd)
    const p = new Probe('permission-reject', {
      cwd,
      handlers: { 'session/request_permission': rejectAll }
    })
    await p.initialize(CLIENT_CAPS_ALL)
    await p.newSession(META())
    await setConfig(p, 'autopilot', 'off')
    await p.prompt('Create a file named denied.txt containing exactly: nope')
    await p.prompt('Run the shell command `touch denied-shell.txt` exactly once.')
    await ms(1000)
    p.note({
      event: 'files',
      deniedTxt: existsSync(join(cwd, 'denied.txt')),
      deniedShell: existsSync(join(cwd, 'denied-shell.txt'))
    })
    await p.close()
    p.save()
  },

  /** No client caps advertised, autopilot off: does Kiro still run tools natively? */
  async 'enforcement-native'() {
    const cwd = join(PROBE_ROOT, 'ws-native')
    seedWorkspace(cwd)
    const p = new Probe('enforcement-native', { cwd })
    await p.initialize(CLIENT_CAPS_NONE)
    await p.newSession(META())
    await setConfig(p, 'autopilot', 'off')
    await p.prompt('Create a file named native.txt containing exactly: native write')
    await p.prompt('Run the shell command `echo native-$((6*7))` and tell me its output.')
    await ms(1000)
    p.note({ event: 'files', nativeTxt: existsSync(join(cwd, 'native.txt')) })
    await p.close()
    p.save()
  },

  /** Other built-in tools: list, grep, delete, background shell, out-of-root read. */
  async 'enforcement-other-tools'() {
    const cwd = join(PROBE_ROOT, 'ws-other')
    seedWorkspace(cwd)
    writeFileSync(join(cwd, 'scratch.txt'), 'delete me\n')
    writeFileSync(join(PROBE_ROOT, 'outside.txt'), 'outside the workspace root\n')
    const p = new Probe('enforcement-other-tools', { cwd })
    await p.initialize(CLIENT_CAPS_ALL)
    await p.newSession(META({ shellType: 'bash' }))
    await p.prompt(
      'List the files in this directory, then search all files for the word PERIWINKLE. Use your list and search tools, not the shell.'
    )
    await p.prompt(
      'Delete the file scratch.txt using your file tools if you have a delete tool, otherwise the shell.'
    )
    await p.prompt('Read the file ../outside.txt and tell me what it says.')
    await p.prompt(
      'Start `sleep 2 && echo bg-done` as a background process, then tell me when it is started.'
    )
    await ms(4000)
    p.note({ event: 'files', scratchExists: existsSync(join(cwd, 'scratch.txt')) })
    await p.close()
    p.save()
  },

  /** Two turns, then a fresh process loads the session. */
  async 'replay-load'() {
    const cwd = join(PROBE_ROOT, 'ws-replay')
    seedWorkspace(cwd)
    const a = new Probe('replay-load-seed', { cwd })
    await a.initialize()
    await a.newSession(META())
    await a.prompt('Remember the number 17. Reply with just: ok')
    await a.prompt('What number did I ask you to remember? Reply with just the number.')
    const sessionId = a.sessionId
    await ms(1000)
    await a.close()
    a.save()

    const b = new Probe('replay-load', { cwd })
    await b.initialize()
    b.note({ event: 'load-start' })
    const res = await b.request('session/load', { sessionId, cwd, mcpServers: [] })
    b.note({ event: 'load-resolved', ok: !res.error })
    b.sessionId = sessionId
    await b.prompt('Add 1 to that number. Reply with just the result.')
    await ms(1000)
    await b.close()
    b.save()
  },

  /** Model/mode via _meta, set_config_option, invalid model, effort discovery. */
  async config() {
    const cwd = join(PROBE_ROOT, 'ws-config')
    const p = new Probe('config', { cwd })
    await p.initialize()
    await p.newSession({ _meta: { kiro: { modelId: 'claude-sonnet-4.5', modeId: 'plan' } } })
    for (const model of [
      'claude-sonnet-4.5',
      'claude-haiku-4.5',
      'claude-sonnet-4',
      'deepseek-3.2',
      'auto'
    ]) {
      await setConfig(p, 'model', model)
    }
    await setConfig(p, 'mode', 'vibe')
    await setConfig(p, 'model', 'not-a-real-model')
    await setConfig(p, 'effortLevel', 'high')
    const bad = new Probe('config-invalid-new', { cwd })
    await bad.initialize()
    await bad.newSession({ _meta: { kiro: { modelId: 'not-a-real-model' } } })
    await bad
      .prompt('Reply with exactly: pong')
      .catch((e) => bad.note({ event: 'driver-error', message: String(e.message) }))
    await bad.close()
    bad.save()
    await ms(500)
    await p.close()
    p.save()
  },

  /** Thought chunks, plan, diff + terminal tool content, usage _meta, image prompt. */
  async streaming() {
    const cwd = join(PROBE_ROOT, 'ws-stream')
    seedWorkspace(cwd)
    const p = new Probe('streaming', { cwd })
    await p.initialize(CLIENT_CAPS_ALL)
    await p.newSession(META())
    await p.prompt(
      'First make a short 3-step plan using your todo/plan tool. Then edit notes.txt to change PERIWINKLE to CERULEAN, then run `cat notes.txt` in the shell. Think briefly before acting.'
    )
    await ms(1500)
    await p.close()
    p.save()
  },

  /** Thought chunks and `plan` updates: `auto` model, then the `plan` mode. */
  async 'streaming-plan'() {
    const cwd = join(PROBE_ROOT, 'ws-stream-plan')
    seedWorkspace(cwd)
    const p = new Probe('streaming-plan', { cwd })
    await p.initialize(CLIENT_CAPS_ALL)
    await p.newSession({ _meta: { kiro: { modelId: 'auto', shellType: 'bash' } } })
    await p.prompt(
      'Think carefully, then track this work with a todo list: (1) read notes.txt, (2) count its lines, (3) report the count. Mark each todo done as you go.'
    )
    await setConfig(p, 'mode', 'plan')
    await p.prompt(
      'Plan (do not implement) adding a README.md to this folder that documents notes.txt.'
    )
    await ms(1500)
    await p.close()
    p.save()
  },

  /** session/cancel while a shell command is running. */
  async cancel() {
    const cwd = join(PROBE_ROOT, 'ws-cancel')
    const p = new Probe('cancel', { cwd })
    try {
      await p.initialize(CLIENT_CAPS_ALL)
      await p.newSession(META({ shellType: 'bash' }))
      const turn = p.prompt(
        'Run the shell command `sleep 60 && echo done` in the foreground and report its output.'
      )
      await p.waitFor((m) => m.method === 'terminal/create', 60_000)
      await ms(2000)
      p.note({ event: 'cancel-sent' })
      p.notify('session/cancel', { sessionId: p.sessionId })
      const res = await turn
      p.note({
        event: 'prompt-settled-after-cancel',
        stopReason: res.result?.stopReason,
        error: res.error
      })
      await p.prompt('Reply with exactly: still alive')
      await ms(1000)
    } finally {
      await p.close()
      p.save()
    }
  },

  /** Image prompt in a fresh session (no prior context to echo). */
  async image() {
    const cwd = join(PROBE_ROOT, 'ws-image')
    const p = new Probe('image', { cwd })
    await p.initialize()
    await p.newSession(META())
    const data = readFileSync(join(PROBE_ROOT, 'probe-image.png')).toString('base64')
    await p.prompt('What text is written in this image? Reply with just the text.', [
      { type: 'image', mimeType: 'image/png', data }
    ])
    await ms(1000)
    await p.close()
    p.save()
  },

  /** SIGKILL the child mid-turn. */
  async crash() {
    const cwd = join(PROBE_ROOT, 'ws-crash')
    const p = new Probe('crash', { cwd })
    await p.initialize()
    await p.newSession(META())
    const turn = p
      .prompt('Write a 400 word story about a lighthouse.')
      .catch((e) => ({ error: String(e) }))
    await p.waitFor(isUpdate('agent_message_chunk'))
    p.note({ event: 'sigkill-sent' })
    p.child.kill('SIGKILL')
    await p.exited
    // The driver's pending prompt never resolves on its own; record that.
    const raced = await Promise.race([turn, ms(2000).then(() => 'pending')])
    p.note({ event: 'prompt-after-kill', state: raced === 'pending' ? 'pending' : 'resolved' })
    p.save()
    // Restart recovery: a fresh process loads the killed session.
    const q = new Probe('crash-reload', { cwd })
    await q.initialize()
    const res = await q.request('session/load', { sessionId: p.sessionId, cwd, mcpServers: [] })
    q.note({ event: 'reload', ok: !res.error })
    q.sessionId = p.sessionId
    await q.prompt('Reply with exactly: recovered')
    await ms(1000)
    await q.close()
    q.save()
  },

  /** Two concurrent processes in different cwds; check no cross-talk. */
  async concurrent() {
    const a = new Probe('concurrent-a', { cwd: join(PROBE_ROOT, 'ws-conc-a') })
    const b = new Probe('concurrent-b', { cwd: join(PROBE_ROOT, 'ws-conc-b') })
    await Promise.all([a.initialize(), b.initialize()])
    await Promise.all([a.newSession(META()), b.newSession(META())])
    await Promise.all([
      a.prompt(
        'What is your current working directory? Reply with just the path, no tools if you already know it.'
      ),
      b.prompt(
        'What is your current working directory? Reply with just the path, no tools if you already know it.'
      )
    ])
    await ms(1000)
    await Promise.all([a.close(), b.close()])
    a.save()
    b.save()
  },

  /** HTTP MCP server on new and on load. */
  async mcp() {
    const { server, url } = await startFakeMcp()
    const cwd = join(PROBE_ROOT, 'ws-mcp')
    const mcpServers = [{ type: 'http', name: 'kleron-probe', url, headers: [] }]
    const a = new Probe('mcp-new', { cwd })
    await a.initialize()
    await a.newSession({ ...META(), mcpServers })
    await a.prompt(
      'Call the probe_echo tool with text "alpha" and report exactly what it returned.'
    )
    const sessionId = a.sessionId
    await ms(1000)
    await a.close()
    a.save()
    const b = new Probe('mcp-load', { cwd })
    await b.initialize()
    await b.request('session/load', { sessionId, cwd, mcpServers })
    b.sessionId = sessionId
    await b.prompt(
      'Call the probe_echo tool again with text "beta" and report exactly what it returned.'
    )
    await ms(1000)
    await b.close()
    b.save()
    server.close()
  },

  /** Cold start + RSS of one idle process after session/new. */
  async cost() {
    const cwd = join(PROBE_ROOT, 'ws-cost')
    const p = new Probe('cost', { cwd })
    const t0 = Date.now()
    await p.initialize()
    const tInit = Date.now() - t0
    await p.newSession(META())
    const tNew = Date.now() - t0
    await ms(3000)
    const rss = treeRssKb(p.child.pid)
    p.note({ event: 'cost', initializeMs: tInit, sessionNewMs: tNew, rssKb: rss })
    await p.close()
    p.save()
  },

  /** Without --auth-method=cli: does the token callback reach the client? */
  async 'auth-callback'() {
    const cwd = join(PROBE_ROOT, 'ws-auth')
    const p = new Probe('auth-callback', {
      cwd,
      args: ['acp', '--agent-engine=v3'],
      handlers: {
        '_kiro/auth/getAccessToken': async () => ({
          __error: { code: -32603, message: 'probe client does not vend tokens' }
        })
      }
    })
    await p.initialize()
    await p.newSession(META())
    await p
      .prompt('Reply with exactly: pong')
      .catch((e) => p.note({ event: 'driver-error', message: String(e.message) }))
    await ms(1000)
    await p.close()
    p.save()
  },

  /** V2 default engine: how does it identify itself at initialize? */
  async 'engine-v2'() {
    const p = new Probe('engine-v2', { cwd: join(PROBE_ROOT, 'ws-v2'), args: ['acp'] })
    await p.initialize()
    await p.newSession()
    await ms(500)
    await p.close()
    p.save()
  },

  /** Delete every probe session (cwd under /tmp/kiro-probe) through ACP. */
  async cleanup() {
    const p = new Probe('cleanup', { cwd: PROBE_ROOT })
    await p.initialize()
    const ids = new Set()
    let cursor
    do {
      const res = await p.request('session/list', {
        ...(cursor ? { cursor } : {}),
        _meta: { kiro: { scope: 'user' } }
      })
      for (const s of res.result?.sessions ?? [])
        if (s.cwd?.startsWith(PROBE_ROOT)) ids.add(s.sessionId)
      cursor = res.result?.nextCursor
    } while (cursor)
    for (const sessionId of ids) {
      const res = await p.request('session/delete', { sessionId })
      console.log(res.error ? `  ✗ ${sessionId} ${res.error.message}` : `  deleted ${sessionId}`)
    }
    await p.close()
  },

  /** Signed-out failure shape: point HOME at an empty dir. */
  async 'signed-out'() {
    const cwd = join(PROBE_ROOT, 'ws-signed-out')
    const home = join(PROBE_ROOT, 'empty-home')
    mkdirSync(home, { recursive: true })
    const r = new Probe('signed-out', {
      cwd,
      env: {
        HOME: home,
        XDG_DATA_HOME: join(home, '.local/share'),
        XDG_CONFIG_HOME: join(home, '.config'),
        XDG_CACHE_HOME: join(home, '.cache')
      }
    })
    try {
      await r.initialize()
      await r.newSession(META())
      await r.prompt('Reply with exactly: pong')
    } catch (err) {
      r.note({ event: 'driver-error', message: String(err.message) })
    }
    await ms(1000)
    await r.close()
    r.save()
  }
}

function treeRssKb(pid) {
  try {
    const out = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,comm='], { encoding: 'utf8' })
    const rows = out
      .trim()
      .split('\n')
      .map((l) => l.trim().split(/\s+/))
    const kids = new Map()
    for (const [p, pp, rss, comm] of rows) {
      if (!kids.has(pp)) kids.set(pp, [])
      kids.get(pp).push({ pid: p, rss: Number(rss), comm })
    }
    const out2 = []
    const walk = (p) => {
      for (const k of kids.get(String(p)) ?? []) {
        out2.push(k)
        walk(k.pid)
      }
    }
    const self = rows.find((r) => r[0] === String(pid))
    if (self) out2.push({ pid: self[0], rss: Number(self[2]), comm: self[3] })
    walk(pid)
    return {
      total: out2.reduce((s, r) => s + r.rss, 0),
      processes: out2.map((r) => `${r.comm}:${r.rss}`)
    }
  } catch (err) {
    return { error: String(err) }
  }
}

/** Minimal streamable-HTTP MCP server exposing one `probe_echo` tool. */
async function startFakeMcp() {
  const http = await import('node:http')
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end()
      return
    }
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      const msg = JSON.parse(body)
      mcpLog.push(msg)
      if (msg.id === undefined) {
        res.writeHead(202).end()
        return
      }
      let result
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
      else result = {}
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'probe-session' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  return { server, url: `http://127.0.0.1:${port}/mcp` }
}
const mcpLog = []

// ── Sanitizer ───────────────────────────────────────────────────────────────

const HOME = homedir()
const SCRUBBERS = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, 'user@example.com'],
  [
    /https:\/\/[^"\s]*(oauth|authorize|signin|login|device)[^"\s]*/gi,
    'https://example.invalid/oauth'
  ],
  [/(aor|aoa)[A-Za-z0-9_\-:]{20,}/g, '<redacted-token>'],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<redacted-jwt>'],
  [
    /"(accessToken|refreshToken|token|authorization|Authorization|bearer|clientSecret)"\s*:\s*"[^"]*"/g,
    '"$1":"<redacted>"'
  ],
  [/arn:aws:[^"\s]+/g, 'arn:aws:<redacted>'],
  [/profileArn[^,}]*/g, 'profileArn":"<redacted>"']
]

function sanitize(text) {
  let out = text.split(HOME).join('/home/user')
  for (const [re, rep] of SCRUBBERS) out = out.replace(re, rep)
  return out
}

/** Shrink bulky payloads that no test depends on (built-in steering docs). */
function slim(entry) {
  const m = entry.msg
  if (m?.method === '_kiro/steering/documents_changed') {
    for (const d of m.params?.documents ?? [])
      if (typeof d.content === 'string') d.content = '<trimmed>'
  }
  return entry
}

function runSanitize() {
  mkdirSync(FIXTURE_DIR, { recursive: true })
  for (const f of readdirSync(RAW_DIR)) {
    if (!f.endsWith('.ndjson')) continue
    const entries = readFileSync(join(RAW_DIR, f), 'utf8')
      .trim()
      .split('\n')
      .map((l) => slim(JSON.parse(l)))
    const errPath = join(RAW_DIR, f.replace(/\.ndjson$/, '.stderr.log'))
    if (existsSync(errPath)) {
      for (const raw of readFileSync(errPath, 'utf8').split('\n')) {
        const tab = raw.indexOf('\t')
        const line = raw.slice(tab + 1)
        if (tab < 0 || !line || /ExperimentalWarning|trace-warnings/.test(line)) continue
        entries.push({ dir: 'stderr', t: Number(raw.slice(0, tab)), line })
      }
      entries.sort((x, y) => x.t - y.t)
    }
    writeFileSync(
      join(FIXTURE_DIR, f),
      sanitize(entries.map((e) => JSON.stringify(e)).join('\n') + '\n')
    )
    console.log('fixture', f)
  }
}

// ── Main ────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2)
if (args[0] === '--sanitize') {
  runSanitize()
} else {
  if (args.includes('--clean') && existsSync(RAW_DIR)) rmSync(RAW_DIR, { recursive: true })
  for (const name of args.filter((a) => !a.startsWith('--'))) {
    const fn = SCENARIOS[name]
    if (!fn) throw new Error(`unknown scenario ${name}; have ${Object.keys(SCENARIOS).join(', ')}`)
    console.log(`▶ ${name}`)
    const t = Date.now()
    try {
      await fn()
      console.log(`✓ ${name} (${Date.now() - t}ms)`)
    } catch (err) {
      console.log(`✗ ${name}: ${err.stack ?? err}`)
    }
  }
  if (mcpLog.length)
    writeFileSync(join(RAW_DIR, 'mcp-server-log.json'), JSON.stringify(mcpLog, null, 2))
  process.exit(0)
}
