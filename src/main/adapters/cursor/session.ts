// CursorExecSession — multi-turn Cursor chat over the `agent` CLI with
// `--resume <sessionId>`. Like Codex, there is NO live process between turns:
// turn 1 spawns `agent -p --force ...` and captures the session_id from the
// system/init event; later turns spawn `agent --resume <sessionId> ...`.
// Session lifecycle, MCP bridge, and idle expiry live in PerTurnCliSession.
//
// MCP attachment is via the workspace's `.cursor/mcp.json` — the one Kleron
// integration that writes into the user's project. The agent CLI only reads
// MCP servers from there or `~/.cursor/mcp.json` (CURSOR_CONFIG_DIR does not
// carry it; a HOME override would break the agent's own shell commands), so
// the `kleron` entry is merged in (other servers preserved), auto-approved via
// `--approve-mcps`, and removed on stop.
//
// One fixed `kleron` key, deliberately: Cursor connects to EVERY server in the
// file, so per-session keys would wire two chats in one folder to each other's
// bridges. Instead each session owns the entry by its URL: it re-asserts its
// URL before every turn's spawn (the CLI re-reads the file per turn) and only
// removes the entry while it is still its own.

import { writeFile, readFile, rm, mkdir } from 'fs/promises'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { createHash } from 'crypto'
import { homedir } from 'os'
import { join, resolve } from 'path'
import type { KleronMcpEndpoint } from '../../../shared/adapters/types'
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

interface McpJsonFile {
  mcpServers?: Record<string, unknown>
  [key: string]: unknown
}

async function readMcpJson(path: string): Promise<McpJsonFile> {
  try {
    const raw = await readFile(path, 'utf-8')
    return JSON.parse(raw) as McpJsonFile
  } catch {
    return {}
  }
}

function kleronUrl(file: McpJsonFile): string | undefined {
  const entry = file.mcpServers?.kleron as { url?: unknown } | undefined
  return typeof entry?.url === 'string' ? entry.url : undefined
}

/**
 * Point the `kleron` entry at `url` if another session took it over. Sync: it
 * runs just before a turn's spawn, inside `sendUser`'s in-flight guard.
 */
function assertKleronInMcpJson(path: string, url: string): void {
  let file: McpJsonFile = {}
  try {
    file = JSON.parse(readFileSync(path, 'utf-8')) as McpJsonFile
  } catch {
    file = {}
  }
  if (kleronUrl(file) === url) return
  file.mcpServers = { ...file.mcpServers, kleron: { url } }
  writeFileSync(path, JSON.stringify(file, null, 2), 'utf-8')
}

/** Remove the `kleron` entry only while it still points at this session's `url`. */
async function removeKleronFromMcpJson(path: string, url: string): Promise<void> {
  const existing = await readMcpJson(path)
  if (!existing.mcpServers || kleronUrl(existing) !== url) return
  delete existing.mcpServers.kleron
  if (Object.keys(existing.mcpServers).length === 0) delete existing.mcpServers
  if (Object.keys(existing).length === 0) {
    await rm(path, { force: true })
    return
  }
  await writeFile(path, JSON.stringify(existing, null, 2), 'utf-8')
}

interface CursorSessionEntry extends PerTurnSessionEntry {
  /** Path to the .cursor/mcp.json written for this session. */
  mcpJsonPath?: string
  /** This session's bridge URL — its claim on the `kleron` entry. */
  mcpUrl?: string
}

export class CursorExecSession extends PerTurnCliSession<CursorSessionEntry> {
  protected readonly logTag = 'CursorExecSession'
  protected readonly brand = 'cursor'
  protected readonly defaultLabel = 'Cursor'
  // Windows installs `agent.cmd`, which resolveSpawnTarget handles.
  protected readonly command = 'agent'
  protected readonly promptViaStdin = false
  protected readonly resumeIdProbe = '"session_id"'

  /**
   * Plan mode is native in the agent CLI (`--plan`), but there's no live
   * control channel to switch modes mid-session; the renderer holds the mode.
   */
  protected buildTurnArgs(entry: CursorSessionEntry, prompt: string): string[] {
    const args: string[] = []
    if (entry.resumeId) args.push('--resume', entry.resumeId)
    args.push('-p', '--force', '--trust', '--output-format', 'stream-json')
    if (entry.model) args.push('--model', entry.model)
    args.push(...entry.mcpArgs, ...entry.gateArgs)
    args.push(prompt)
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

  /** Merge the kleron entry into .cursor/mcp.json, preserving existing servers. */
  protected async onMcpIssued(
    entry: CursorSessionEntry,
    endpoint: KleronMcpEndpoint
  ): Promise<void> {
    const cursorDir = join(entry.cwd, '.cursor')
    await mkdir(cursorDir, { recursive: true })
    const mcpJsonPath = join(cursorDir, 'mcp.json')
    const existing = await readMcpJson(mcpJsonPath)
    existing.mcpServers = existing.mcpServers ?? {}
    existing.mcpServers.kleron = { url: endpoint.url }
    await writeFile(mcpJsonPath, JSON.stringify(existing, null, 2), 'utf-8')
    entry.mcpJsonPath = mcpJsonPath
    entry.mcpUrl = endpoint.url
    this.slog('mcp-json-merged', entry.conversationId, { path: mcpJsonPath })
  }

  protected beforeSpawn(entry: CursorSessionEntry): void {
    if (!entry.mcpJsonPath || !entry.mcpUrl) return
    try {
      assertKleronInMcpJson(entry.mcpJsonPath, entry.mcpUrl)
    } catch (err) {
      this.slog('mcp-json-reassert-failed', entry.conversationId, { error: String(err) })
    }
  }

  /** Best-effort removal of our kleron entry from .cursor/mcp.json. */
  protected onStop(entry: CursorSessionEntry): void {
    if (entry.mcpJsonPath && entry.mcpUrl) {
      removeKleronFromMcpJson(entry.mcpJsonPath, entry.mcpUrl).catch(() => {})
    }
  }
}

export const cursorExecSession = new CursorExecSession()
