// familiar/mcpServers.ts — MCP server names Kleron knows for a project, for
// the Project access form's "Trusted MCP servers" picker (spec-familiar §6,
// amended 2026-10-30): the project's own configs, the agents' user configs,
// and servers its runs already called. Names only; nothing else in those
// files is read out. Electron-free.

import fs from 'fs'
import os from 'os'
import path from 'path'
import { trustableMcpServer } from '../../shared/familiar/tiers'

/** JSON configs with an `mcpServers` object, relative to the project or home. */
const PROJECT_JSON = ['.mcp.json', '.cursor/mcp.json', '.kiro/settings/mcp.json']
const HOME_JSON = ['.cursor/mcp.json', '.kiro/settings/mcp.json']

function readJson(file: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    // the agent's MCP config is optional: missing or malformed JSON names no servers
    return null
  }
}

function serverKeys(config: unknown): string[] {
  const servers = (config as { mcpServers?: unknown } | null)?.mcpServers
  return servers && typeof servers === 'object' ? Object.keys(servers) : []
}

/** Codex's `[mcp_servers.<name>]` tables. */
function codexServers(home: string): string[] {
  try {
    const toml = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8')
    return [...toml.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|([\w-]+))\]/gm)].map(
      (m) => m[1] ?? m[2]
    )
  } catch {
    // no Codex config on this machine (or unreadable): it just names no servers
    return []
  }
}

/**
 * Server names from the project's and the agents' MCP configs, plus `seen`,
 * sorted, once each. Kleron's own server and claude.ai connectors are left
 * out: a project access can't trust them.
 */
export function knownMcpServers(
  projectRoot: string | null,
  seen: readonly string[] = [],
  home = os.homedir()
): string[] {
  const names: string[] = [...seen]
  if (projectRoot) {
    for (const rel of PROJECT_JSON) names.push(...serverKeys(readJson(path.join(projectRoot, rel))))
  }
  for (const rel of HOME_JSON) names.push(...serverKeys(readJson(path.join(home, rel))))
  const claude = readJson(path.join(home, '.claude.json'))
  names.push(...serverKeys(claude))
  const projects = claude?.projects as Record<string, unknown> | undefined
  if (projectRoot && projects && typeof projects === 'object') {
    names.push(...serverKeys(projects[path.resolve(projectRoot)]))
  }
  names.push(...codexServers(home))
  const trustable = names.filter((n) => trustableMcpServer(`mcp__${n}__x`) !== null)
  return [...new Set(trustable)].sort((a, b) => a.localeCompare(b))
}
