// The normalized shell gate: every brand's pre-shell check must reduce to the
// same decision. Covers the per-wire codecs (payload shapes captured from live
// Claude 2.1.280 / Codex 0.153.2 / Cursor 2026.09.23 hooks), the adapter
// recipes that register them, and the generated hook script end to end.

import { spawn } from 'child_process'
import { createServer, type Server } from 'http'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAdapter } from '../../../../shared/adapters'
import type { GateHookWire } from '../../../../shared/adapters/types'
import { DELEGATE_BRANDS } from '../delegateId'
import {
  adapterBrandOf,
  agyChatHookAnswer,
  answerShellCheckHook,
  answerShellHook,
  gateShellCommand,
  SHELL_GATE_FAIL_OPEN_ENV,
  SHELL_GATE_URL_ENV,
  shellHookCommand,
  shellHookPass,
  shellHookRefusal,
  shellHookScriptSource,
  windowsElectronCmdWrapper,
  type ShellGateContext,
  type ShellHookWire
} from '../shellGate'

const root = process.platform === 'win32' ? 'C:\\proj' : '/proj'
const ctx: ShellGateContext = { brand: 'claude', root, allowlist: ['npm run lint'] }

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

/** Live payload shapes, trimmed to the fields that matter. */
const claudeBash = (command: string): unknown => ({
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command, description: 'x' },
  cwd: root
})
const cursorShell = (command: string): unknown => ({
  hook_event_name: 'beforeShellExecution',
  command,
  cwd: '',
  sandbox: true,
  workspace_roots: [root]
})

describe('every delegate brand declares a shell gate', () => {
  it.each(DELEGATE_BRANDS)('%s resolves to an adapter with a shellGate', (brand) => {
    const agent = adapterBrandOf(brand)
    expect(agent).toBeDefined()
    expect(getAdapter(agent!).shellGate.wire).toBeDefined()
  })

  it('maps codex to the openai adapter', () => {
    expect(adapterBrandOf('codex')).toBe('openai')
  })

  it.each([
    ['claude', 'pretooluse-hook'],
    ['codex', 'pretooluse-hook'],
    ['cursor', 'before-shell-hook'],
    ['ollama', 'in-process'],
    ['openrouter', 'in-process'],
    ['antigravity', 'in-process'],
    ['kiro', 'in-process'],
    ['vercel-gateway', 'in-process']
  ] as const)('%s uses the %s wire', (brand, wire) => {
    expect(getAdapter(adapterBrandOf(brand)!).shellGate.wire).toBe(wire)
  })
})

describe('gateShellCommand', () => {
  it('refuses a working directory outside the root before looking at the command', () => {
    const decision = gateShellCommand({ command: 'npm run lint', cwd: '../elsewhere' }, ctx)
    expect(decision).toEqual({ allow: false, reason: expect.stringMatching(/outside the project/) })
  })

  it('decides the command with the context allowlist', () => {
    expect(gateShellCommand({ command: 'npm run lint', cwd: root }, ctx)).toEqual({ allow: true })
    expect(gateShellCommand({ command: 'git status' }, ctx).allow).toBe(false)
  })
})

describe('pretooluse-hook codec (Claude, Codex)', () => {
  const answer = (payload: unknown): string => answerShellHook('pretooluse-hook', payload, ctx)

  it('is silent on an allowed command, leaving the CLI its own permission checks', () => {
    expect(answer(claudeBash('npm run lint'))).toBe('')
  })

  it('denies a refused command with the policy reason', () => {
    const out = JSON.parse(answer(claudeBash('npm run lint && git push')))
    expect(out.hookSpecificOutput).toMatchObject({
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny'
    })
    expect(out.hookSpecificOutput.permissionDecisionReason).toMatch(/not allowed/)
  })

  it('passes a non-shell tool even when it carries a command field (Codex apply_patch)', () => {
    expect(answer({ tool_name: 'apply_patch', tool_input: { command: 'git push' } })).toBe('')
  })

  it("gates Claude's Windows PowerShell tool like Bash", () => {
    const powershell = (command: string, cwd = root): unknown => ({
      hook_event_name: 'PreToolUse',
      tool_name: 'PowerShell',
      tool_input: { command },
      cwd
    })
    const out = JSON.parse(answer(powershell('git.exe status')))
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny')
    expect(out.hookSpecificOutput.permissionDecisionReason).toMatch(/never available/)
    expect(answer(powershell('npm run lint'))).toBe('')

    // An allowlisted command still may not run from outside the project.
    const outside = JSON.parse(answer(powershell('npm run lint', join(root, '..', 'elsewhere'))))
    expect(outside.hookSpecificOutput.permissionDecision).toBe('deny')
    expect(outside.hookSpecificOutput.permissionDecisionReason).toMatch(/outside the project/)
  })

  it('fails closed on a Bash call with no readable command', () => {
    const out = JSON.parse(answer({ tool_name: 'Bash', tool_input: {} }))
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny')
  })
})

describe('before-shell-hook codec (Cursor)', () => {
  const answer = (payload: unknown): string => answerShellHook('before-shell-hook', payload, ctx)

  it('allows an allowlisted command, taking cwd from workspace_roots when empty', () => {
    expect(JSON.parse(answer(cursorShell('npm run lint')))).toEqual({ permission: 'allow' })
  })

  it('denies a refused command to both the user and the agent', () => {
    const out = JSON.parse(answer(cursorShell('rm -rf src')))
    expect(out.permission).toBe('deny')
    expect(out.agent_message).toMatch(/never available/)
    expect(out.user_message).toBe(out.agent_message)
  })

  it('fails closed with no command', () => {
    expect(JSON.parse(answer({ command: '' })).permission).toBe('deny')
  })
})

describe('answerShellCheckHook (fail-open C7)', () => {
  const check = (cmd: string): string | null =>
    cmd === 'npm run lint' ? 'Use kleron_run_checks instead.' : null

  it('denies blocked commands and allows unbound/narrowed/unreadable calls on pretooluse-hook', () => {
    const blocked = JSON.parse(
      answerShellCheckHook('pretooluse-hook', claudeBash('npm run lint'), check)
    )
    expect(blocked.hookSpecificOutput).toEqual({
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'Use kleron_run_checks instead.'
    })
    expect(
      answerShellCheckHook('pretooluse-hook', claudeBash('npx vitest run a.test.ts'), check)
    ).toBe('')
    expect(
      answerShellCheckHook(
        'pretooluse-hook',
        { tool_name: 'PowerShell', tool_input: { command: 'npm run lint' } },
        check
      )
    ).toContain('Use kleron_run_checks instead.')
    // Unreadable or non-shell payloads fail open (silence).
    expect(
      answerShellCheckHook('pretooluse-hook', { tool_name: 'Bash', tool_input: {} }, check)
    ).toBe('')
    expect(
      answerShellCheckHook(
        'pretooluse-hook',
        { tool_name: 'Read', tool_input: { path: 'a.ts' } },
        check
      )
    ).toBe('')
  })

  it('denies blocked commands and fails open on unreadable payloads for before-shell-hook', () => {
    const blocked = JSON.parse(
      answerShellCheckHook('before-shell-hook', cursorShell('npm run lint'), check)
    )
    expect(blocked).toEqual({
      permission: 'deny',
      user_message: 'Use kleron_run_checks instead.',
      agent_message: 'Use kleron_run_checks instead.'
    })
    expect(
      JSON.parse(answerShellCheckHook('before-shell-hook', cursorShell('git status'), check))
    ).toEqual({ permission: 'allow' })
    expect(JSON.parse(answerShellCheckHook('before-shell-hook', { command: '' }, check))).toEqual({
      permission: 'allow'
    })
  })
})

describe('windowsElectronCmdWrapper', () => {
  it('re-sets ELECTRON_RUN_AS_NODE=1 and escapes percent signs in paths', () => {
    const bat = windowsElectronCmdWrapper(
      'C:\\Program Files\\Kleron\\Kleron.exe',
      'C:\\tmp\\100%\\shell-gate.cjs'
    )
    expect(bat).toContain('set "ELECTRON_RUN_AS_NODE=1"')
    expect(bat).toContain(
      '"C:\\Program Files\\Kleron\\Kleron.exe" "C:\\tmp\\100%%\\shell-gate.cjs" %*'
    )
  })
})

describe('shellHookCommand', () => {
  it('sets ELECTRON_RUN_AS_NODE on the exec so a stripped shell cannot launch the GUI app', () => {
    const command = shellHookCommand(
      '/Applications/Kleron.app/Contents/MacOS/Kleron',
      '/Users/a/Library/Application Support/kleron/delegate-gate/shell-gate.cjs',
      'before-shell-hook'
    )
    if (process.platform === 'win32') {
      expect(command).toBe(
        '"/Applications/Kleron.app/Contents/MacOS/Kleron" "/Users/a/Library/Application Support/kleron/delegate-gate/shell-gate.cjs" before-shell-hook'
      )
      return
    }
    expect(command).toBe(
      '/usr/bin/env ELECTRON_RUN_AS_NODE=1 "/Applications/Kleron.app/Contents/MacOS/Kleron" "/Users/a/Library/Application Support/kleron/delegate-gate/shell-gate.cjs" before-shell-hook'
    )
  })
})

describe('adapter recipes', () => {
  const command = (wire: GateHookWire): string => `"/opt/Kleron" "/tmp/g/shell-gate.cjs" ${wire}`
  const hook = { command, hookDir: '/tmp/g', scope: 'shell' as const }
  const tools = { ...hook, scope: 'tools' as const }

  it('claude registers a Bash and PowerShell PreToolUse hook through --settings', () => {
    const args = getAdapter('claude').shellGate.buildArgs!(hook)
    expect(args[0]).toBe('--settings')
    expect(JSON.parse(args[1]).hooks.PreToolUse[0]).toEqual({
      matcher: 'Bash|PowerShell',
      hooks: [{ type: 'command', command: command('pretooluse-hook'), timeout: 30 }]
    })
  })

  it('claude matches every tool for a Familiar run', () => {
    const args = getAdapter('claude').shellGate.buildArgs!(tools)
    expect(JSON.parse(args[1]).hooks.PreToolUse[0].matcher).toBe('*')
  })

  it('codex bypasses hook trust and passes the command as an escaped TOML string', () => {
    const args = getAdapter('openai').shellGate.buildArgs!(hook)
    expect(args).toContain('--dangerously-bypass-hook-trust')
    const expectedCmd =
      process.platform === 'win32'
        ? `& \\"/opt/Kleron\\" \\"/tmp/g/shell-gate.cjs\\" pretooluse-hook`
        : `\\"/opt/Kleron\\" \\"/tmp/g/shell-gate.cjs\\" pretooluse-hook`
    expect(args.at(-1)).toBe(
      `hooks.PreToolUse=[{matcher="Bash",hooks=[{type="command",command="${expectedCmd}",timeout=30}]}]`
    )
    expect(getAdapter('openai').shellGate.buildArgs!(tools).at(-1)).toMatch(
      /^hooks\.PreToolUse=\[\{matcher="\*",/
    )
  })

  it('cursor loads a local plugin whose hooks.json runs the command', () => {
    const recipe = getAdapter('cursor').shellGate
    expect(recipe.buildArgs!(hook)).toEqual(['--plugin-dir', '/tmp/g'])
    const files = recipe.buildFiles!(hook)
    expect(JSON.parse(files['.cursor-plugin/plugin.json']).name).toBe('kleron-shell-gate')
    expect(JSON.parse(files['hooks/hooks.json'])).toEqual({
      version: 1,
      hooks: {
        beforeShellExecution: [{ command: command('before-shell-hook'), timeout: 30 }]
      }
    })
  })

  it('antigravity gates its delegate shell in-process and a gated run through .agents/hooks.json', () => {
    const recipe = getAdapter('antigravity').shellGate
    expect(recipe.wire).toBe('in-process')
    expect(recipe.toolWire).toBe('agy-pretooluse-hook')
    expect(recipe.buildArgs).toBeUndefined()
    const files = recipe.buildWorkspaceFiles!(tools)
    expect(Object.keys(files)).toEqual(['.agents/hooks.json'])
    expect(JSON.parse(files['.agents/hooks.json'])).toEqual({
      'kleron-gate': {
        PreToolUse: [
          {
            matcher: '*',
            hooks: [{ type: 'command', command: command('agy-pretooluse-hook'), timeout: 30 }]
          }
        ]
      }
    })
  })

  it('cursor adds preToolUse and beforeMCPExecution for a Familiar run', () => {
    const files = getAdapter('cursor').shellGate.buildFiles!(tools)
    expect(JSON.parse(files['hooks/hooks.json']).hooks).toEqual({
      preToolUse: [{ command: command('cursor-pre-tool-hook'), timeout: 30 }],
      beforeMCPExecution: [{ command: command('before-mcp-hook'), timeout: 30 }],
      beforeShellExecution: [{ command: command('before-shell-hook'), timeout: 30 }]
    })
  })
})

describe('the generated hook script', () => {
  let server: Server
  let url = ''
  const scriptPath = join(mkdtempSync(join(tmpdir(), 'kleron-gate-')), 'shell-gate.cjs')

  beforeAll(async () => {
    writeFileSync(scriptPath, shellHookScriptSource())
    server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        if (req.url === '/error-500') {
          res.statusCode = 500
          res.end('boom')
          return
        }
        const wire = req.url!.slice(1) as ShellHookWire
        res.end(answerShellHook(wire, JSON.parse(Buffer.concat(chunks).toString()), ctx))
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const address = server.address()
    url = typeof address === 'object' && address ? `http://127.0.0.1:${address.port}` : ''
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  /** Run the hook command through a shell, as the CLIs do. */
  function runHook(
    wire: GateHookWire,
    payload: unknown,
    gateUrl?: string,
    extraEnv?: Record<string, string>
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const env = { ...process.env, ...extraEnv }
      // Cursor's shell drops this before the hook runs. The command has to
      // set it itself; inheriting it from the parent is not the contract.
      delete env.ELECTRON_RUN_AS_NODE
      if (gateUrl) env[SHELL_GATE_URL_ENV] = gateUrl
      else delete env[SHELL_GATE_URL_ENV]
      const child = spawn(shellHookCommand(process.execPath, scriptPath, wire), {
        shell: true,
        env
      })
      let out = ''
      child.stdout.on('data', (c: Buffer) => (out += c.toString()))
      child.on('error', reject)
      child.on('close', () => resolve(out))
      child.stdin.end(JSON.stringify(payload))
    })
  }

  it("still receives Cursor's heredoc payload when the shell has unset ELECTRON_RUN_AS_NODE", async () => {
    if (process.platform === 'win32') return
    const payload = cursorShell('npm run lint')
    const command =
      `${shellHookCommand(process.execPath, scriptPath, 'before-shell-hook')} <<'CURSOR_HOOK_EOF'\n` +
      `${JSON.stringify(payload)}\n` +
      `CURSOR_HOOK_EOF`
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      [SHELL_GATE_URL_ENV]: `${url}/before-shell-hook`
    }
    delete env.ELECTRON_RUN_AS_NODE
    const out = await new Promise<string>((resolve, reject) => {
      const child = spawn(command, { shell: true, env })
      let stdout = ''
      child.stdout.on('data', (c: Buffer) => (stdout += c.toString()))
      child.on('error', reject)
      child.on('close', () => resolve(stdout))
    })
    expect(out).toBe(JSON.stringify({ permission: 'allow' }))
  })

  it('relays the payload to the gate and prints its answer', async () => {
    const out = await runHook('pretooluse-hook', claudeBash('git push'), `${url}/pretooluse-hook`)
    expect(JSON.parse(out).hookSpecificOutput.permissionDecision).toBe('deny')
    expect(
      await runHook('before-shell-hook', cursorShell('npm run lint'), `${url}/before-shell-hook`)
    ).toBe(JSON.stringify({ permission: 'allow' }))
  })

  it.each(['pretooluse-hook', 'before-shell-hook'] as const)(
    'fails closed for %s with no gate URL (the preflight contract)',
    async (wire) => {
      expect(await runHook(wire, claudeBash('npm run lint'))).toBe(shellHookRefusal(wire))
    }
  )

  it('fails closed when the gate is unreachable', async () => {
    const out = await runHook('pretooluse-hook', claudeBash('npm run lint'), 'http://127.0.0.1:9/x')
    expect(out).toBe(shellHookRefusal('pretooluse-hook'))
  })

  it.each(['pretooluse-hook', 'before-shell-hook', 'agy-pretooluse-hook'] as const)(
    'fails open for %s when KLERON_SHELL_GATE_FAIL_OPEN=1 and gate is unreachable, missing, or 500',
    async (wire) => {
      const failOpen = { [SHELL_GATE_FAIL_OPEN_ENV]: '1' }
      const expected = shellHookPass(wire)
      expect(await runHook(wire, claudeBash('npm run lint'), undefined, failOpen)).toBe(expected)
      expect(
        await runHook(wire, claudeBash('npm run lint'), 'http://127.0.0.1:9/x', failOpen)
      ).toBe(expected)
      expect(await runHook(wire, claudeBash('npm run lint'), `${url}/error-500`, failOpen)).toBe(
        expected
      )
    }
  )
})

describe('agyChatHookAnswer (WS40-11, C7)', () => {
  const call = (name: string, args: Record<string, unknown> = {}): unknown => ({
    toolCall: { id: 't1', name, args }
  })
  const FORCE = '{"decision":"force_ask"}'
  const PASS = '{"decision":"ask"}'

  it('forces an ask for every write in default mode, and an unknown mode counts as default', () => {
    for (const mode of ['default', undefined]) {
      expect(agyChatHookAnswer(call('write_file'), mode)).toBe(FORCE)
      expect(agyChatHookAnswer(call('edit_file'), mode)).toBe(FORCE)
    }
  })

  it("defers everything else, and every call in another mode, to agy's own policy", () => {
    expect(agyChatHookAnswer(call('run_command'), 'default')).toBe(PASS)
    expect(agyChatHookAnswer(call('read_file'), 'default')).toBe(PASS)
    expect(agyChatHookAnswer(call('mcp_kleron_x'), 'default')).toBe(PASS)
    expect(agyChatHookAnswer({}, 'default')).toBe(PASS)
    for (const mode of ['accept-edits', 'auto', 'plan']) {
      expect(agyChatHookAnswer(call('write_file'), mode)).toBe(PASS)
    }
  })

  it('blocks configured checks on run_command before the mode !== default early return and tracks binding dynamically', () => {
    let bound = false
    const checkShell = (cmd: string): string | null =>
      bound && cmd === 'npm run lint'
        ? 'Refused: "lint" is a configured check. Call kleron_run_checks or kleron_task_in_review.'
        : null

    const runLint = call('run_command', { CommandLine: 'npm run lint' })
    const runTargeted = call('run_command', { CommandLine: 'npx vitest run src/foo.test.ts' })

    // Unbound → allowed across every mode
    for (const mode of ['default', 'auto', 'accept-edits', 'plan']) {
      expect(agyChatHookAnswer(runLint, mode, checkShell)).toBe(PASS)
    }

    // Gains a card mid-session → denied across EVERY mode (including auto/accept-edits/plan)
    bound = true
    for (const mode of ['default', 'auto', 'accept-edits', 'plan', undefined]) {
      const answer = JSON.parse(agyChatHookAnswer(runLint, mode, checkShell))
      expect(answer.decision).toBe('deny')
      expect(answer.reason).toContain('kleron_run_checks')
    }
    // Narrowed command still passes
    expect(agyChatHookAnswer(runTargeted, 'auto', checkShell)).toBe(PASS)

    // Loses the card mid-session → allowed again
    bound = false
    expect(agyChatHookAnswer(runLint, 'auto', checkShell)).toBe(PASS)
  })
})
