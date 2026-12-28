/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/no-require-imports */
// Minimal LSP server for `LanguageServerManager` tests, speaking the real protocol over pipes so
// framing and supervision are exercised. Flags: `--no-references`, `--garbage` (unframed stdout
// line), `--slow-init <ms>`, `--fail-init` (refuses `initialize`, naming its pid),
// `--crash-on-open`, `--suffix`, `--tcp <port>` (0 lets the OS choose; printed as `LISTENING <port>`).

const net = require('net')

const args = process.argv.slice(2)
const hasFlag = (flag) => args.includes(flag)
const flagValue = (flag, fallback) => {
  const index = args.indexOf(flag)
  return index === -1 ? fallback : Number(args[index + 1])
}
const flagText = (flag, fallback) => {
  const index = args.indexOf(flag)
  return index === -1 ? fallback : args[index + 1]
}

const suffix = flagText('--suffix', '')

/** Outstanding `kleron/askTsserver` calls, keyed by the id we sent out. */
const tsserverPending = new Map()
let tsserverRequestId = 0

/** Everything received, in arrival order — the trace a test asserts on. */
const received = []

/** Where `send` writes — process.stdout in stdio mode, the socket in tcp mode. */
let out = process.stdout

function readFrom(input) {
  let buffer = Buffer.alloc(0)
  input.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])

    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n')
      if (headerEnd === -1) return

      const header = buffer.subarray(0, headerEnd).toString('ascii')
      const match = /Content-Length: (\d+)/i.exec(header)
      if (!match) {
        buffer = buffer.subarray(headerEnd + 4)
        continue
      }

      const start = headerEnd + 4
      const end = start + Number(match[1])
      if (buffer.length < end) return

      const body = buffer.subarray(start, end).toString('utf-8')
      buffer = buffer.subarray(end)
      handle(JSON.parse(body))
    }
  })
}

const tcpPort = flagValue('--tcp', -1)

if (tcpPort >= 0) {
  // A server we do not own: it outlives any one client. A socket closing is not
  // a reason to exit — the next client (a reconnect) gets a clean conversation.
  const server = net.createServer((socket) => {
    out = socket
    received.length = 0
    tsserverPending.clear()
    tsserverRequestId = 0
    readFrom(socket)
    socket.on('error', () => {})
  })
  server.listen(tcpPort, '127.0.0.1', () => {
    process.stdout.write(`LISTENING ${server.address().port}\n`)
  })
} else {
  readFrom(process.stdin)
  // Closing stdin is how the manager asks a stdio server to stop.
  process.stdin.on('end', () => process.exit(0))
}

function send(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf-8')
  out.write(`Content-Length: ${body.length}\r\n\r\n`)
  out.write(body)
}

function respond(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function handle(message) {
  // Recorded before dispatch, requests included, so a test can prove a call the
  // client decided *not* to make. `kleron/trace` itself is excluded — it would
  // otherwise show up in its own answer.
  if (message.method !== 'kleron/trace') {
    received.push({ method: message.method, params: message.params })
  }

  // Both of these are driven as requests so a test can await them, but they
  // work as notifications too.
  if (message.method === 'kleron/crash') process.exit(3)
  if (message.method === 'textDocument/didOpen' && hasFlag('--crash-on-open')) process.exit(3)
  if (message.method === 'kleron/publish') {
    send({
      jsonrpc: '2.0',
      method: 'textDocument/publishDiagnostics',
      params: {
        uri: message.params.uri,
        version: message.params.version,
        diagnostics: [
          {
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
            severity: 1,
            code: 'E001',
            source: 'stub',
            message: 'stub problem'
          }
        ]
      }
    })
    respond(message.id, null)
    return
  }

  // Answered before the notification bail-out below: this one carries no id of
  // its own, it closes out a request we made.
  if (message.method === 'tsserver/response') {
    const [id, body] = message.params[0]
    const pending = tsserverPending.get(id)
    tsserverPending.delete(id)
    if (pending !== undefined) respond(pending, body)
    return
  }

  if (message.id === undefined || message.id === null) return

  if (message.method === 'kleron/askTsserver') {
    const id = ++tsserverRequestId
    tsserverPending.set(id, message.id)
    // `vscode-jsonrpc` wraps a single positional parameter, and Volar's client
    // unwraps it the same way — so the extra array is the protocol, not padding.
    send({
      jsonrpc: '2.0',
      method: 'tsserver/request',
      params: [[id, message.params.command, message.params.args]]
    })
    return
  }

  switch (message.method) {
    case 'initialize': {
      if (hasFlag('--fail-init')) {
        send({
          jsonrpc: '2.0',
          id: message.id,
          error: { message: `init refused by ${process.pid}` }
        })
        break
      }
      const result = {
        capabilities: {
          textDocumentSync: 1,
          completionProvider: { triggerCharacters: ['.', ':'] },
          hoverProvider: true,
          definitionProvider: true,
          referencesProvider: !hasFlag('--no-references'),
          documentSymbolProvider: true
        },
        serverInfo: { name: 'stub', version: '1.0.0' }
      }
      if (hasFlag('--garbage')) process.stdout.write('warning: writing to stdout is rude\n')
      setTimeout(() => respond(message.id, result), flagValue('--slow-init', 0))
      break
    }

    case 'kleron/trace':
      respond(message.id, received)
      break

    case 'textDocument/completion':
      respond(message.id, {
        isIncomplete: false,
        items: [
          {
            label: `alpha${suffix}`,
            kind: 3,
            detail: 'fn alpha()',
            insertTextFormat: 2,
            insertText: `alpha${suffix}($1)`
          },
          {
            label: `beta${suffix}`,
            kind: 6,
            documentation: { kind: 'markdown', value: '**beta**' }
          }
        ]
      })
      break

    // The shape `typescript-language-server` answers `typescript.tsserverRequest`
    // with: the tsserver reply, under `body`.
    case 'workspace/executeCommand':
      respond(message.id, {
        body: { command: message.params.command, echo: message.params.arguments }
      })
      break

    case 'textDocument/hover':
      respond(message.id, {
        contents: { kind: 'markdown', value: '```stub\nfn alpha()\n```' },
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }
      })
      break

    case 'textDocument/definition':
      // A LocationLink, which is the shape the manager has to normalise.
      respond(message.id, [
        {
          targetUri: message.params.textDocument.uri,
          targetRange: { start: { line: 4, character: 0 }, end: { line: 6, character: 1 } },
          targetSelectionRange: { start: { line: 4, character: 3 }, end: { line: 4, character: 8 } }
        }
      ])
      break

    case 'textDocument/references':
      respond(message.id, [
        {
          uri: message.params.textDocument.uri,
          range: { start: { line: 1, character: 2 }, end: { line: 1, character: 7 } }
        }
      ])
      break

    case 'textDocument/documentSymbol':
      respond(message.id, [
        {
          name: `alpha${suffix}`,
          kind: 12,
          range: { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } },
          selectionRange: { start: { line: 0, character: 3 }, end: { line: 0, character: 8 } }
        }
      ])
      break

    case 'shutdown':
      respond(message.id, null)
      break

    default:
      respond(message.id, null)
      break
  }
}
