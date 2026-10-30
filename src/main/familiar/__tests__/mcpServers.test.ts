import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { knownMcpServers } from '../mcpServers'
import { openStore, seedAccess } from './storeHarness'

const dirs: string[] = []

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

describe('knownMcpServers (§6, amended 2026-10-30)', () => {
  it("reads server names from the project's and the agents' configs, plus seen ones", () => {
    const root = tmp('familiar-mcp-root-')
    const home = tmp('familiar-mcp-home-')
    write(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { 'nuxt-ui-remote': {} } }))
    write(path.join(root, '.cursor/mcp.json'), JSON.stringify({ mcpServers: { linear: {} } }))
    write(
      path.join(home, '.claude.json'),
      JSON.stringify({
        mcpServers: { github: { env: { TOKEN: 'x' } }, kleron: {} },
        projects: { [root]: { mcpServers: { context7: {} } }, '/other': { mcpServers: { x: {} } } }
      })
    )
    write(
      path.join(home, '.codex/config.toml'),
      '[mcp_servers.sentry]\ncommand = "x"\n[mcp_servers."my docs"]\n'
    )
    write(path.join(home, '.kiro/settings/mcp.json'), '{ not json')
    expect(knownMcpServers(root, ['figma', 'claude_ai_Gmail', 'linear'], home)).toEqual([
      'context7',
      'figma',
      'github',
      'linear',
      'my docs',
      'nuxt-ui-remote',
      'sentry'
    ])
    expect(knownMcpServers(null, [], home)).toEqual(['github', 'my docs', 'sentry'])
  })

  it("lists servers an access's runs called or asked about", () => {
    const { store } = openStore()
    seedAccess(store, {
      id: 'mA',
      name: 'A',
      kind: 'project',
      projectRoot: '/projA',
      status: 'active',
      allowance: { runsPerDay: 0, runTimeoutMinutes: 0, dailyCapUsd: 0 },
      agent: null,
      routingProfile: null,
      tierOverrides: {},
      channels: ['desktop'],
      checks: [],
      approvedAt: 1,
      createdAt: 1,
      updatedAt: 1
    })
    store.insertRun({
      id: 'r1',
      accessId: 'mA',
      trigger: 'goal',
      goalRef: null,
      state: 'done',
      worktree: null,
      recovery: null,
      costUsd: 0,
      summary: null,
      createdAt: 1,
      startedAt: 1,
      finishedAt: 2
    })
    store.appendRunEvent('r1', { kind: 'tool', name: 'mcp__nuxt-ui-remote__get-component' }, 1)
    store.insertApproval({
      id: 'a1',
      runId: 'r1',
      action: 'unknown',
      brand: 'claude',
      tool: 'mcp__linear__create_issue',
      summary: 'x',
      grant: {
        kind: 'payload',
        action: 'unknown',
        tool: 'mcp__linear__create_issue',
        payloadHash: 'h'
      },
      payload: {},
      payloadHash: 'h',
      status: 'pending',
      createdAt: 1,
      decidedAt: null,
      deliveries: []
    })
    expect(store.seenMcpServers('mA').sort()).toEqual(['linear', 'nuxt-ui-remote'])
    expect(store.seenMcpServers('mB')).toEqual([])
  })
})
