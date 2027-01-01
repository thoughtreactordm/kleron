import { describe, expect, it } from 'vitest'
import { ADAPTERS, getAdapter, hasNoCliTransport, isHttpAgenticBrand } from '../index'
import type { AgentBrand, KleronMcpEndpoint } from '../types'
import { BRAND_CAPABILITY, type CapabilityId } from '../../capabilities'
import { CURSOR_MCP_PLUGIN_FILES, CURSOR_MCP_URL_ENV } from '../cursor'

const ENDPOINT: KleronMcpEndpoint = {
  url: 'http://127.0.0.1:43210/mcp/tok-abc',
  port: 43210,
  sessionToken: 'tok-abc',
  bearerToken: 'tok-abc',
  headerAuthUrl: 'http://127.0.0.1:43210/mcp'
}

describe('adapter registry', () => {
  it('covers every brand and round-trips through getAdapter', () => {
    const brands: AgentBrand[] = [
      'claude',
      'openai',
      'cursor',
      'ollama',
      'openrouter',
      'vercel-gateway',
      'kimi',
      'antigravity',
      'kiro',
      'muse'
    ]
    expect(new Set(brands)).toEqual(new Set(Object.keys(ADAPTERS)))
    for (const brand of brands) {
      expect(getAdapter(brand)).toBe(ADAPTERS[brand])
      expect(ADAPTERS[brand].brand).toBe(brand)
    }
  })

  it('keeps capabilityId aligned with BRAND_CAPABILITY', () => {
    for (const adapter of Object.values(ADAPTERS)) {
      // HTTP-agentic brands are model-gated, not CLI-gated (BRAND_CAPABILITY
      // omits them).
      if (isHttpAgenticBrand(adapter.brand)) {
        expect(adapter.capabilityId).toBeUndefined()
        continue
      }
      const capabilityMap: Partial<Record<AgentBrand, CapabilityId>> = BRAND_CAPABILITY
      expect(adapter.capabilityId).toBe(capabilityMap[adapter.brand])
    }
  })

  it('declares a marker grammar exactly when usesMarkerFallback is set', () => {
    for (const adapter of Object.values(ADAPTERS)) {
      expect(!!adapter.markerGrammar).toBe(adapter.capabilities.usesMarkerFallback)
    }
  })

  it('declares sessionResume and liveSteer parity for Codex and Vercel AI Gateway', () => {
    expect(ADAPTERS.openai.capabilities).toMatchObject({
      sessionResume: true,
      liveSteer: true
    })
    expect(ADAPTERS['vercel-gateway'].capabilities).toMatchObject({
      sessionResume: true,
      liveSteer: true,
      steerBetweenTools: true
    })
  })

  it('enables resumeAcrossModels only for live-verified CLI/ACP brands', () => {
    expect(ADAPTERS.claude.capabilities.resumeAcrossModels).toBe(true)
    expect(ADAPTERS.openai.capabilities.resumeAcrossModels).toBe(true)
    expect(ADAPTERS.antigravity.capabilities.resumeAcrossModels).toBe(true)
    expect(ADAPTERS.kiro.capabilities.resumeAcrossModels).toBeFalsy()
    expect(ADAPTERS.cursor.capabilities.resumeAcrossModels).toBeFalsy()
  })
})

describe('claude injection recipe', () => {
  it('builds inline --mcp-config JSON for argv-array spawns', () => {
    const args = ADAPTERS.claude.mcpInjection.buildArgs(ENDPOINT)
    expect(args[0]).toBe('--mcp-config')
    expect(JSON.parse(args[1])).toEqual({
      mcpServers: { kleron: { type: 'http', url: ENDPOINT.url } }
    })
  })

  it('prefers the temp config file when provided (shell-quoted spawns)', () => {
    const args = ADAPTERS.claude.mcpInjection.buildArgs({
      ...ENDPOINT,
      configFilePath: '/tmp/kleron-mcp.json'
    })
    expect(args).toEqual(['--mcp-config', '/tmp/kleron-mcp.json'])
  })
})

describe('codex injection recipe', () => {
  it('builds -c TOML overrides with quoted string values', () => {
    const args = ADAPTERS.openai.mcpInjection.buildArgs(ENDPOINT)
    expect(args).toEqual([
      '-c',
      `mcp_servers.kleron.url="${ENDPOINT.headerAuthUrl}"`,
      '-c',
      'mcp_servers.kleron.bearer_token_env_var="KLERON_MCP_TOKEN"',
      '-c',
      'mcp_servers.kleron.tool_timeout_sec=14400'
    ])
  })

  it('keeps the session token off argv (it rides in env only)', () => {
    const argv = ADAPTERS.openai.mcpInjection.buildArgs(ENDPOINT).join(' ')
    expect(argv).not.toContain(ENDPOINT.sessionToken)
  })

  it('exports the bearer token via env', () => {
    expect(ADAPTERS.openai.mcpInjection.buildEnv?.(ENDPOINT)).toEqual({
      KLERON_MCP_TOKEN: ENDPOINT.bearerToken
    })
  })
})

describe('cursor injection recipe', () => {
  it('attaches MCP via a Kleron plugin whose URL comes from the spawn env (WS38-3)', () => {
    expect(ADAPTERS.cursor.mcpInjection.kind).toBe('cursor-mcp-plugin')
    // The session adds `--plugin-dir`; the endpoint itself never reaches argv or a file.
    expect(ADAPTERS.cursor.mcpInjection.buildArgs(ENDPOINT)).toEqual(['--approve-mcps'])
    expect(ADAPTERS.cursor.mcpInjection.buildEnv?.(ENDPOINT)).toEqual({
      [CURSOR_MCP_URL_ENV]: ENDPOINT.url
    })
    const files = Object.values(CURSOR_MCP_PLUGIN_FILES).join('\n')
    expect(files).not.toContain(ENDPOINT.sessionToken)
    expect(JSON.parse(CURSOR_MCP_PLUGIN_FILES['mcp.json'])).toEqual({
      mcpServers: { kleron: { url: '${env:KLERON_MCP_URL}' } }
    })
  })
})

describe('brands without MCP attachment', () => {
  it('return empty injection args', () => {
    for (const brand of ['ollama', 'openrouter', 'vercel-gateway', 'kimi'] as const) {
      expect(ADAPTERS[brand].mcpInjection.kind).toBe('none')
      expect(ADAPTERS[brand].mcpInjection.buildArgs(ENDPOINT)).toEqual([])
    }
  })
})

describe('kiro adapter', () => {
  const kiro = ADAPTERS.kiro

  it('is CLI-gated by cli.kiro and never a one-shot terminal spawn', () => {
    expect(kiro.capabilityId).toBe('cli.kiro')
    expect(BRAND_CAPABILITY.kiro).toBe('cli.kiro')
    expect(hasNoCliTransport('kiro')).toBe(true)
    expect(isHttpAgenticBrand('kiro')).toBe(false)
  })

  it('attaches MCP over ACP session/new, not spawn argv', () => {
    expect(kiro.capabilities.mcp).toBe('streamable-http')
    expect(kiro.mcpInjection.kind).toBe('none')
    expect(kiro.mcpInjection.buildArgs(ENDPOINT)).toEqual([])
  })

  it('gates shell in-process (client-vended terminal/create)', () => {
    expect(kiro.shellGate.wire).toBe('in-process')
  })

  it('declares the ACP stream-session shape', () => {
    expect(kiro.parser).toBe('none')
    expect(kiro.capabilities).toMatchObject({
      multiTurn: 'stream-session',
      taskSource: 'mcp',
      nativeInteractionTools: false,
      usesMarkerFallback: false,
      permissionModes: ['default', 'auto', 'plan']
    })
  })
})

describe('muse adapter', () => {
  const muse = ADAPTERS.muse

  it('is CLI-gated by cli.muse and never a one-shot terminal spawn', () => {
    expect(muse.capabilityId).toBe('cli.muse')
    expect(BRAND_CAPABILITY.muse).toBe('cli.muse')
    expect(hasNoCliTransport('muse')).toBe(true)
    expect(isHttpAgenticBrand('muse')).toBe(false)
  })

  it('reports mcp: streamable-http (Muse 1.5.4+ dials declared MCP in trusted folders) and uses no spawn-argv injection', () => {
    expect(muse.capabilities.mcp).toBe('streamable-http')
    expect(muse.mcpInjection.kind).toBe('none')
    expect(muse.mcpInjection.buildArgs(ENDPOINT)).toEqual([])
  })

  it('gates shell in-process (Muse runs its own tools)', () => {
    expect(muse.shellGate.wire).toBe('in-process')
  })

  it('declares the ACP stream-session shape with emulated plan', () => {
    expect(muse.parser).toBe('none')
    expect(muse.capabilities).toMatchObject({
      multiTurn: 'stream-session',
      planFlow: 'emulated',
      taskSource: 'none',
      nativeInteractionTools: false,
      usesMarkerFallback: false,
      permissionModes: ['default', 'auto', 'plan'],
      sessionResume: true,
      liveSteer: true,
      mcp: 'streamable-http'
    })
  })
})
