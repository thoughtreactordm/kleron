'use strict'
// =============================================================================
// Workspace Pulse dual-channel companion backend (Widget SDK v3 example).
// =============================================================================
// Runs under Kleron's built-in Electron Node (`runtime: "node"`) with zero
// external dependencies. Supports both channels declared in `manifest.json`:
//   1. Default (KLERON_BACKEND_MODE=rpc): newline-delimited JSON-RPC 2.0 over
//      stdin/stdout for `kleron.backend.call` + server-initiated `onEvent`.
//   2. MCP (`--mcp` or KLERON_BACKEND_MODE=mcp): stdio MCP JSON-RPC 2.0 server
//      exposing workspace pulse tools to Kleron agents and delegates.
// =============================================================================

const fs = require('fs')
const path = require('path')
const readline = require('readline')

const WIDGET_ID = process.env.KLERON_WIDGET_ID || 'workspace-pulse'
const DATA_DIR = process.env.KLERON_WIDGET_DATA_DIR || ''
const NOTES_FILE = DATA_DIR ? path.join(DATA_DIR, 'pulse-notes.json') : ''
const STARTED_AT = Date.now()

let memoryNotes = []

function loadNotes() {
  if (!NOTES_FILE) return memoryNotes.slice()
  try {
    const raw = fs.readFileSync(NOTES_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveNotes(notes) {
  if (!NOTES_FILE) {
    memoryNotes = notes.slice()
    return
  }
  fs.mkdirSync(path.dirname(NOTES_FILE), { recursive: true })
  fs.writeFileSync(NOTES_FILE, JSON.stringify(notes, null, 2), 'utf8')
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

function addNote(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed) throw new Error('Note text is required')
  const notes = loadNotes()
  const note = {
    id: `note-${Date.now()}-${notes.length + 1}`,
    text: trimmed,
    createdAt: new Date().toISOString()
  }
  notes.unshift(note)
  saveNotes(notes.slice(0, 50))
  return note
}

function buildSnapshot(spaceName) {
  const notes = loadNotes()
  return {
    widgetId: WIDGET_ID,
    spaceName: spaceName || null,
    uptimeMs: Date.now() - STARTED_AT,
    noteCount: notes.length,
    notes
  }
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
    const id = req.id
    const params = req.params && typeof req.params === 'object' ? req.params : {}
    try {
      switch (req.method) {
        case 'pulse.snapshot':
          send({ jsonrpc: '2.0', id, result: buildSnapshot(params.spaceName) })
          return
        case 'pulse.listNotes':
          send({ jsonrpc: '2.0', id, result: { notes: loadNotes() } })
          return
        case 'pulse.addNote': {
          const note = addNote(params.text)
          send({ jsonrpc: '2.0', id, result: note })
          // Server-initiated notification delivered to `kleron.backend.onEvent('pulse:note-added', ...)`.
          send({ jsonrpc: '2.0', method: 'pulse:note-added', params: note })
          return
        }
        case 'pulse.clearNotes':
          saveNotes([])
          send({ jsonrpc: '2.0', id, result: { cleared: true } })
          send({ jsonrpc: '2.0', method: 'pulse:notes-cleared', params: {} })
          return
        default:
          send({
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Unknown method: ${String(req.method)}` }
          })
      }
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) }
      })
    }
  })
}

const MCP_TOOLS = [
  {
    name: 'workspace_pulse_summary',
    description: 'Return the current Workspace Pulse companion status and saved note count.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'workspace_pulse_list_notes',
    description: 'List notes saved in the Workspace Pulse widget companion.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Maximum notes to return (default 20)' }
      }
    }
  }
]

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
          serverInfo: { name: 'workspace-pulse', version: '1.0.0' }
        }
      })
      return
    }
    if (req.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: req.id, result: { tools: MCP_TOOLS } })
      return
    }
    if (req.method === 'tools/call') {
      const name = req.params && req.params.name
      const args = (req.params && req.params.arguments) || {}
      if (name === 'workspace_pulse_summary') {
        const snap = buildSnapshot(null)
        send({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(snap) }]
          }
        })
        return
      }
      if (name === 'workspace_pulse_list_notes') {
        const limit = typeof args.limit === 'number' && args.limit > 0 ? args.limit : 20
        const notes = loadNotes().slice(0, limit)
        send({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ notes }) }]
          }
        })
        return
      }
      send({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32601, message: `Unknown tool: ${String(name)}` }
      })
      return
    }
    send({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${String(req.method)}` }
    })
  })
}

if (process.argv.includes('--mcp') || process.env.KLERON_BACKEND_MODE === 'mcp') {
  runMcp()
} else {
  runRpc()
}
