// CursorExecSession — multi-turn Cursor chat over the `agent` CLI with
// `--resume <sessionId>`. Like Codex, there is NO live process between turns:
// turn 1 spawns `agent -p --force ...` and captures the session_id from the
// system/init event; later turns spawn `agent --resume <sessionId> ...`.
// Session lifecycle, MCP bridge, and idle expiry live in PerTurnCliSession.
//
// MCP attachment never touches the user's project. Kleron keeps one local
// Cursor plugin in its own data dir and passes it on every turn with
// `--plugin-dir` (auto-approved via `--approve-mcps`). The plugin's `kleron`
// server takes its URL from `${env:KLERON_MCP_URL}`, which each turn's spawn
// env carries, so the file holds no token and two chats in one folder each
// reach their own bridge (see CURSOR_MCP_PLUGIN_FILES).
//
// Earlier Kleron versions merged a token URL into `<cwd>/.cursor/mcp.json`; a
// crash could leave it behind, so a session start sweeps such an entry away.

import { readFile, writeFile, rm } from 'fs/promises'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { createHash, randomUUID } from 'crypto'
import { homedir } from 'os'
import { dirname, join, resolve } from 'path'
import { app } from 'electron'
import {
  CURSOR_MCP_PLUGIN_DIR,
  CURSOR_MCP_PLUGIN_FILES,
  CURSOR_MCP_URL_ENV
} from '../../../shared/adapters/cursor'
import type { KleronMcpEndpoint, WidgetMcpEndpoint } from '../../../shared/adapters/types'
import type { StreamSessionStartOpts } from '../../services/ClaudeStreamSession'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { PerTurnCliSession, type PerTurnSessionEntry } from '../perTurnCliSession'

/**
 * The agent CLI's config dir, resolved the way it does (2026.09.23): a non-blank
 * `CURSOR_CONFIG_DIR`, else `$XDG_CONFIG_HOME/cursor`, else `~/.cursor` on every
 * platform, Windows included.
 */
function cursorConfigDir(): string {
  const explicit = process.env.CURSOR_CONFIG_DIR
  if (explicit?.trim()) return explicit
  const xdg = process.env.XDG_CONFIG_HOME
  return xdg?.trim() ? join(xdg, 'cursor') : join(homedir(), '.cursor')
}

/** Kleron's Cursor MCP plugin: one directory, shared by every session. */
function mcpPluginDir(): string {
  return join(app.getPath('userData'), 'cursor-plugins', CURSOR_MCP_PLUGIN_DIR)
}

/** Per-session Cursor widget companion MCP plugin directory (removed on stop). */
function widgetMcpPluginDir(sessionToken: string): string {
  return join(app.getPath('userData'), 'cursor-plugins', `kleron-widgets-${sessionToken}`)
}

function writeWidgetMcpPlugin(dir: string, servers: readonly WidgetMcpEndpoint[]): void {
  const mcpServers: Record<string, { url: string }> = {}
  for (const ws of servers) {
    // Expand from KLERON_MCP_URL in the spawn env so no token ever lands on disk.
    mcpServers[ws.serverName] = { url: `\${env:${CURSOR_MCP_URL_ENV}}/widget/${ws.widgetId}` }
  }
  const files: Record<string, string> = {
    '.cursor-plugin/plugin.json': JSON.stringify({
      name: 'kleron-widget-mcp',
      version: '1.0.0',
      description: 'Attaches approved Kleron widget companion MCP servers to the chat.'
    }),
    'mcp.json': JSON.stringify({ mcpServers })
  }
  for (const [rel, content] of Object.entries(files)) {
    const file = join(dir, rel)
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${randomUUID()}.tmp`
    writeFileSync(tmp, content, 'utf-8')
    renameSync(tmp, file)
  }
}

/**
 * Write the plugin's files where they are missing or differ. Each goes through
 * a rename, so another session's spawn never reads half a file. Sync: it also
 * runs just before a turn's spawn.
 */
function ensureMcpPlugin(dir: string): void {
  for (const [rel, content] of Object.entries(CURSOR_MCP_PLUGIN_FILES)) {
    const file = join(dir, rel)
    try {
      if (readFileSync(file, 'utf-8') === content) continue
    } catch {
      // Missing: write it.
    }
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${randomUUID()}.tmp`
    writeFileSync(tmp, content, 'utf-8')
    renameSync(tmp, file)
  }
}

interface McpJsonFile {
  mcpServers?: Record<string, unknown>
  [key: string]: unknown
}

/** The URL earlier Kleron versions wrote: a loopback bridge with its session token. */
const LEGACY_KLERON_URL = /^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f-]{36}$/i

/** A `kleron` entry exactly as an earlier Kleron wrote it, and nothing the user added. */
function isLegacyKleronEntry(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
  const url = (entry as { url?: unknown }).url
  return Object.keys(entry).length === 1 && typeof url === 'string' && LEGACY_KLERON_URL.test(url)
}

/**
 * Remove a `kleron` entry an earlier Kleron left in `<cwd>/.cursor/mcp.json`,
 * keeping the user's other servers, and the file itself unless nothing is left.
 * Returns whether it removed one.
 */
export async function sweepLegacyKleronEntry(cwd: string): Promise<boolean> {
  const path = join(cwd, '.cursor', 'mcp.json')
  let file: McpJsonFile
  try {
    file = JSON.parse(await readFile(path, 'utf-8')) as McpJsonFile
  } catch {
    // no .cursor/mcp.json (or not valid JSON): no legacy entry to sweep
    return false
  }
  if (!file || typeof file !== 'object' || Array.isArray(file)) return false
  const servers = file.mcpServers
  if (!servers || typeof servers !== 'object' || !isLegacyKleronEntry(servers.kleron)) return false
  delete servers.kleron
  if (Object.keys(servers).length === 0) delete file.mcpServers
  if (Object.keys(file).length === 0) await rm(path, { force: true })
  else await writeFile(path, JSON.stringify(file, null, 2), 'utf-8')
  return true
}

interface CursorSessionEntry extends PerTurnSessionEntry {
  /** The MCP plugin dir this session passes, re-checked before each spawn. */
  mcpPluginDir?: string
  /** Optional per-session plugin dir carrying approved widget MCP servers. */
  widgetMcpPluginDir?: string
  widgetMcpServers?: WidgetMcpEndpoint[]
}

export class CursorExecSession extends PerTurnCliSession<CursorSessionEntry> {
  protected readonly logTag = 'CursorExecSession'
  protected readonly brand = 'cursor'
  protected readonly defaultLabel = 'Cursor'
  // Windows installs `agent.cmd`, which resolveSpawnTarget handles.
  protected readonly command = 'agent'
  // Deliver the prompt on stdin (matching cursorDelegateArgs) to avoid OS argv
  // length limits on large prompts/pins.
  protected readonly promptViaStdin = true
  protected override readonly attachChatShellHook = true

  override async start(opts: StreamSessionStartOpts & { agentLabel?: string }): Promise<string> {
    try {
      if (await sweepLegacyKleronEntry(resolveAgentCwd(opts.cwd))) {
        this.slog('mcp-json-legacy-swept', opts.conversationId)
      }
    } catch (err) {
      this.slog('mcp-json-sweep-failed', opts.conversationId, { error: String(err) })
    }
    return super.start(opts)
  }

  /**
   * Plan mode is native in the agent CLI (`--plan`, read-only without `--force`).
   * Mode changes apply on the next turn's spawn via `PerTurnCliSession.setPermissionMode`.
   */
  protected buildTurnArgs(entry: CursorSessionEntry): string[] {
    const args: string[] = []
    if (entry.resumeId) args.push('--resume', entry.resumeId)
    if (entry.permissionMode === 'plan') {
      // Native Plan mode: read-only planning — never pass `--force`.
      args.push('-p', '--plan', '--trust', '--output-format', 'stream-json')
    } else {
      // No `--sandbox enabled` (chat.cursorSandbox is retired): `--force` voids it
      // silently, and without `--force` print mode rejects every MCP tool call,
      // Kleron's included, even with `--approve-mcps` (agent 2026.11.22, WS11-10).
      args.push('-p', '--force', '--trust', '--output-format', 'stream-json')
    }
    for (const dir of this.siblingDirs(entry)) args.push('--add-dir', dir)
    if (entry.model) args.push('--model', entry.model)
    args.push(...entry.mcpArgs, ...entry.gateArgs)
    return args
  }

  /**
   * `--resume` of an id the CLI doesn't have opens an empty chat under that id,
   * with no error (2026.10.22), so check its chat store first: chats live in
   * `<config>/chats/<md5 of resolved cwd>/<id>/`. A store this can't find says nothing.
   */
  protected hasSession(cwd: string, id: string): boolean | undefined {
    const root = join(cursorConfigDir(), 'chats')
    if (!existsSync(root)) return undefined
    const project = createHash('md5').update(resolve(cwd)).digest('hex')
    return existsSync(join(root, project, id))
  }

  protected resumeIdFrom(obj: Record<string, unknown>): string | undefined {
    return obj.type === 'system' && typeof obj.session_id === 'string' ? obj.session_id : undefined
  }

  /** Attach the MCP plugin (plus any active widget companion MCP servers). */
  protected async onMcpIssued(
    entry: CursorSessionEntry,
    endpoint: KleronMcpEndpoint
  ): Promise<void> {
    const dir = mcpPluginDir()
    ensureMcpPlugin(dir)
    entry.mcpPluginDir = dir
    entry.mcpArgs = [...entry.mcpArgs, '--plugin-dir', dir]

    if (endpoint.widgetServers?.length) {
      const widgetDir = widgetMcpPluginDir(endpoint.sessionToken)
      writeWidgetMcpPlugin(widgetDir, endpoint.widgetServers)
      entry.widgetMcpPluginDir = widgetDir
      entry.widgetMcpServers = endpoint.widgetServers
      entry.mcpArgs = [...entry.mcpArgs, '--plugin-dir', widgetDir]
    }
  }

  /** Put the plugin back if something cleared Kleron's data dir mid-session. */
  protected beforeSpawn(entry: CursorSessionEntry): void {
    if (entry.mcpPluginDir) {
      try {
        ensureMcpPlugin(entry.mcpPluginDir)
      } catch (err) {
        this.slog('mcp-plugin-rewrite-failed', entry.conversationId, { error: String(err) })
      }
    }
    if (entry.widgetMcpPluginDir && entry.widgetMcpServers?.length) {
      try {
        writeWidgetMcpPlugin(entry.widgetMcpPluginDir, entry.widgetMcpServers)
      } catch (err) {
        this.slog('widget-mcp-plugin-rewrite-failed', entry.conversationId, { error: String(err) })
      }
    }
  }

  protected onStop(entry: CursorSessionEntry): void {
    if (entry.widgetMcpPluginDir) {
      const dir = entry.widgetMcpPluginDir
      entry.widgetMcpPluginDir = undefined
      void rm(dir, { recursive: true, force: true }).catch(() => {
        // best-effort cleanup of per-session widget plugin directory
      })
    }
  }
}

export const cursorExecSession = new CursorExecSession()
