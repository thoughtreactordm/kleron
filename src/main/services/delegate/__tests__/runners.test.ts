import { afterEach, describe, expect, it, vi } from 'vitest'
import { OllamaProvider } from '../../../adapters/http-agentic/providers/ollama'
import { OpenAiCompatProvider } from '../../../adapters/http-agentic/providers/openaiCompat'
import { OpenRouterProvider } from '../../../adapters/http-agentic/providers/openrouter'
import { VercelGatewayProvider } from '../../../adapters/http-agentic/providers/vercelGateway'
import type { ToolCall } from '../../../adapters/http-agentic/request'
import type { SubagentStep } from '../../../../shared/streamEvents'

import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../commandPolicy'
import {
  DELEGATE_DEFAULTS,
  capToolInput,
  composeDelegateMessage,
  delegateSystemPrompt,
  preloadBudgetBytes,
  requireAnswer,
  resolveIdleTimeoutMs,
  resolveTimeoutMs,
  runKraDelegate
} from '../runners'
import { layoutPreload } from '../promptBuilder'
import { composeCliMessage } from '../cliRunner'

/** A fetch that returns each queued SSE body once, in order. */
function stubFetchSequence(bodies: string[]): void {
  let i = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const body = bodies[i++] ?? ''
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(body))
          controller.close()
        }
      })
      return new Response(stream, { status: 200 })
    })
  )
}

const provider = new OpenAiCompatProvider({ id: 'ollama', baseUrl: 'http://x' })
const noTools: ToolCall[] = []

afterEach(() => vi.unstubAllGlobals())

describe('runKraDelegate', () => {
  it('runs a read tool, returns the final answer, and sums token usage', async () => {
    stubFetchSequence([
      // Turn 1: request read_file + usage.
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":\\"a\\"}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n',
      // Turn 2: final text + usage.
      'data: {"choices":[{"delta":{"content":"the digest"}}]}\n' +
        'data: {"usage":{"prompt_tokens":20,"completion_tokens":8}}\ndata: [DONE]\n'
    ])

    const called: ToolCall[] = []
    const result = await runKraDelegate({
      provider,
      model: 'qwen3:8b',
      prompt: 'summarize a',
      tools: [],
      runTool: async (call) => {
        called.push(call)
        return { content: 'file body', isError: false }
      }
    })

    expect(result.success).toBe(true)
    expect(result.text).toBe('the digest')
    expect(result.model).toBe('qwen3:8b')
    expect(result.inputTokens).toBe(30)
    expect(result.outputTokens).toBe(13)
    expect(result.costUsd).toBeUndefined() // Ollama: tokens only, no synthetic $
    expect(called).toHaveLength(1)
    expect(called[0].function.name).toBe('read_file')
  })

  it('fails cleanly with a timeout when the provider hangs', async () => {
    // fetch that only settles when the run's own abort signal fires.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            )
          })
      )
    )

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'hang',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      timeoutMs: 20
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/timed out/)
    expect(result.text).toBe('')
  })

  it('stops a running tool when the run is out of time', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"bash","arguments":"{}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    ])
    // The stub ignores the abort signal; the real fetch rejects on it.
    const stubbed = fetch
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      init.signal?.throwIfAborted()
      return stubbed(url, init)
    })
    let stopped = false
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'run the suite',
      tools: [],
      runTool: (_call, signal) =>
        new Promise((resolve) => {
          const done = setTimeout(() => resolve({ content: 'done', isError: false }), 2_000)
          signal?.addEventListener('abort', () => {
            clearTimeout(done)
            stopped = true
            resolve({ content: '[command aborted]', isError: false })
          })
        }),
      timeoutMs: 50
    })

    expect(stopped).toBe(true)
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/timed out/)
  })

  it('fails at the iteration cap instead of returning the limit marker as an answer', async () => {
    const toolTurn =
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"grep","arguments":"{}"}}]}}]}\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    stubFetchSequence(Array(10).fill(toolTurn))

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'loop',
      tools: [],
      runTool: async () => ({ content: 'ok', isError: false }),
      maxIterations: 2
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/2-iteration tool limit without a final answer/)
    expect(result.text).toBe('')
  })

  it('fails an empty final answer so a routed job escalates', async () => {
    stubFetchSequence(['data: {"choices":[{"delta":{"content":"   "}}]}\ndata: [DONE]\n'])
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'x',
      tools: [],
      runTool: async () => ({ content: '', isError: false })
    })
    expect(result.success).toBe(false)
    expect(result.error).toBe('Delegate returned an empty answer.')
  })

  it('names reasoning-only output when an Ollama thinking model gives no reply', async () => {
    stubFetchSequence([
      '{"message":{"content":"","thinking":"Let me check the menus..."}}\n' +
        '{"message":{"content":"","thinking":" wait, re-check."},"done":true,"prompt_eval_count":9,"eval_count":810}\n'
    ])
    const result = await runKraDelegate({
      provider: new OllamaProvider('http://x'),
      model: 'qwen3.5',
      prompt: 'x',
      tools: [],
      runTool: async () => ({ content: '', isError: false })
    })
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/spent its output on reasoning \(41 chars of thinking/)
    expect(result.outputTokens).toBe(810)
  })

  it('shrinks the preload to fit a fixed Ollama context window', async () => {
    stubFetchSequence(['{"message":{"content":"ok"},"done":true}\n'])
    const fetchMock = vi.mocked(fetch)
    await runKraDelegate({
      provider: new OllamaProvider('http://x'),
      model: 'gemma4',
      prompt: 'digest',
      preload: [
        { label: 'a.ts', content: 'a'.repeat(20_000) },
        { label: 'b.ts', content: 'b'.repeat(20_000) }
      ],
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      numCtx: 16_384 // (16384 − 4096) × 3 = 36 864-byte budget
    })
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      messages: Array<{ role: string; content: string }>
      options: { num_ctx: number }
    }
    const user = body.messages.find((m) => m.role === 'user')!.content
    expect(body.options.num_ctx).toBe(16_384)
    expect(user).toContain('…(truncated)') // b.ts cut to what fits
    expect(user.length).toBeLessThan(38_000)
  })

  it('fails cleanly when the external signal is already aborted', async () => {
    stubFetchSequence(['data: {"choices":[{"delta":{"content":"hi"}}]}\ndata: [DONE]\n'])
    const controller = new AbortController()
    controller.abort()

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'x',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      signal: controller.signal
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/cancelled/i)
  })

  it('ignores the tool calls array when the model needs no tools', async () => {
    stubFetchSequence(['data: {"choices":[{"delta":{"content":"direct answer"}}]}\ndata: [DONE]\n'])
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'x',
      tools: [],
      runTool: async () => {
        throw new Error('should not run any tool')
      }
    })
    expect(result.success).toBe(true)
    expect(result.text).toBe('direct answer')
    expect(noTools).toHaveLength(0)
  })

  it('sums the cached input tokens Ollama reports across turns', async () => {
    stubFetchSequence([
      '{"message":{"content":"","tool_calls":[{"function":{"name":"read_file","arguments":{"path":"a"}}}]},' +
        '"done":true,"prompt_eval_count":100,"eval_count":5,"prompt_eval_cached_count":40}\n',
      '{"message":{"content":"the digest"},"done":true,"prompt_eval_count":120,"eval_count":8,"prompt_eval_cached_count":90}\n'
    ])
    const result = await runKraDelegate({
      provider: new OllamaProvider('http://x'),
      model: 'qwen3:8b',
      prompt: 'summarize a',
      tools: [],
      runTool: async () => ({ content: 'file body', isError: false })
    })
    expect(result.success).toBe(true)
    expect(result.text).toBe('the digest')
    expect(result.inputTokens).toBe(220)
    expect(result.cachedInputTokens).toBe(130)
  })

  it('keeps the cached input tokens on a failed run', async () => {
    stubFetchSequence([
      '{"message":{"content":"  "},"done":true,"prompt_eval_count":50,"eval_count":1,"prompt_eval_cached_count":30}\n'
    ])
    const result = await runKraDelegate({
      provider: new OllamaProvider('http://x'),
      model: 'qwen3:8b',
      prompt: 'x',
      tools: [],
      runTool: async () => ({ content: '', isError: false })
    })
    expect(result.success).toBe(false)
    expect(result.cachedInputTokens).toBe(30)
  })

  it('omits cachedInputTokens when the provider reports none', async () => {
    stubFetchSequence([
      '{"message":{"content":"ok"},"done":true,"prompt_eval_count":9,"eval_count":2}\n'
    ])
    const result = await runKraDelegate({
      provider: new OllamaProvider('http://x'),
      model: 'qwen3:8b',
      prompt: 'x',
      tools: [],
      runTool: async () => ({ content: '', isError: false })
    })
    expect(result.success).toBe(true)
    expect(result).not.toHaveProperty('cachedInputTokens')
  })
})

describe('delegateSystemPrompt', () => {
  it("is read-only unless writable, and says the caller must pass needs: ['write']", () => {
    const prompt = delegateSystemPrompt(false)
    expect(prompt).toMatch(/read-only/)
    expect(prompt).toMatch(/needs: \['write'\]/)
    expect(prompt).not.toMatch(/create and edit files/)
    expect(prompt).toMatch(/cannot run shell commands/)
  })

  it('tells a writable delegate it may write inside the project', () => {
    const prompt = delegateSystemPrompt(false, false, undefined, true)
    expect(prompt).toMatch(/read, create and edit files/)
    expect(prompt).not.toMatch(/You are read-only/)
  })

  it('grants shell commands when allowBash is on', () => {
    expect(delegateSystemPrompt(true)).toMatch(/may run ONLY these allowlisted/)
  })

  it('names every allowlisted command and the refusal wording when allowBash is on', () => {
    const prompt = delegateSystemPrompt(true)
    for (const entry of DEFAULT_DELEGATE_COMMAND_ALLOWLIST) {
      expect(prompt).toContain(entry)
    }
    expect(prompt).toMatch(/refused/)
  })

  it('names no allowlisted command when allowBash is off', () => {
    const prompt = delegateSystemPrompt(false)
    expect(prompt).toMatch(/cannot run shell commands/)
    for (const entry of DEFAULT_DELEGATE_COMMAND_ALLOWLIST) {
      expect(prompt).not.toContain(entry)
    }
  })

  it('appends the Kleron test micro-spec only when microSpec is set', () => {
    const withSpec = delegateSystemPrompt(
      false,
      false,
      undefined,
      true,
      ['Be brief.'],
      'kleron-tests'
    )
    expect(withSpec).toContain('Be brief.')
    expect(withSpec).toContain('mountInApp')
    expect(withSpec).toContain('vi.hoisted')

    const without = delegateSystemPrompt(false, false, undefined, true, ['Be brief.'])
    expect(without).toContain('Be brief.')
    expect(without).not.toContain('mountInApp')
  })

  it('still teaches the marker grammar when useMarkers is on, omitting write verbs unless writable', () => {
    expect(delegateSystemPrompt(true, true)).toContain('⟦KLERON:<verb>')
    expect(delegateSystemPrompt(false, true)).toContain('⟦KLERON:<verb>')
    expect(delegateSystemPrompt(false, true)).not.toContain('write_file')
    expect(delegateSystemPrompt(false, true)).not.toContain('edit_file')
    expect(delegateSystemPrompt(false, true, undefined, true)).toContain('write_file')
    expect(delegateSystemPrompt(false, true, undefined, true)).toContain('edit_file')
  })
})

describe('layoutPreload', () => {
  it('returns empty string for no docs', () => {
    expect(layoutPreload(undefined, 100).text).toBe('')
    expect(layoutPreload([], 100).text).toBe('')
  })

  it('labels each doc and wraps them in a reference block', () => {
    const out = layoutPreload([{ label: 'a.ts', content: 'const x = 1' }], 1000).text
    expect(out).toContain('--- a.ts ---')
    expect(out).toContain('const x = 1')
    expect(out.startsWith('Reference material')).toBe(true)
    expect(out.endsWith('\n\n')).toBe(true)
  })

  it('truncates once the byte budget is exhausted', () => {
    const out = layoutPreload([{ label: 'big', content: 'x'.repeat(1000) }], 100).text
    expect(out).toContain('…(truncated)')
    expect(out.length).toBeLessThan(300)
  })

  it('drops later docs when the budget is already spent', () => {
    const out = layoutPreload(
      [
        { label: 'first', content: 'x'.repeat(90) },
        { label: 'second', content: 'y'.repeat(90) }
      ],
      100
    ).text
    expect(out).toContain('--- first ---')
    expect(out).not.toContain('--- second ---')
    expect(out).not.toContain('y'.repeat(10))
    // Named, so the delegate can fetch it with its tools instead of working blind.
    expect(out).toMatch(/Not preloaded .*: second\)/)
  })

  it('names every doc when none fit at all', () => {
    const out = layoutPreload([{ label: 'a.ts', content: 'x' }], 0).text
    expect(out).not.toContain('Reference material')
    expect(out).toMatch(/Not preloaded .*: a\.ts\)/)
  })
})

describe('composeCliMessage', () => {
  it('appends steering clauses and the test micro-spec to the CLI message', () => {
    const out = composeCliMessage({
      model: 'm',
      prompt: 'Write the test',
      steeringClauses: ['CLAUSE-ONE'],
      microSpec: 'kleron-tests'
    })
    expect(out).toContain('Write the test')
    expect(out).toContain('CLAUSE-ONE')
    expect(out).toContain('mountInApp')
  })

  it('adds nothing without steering material', () => {
    expect(composeCliMessage({ model: 'm', prompt: 'Plain task' })).not.toContain('mountInApp')
  })
})

describe('composeDelegateMessage', () => {
  /** An explicit total cap, below the default, for the cap tests. */
  const CAP = 150_000

  it('keeps the complete prompt at the end when the preload is well over the cap', () => {
    const prompt = 'Task: summarize the key exports and return a 5-line report.'
    const out = composeDelegateMessage(
      [
        { label: 'first.ts', content: 'a'.repeat(220_000) },
        { label: 'second.ts', content: 'b'.repeat(50_000) }
      ],
      prompt
    )
    expect(out.endsWith(prompt)).toBe(true)
    expect(out).toContain('--- first.ts ---')
    expect(out).toContain('…(truncated)')
    expect(out).toMatch(/Not preloaded .*: second\.ts\)/)
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(DELEGATE_DEFAULTS.maxPreloadBytes)
  })

  it('holds the whole message under an explicit byte cap', () => {
    const prompt = 'Task: verify the preload cap.'
    const out = composeDelegateMessage(
      [
        { label: 'large-a.ts', content: 'x'.repeat(120_000) },
        { label: 'large-b.ts', content: 'y'.repeat(120_000) }
      ],
      prompt,
      CAP
    )
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(CAP)
    expect(out).toContain('…(truncated)')
    expect(out.endsWith(prompt)).toBe(true)
  })

  it('emits no truncation marker when nothing had to be dropped', () => {
    const prompt = 'Task: inspect the small file.'
    const out = composeDelegateMessage(
      [{ label: 'small.ts', content: 'export const x = 1' }],
      prompt,
      CAP
    )
    expect(out).toContain('--- small.ts ---')
    expect(out).toContain('export const x = 1')
    expect(out).not.toContain('…(truncated)')
    expect(out).not.toContain('Not preloaded')
    expect(out).not.toContain('preload truncated')
    expect(out.endsWith(prompt)).toBe(true)
  })

  it('drops the preload entirely when the prompt alone is near the cap and keeps the prompt intact', () => {
    const prompt = 'p'.repeat(CAP - 200)
    const out = composeDelegateMessage(
      [{ label: 'a.ts', content: 'export const skipped = true' }],
      prompt,
      CAP
    )
    expect(out).not.toContain('Reference material')
    expect(out).not.toContain('export const skipped = true')
    expect(out).toMatch(/Not preloaded .*: a\.ts\)/)
    expect(out.endsWith(prompt)).toBe(true)
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(CAP)
  })
})

describe('preloadBudgetBytes', () => {
  it('keeps the flat cap when the context window is unknown', () => {
    expect(preloadBudgetBytes(undefined)).toBe(200_000)
    expect(preloadBudgetBytes(0)).toBe(200_000)
  })

  it('fits the budget inside a fixed window, net of the reserve', () => {
    expect(preloadBudgetBytes(8192)).toBe((8192 - 4096) * 3)
    expect(preloadBudgetBytes(16_384)).toBe((16_384 - 4096) * 3)
    expect(preloadBudgetBytes(32_768)).toBe((32_768 - 4096) * 3)
    expect(preloadBudgetBytes(4096)).toBe(0)
    expect(preloadBudgetBytes(262_144)).toBe(200_000) // never above the flat cap
  })
})

describe('resolveOllamaDelegateThink', () => {
  it('maps gpt-oss taskClass to low/medium/high and boolean thinking models to true', async () => {
    const { resolveOllamaDelegateThink } = await import('../runners')
    expect(resolveOllamaDelegateThink({ thinking: false })).toBeUndefined()
    expect(resolveOllamaDelegateThink({ thinking: true }, 'codegen')).toBe(true)
    expect(resolveOllamaDelegateThink({ thinking: true, thinkLevels: true }, 'search')).toBe('low')
    expect(resolveOllamaDelegateThink({ thinking: true, thinkLevels: true }, 'read-digest')).toBe(
      'low'
    )
    expect(resolveOllamaDelegateThink({ thinking: true, thinkLevels: true }, 'writing')).toBe(
      'medium'
    )
    // Edits are mechanical for a small local model: high thinking stalls them.
    expect(resolveOllamaDelegateThink({ thinking: true, thinkLevels: true }, 'codegen')).toBe('low')
    expect(resolveOllamaDelegateThink({ thinking: true, thinkLevels: true }, 'reasoning')).toBe(
      'high'
    )
    expect(resolveOllamaDelegateThink({ thinking: true, thinkLevels: true }, 'review')).toBe('high')
  })
})

describe('requireAnswer', () => {
  const base = { model: 'claude:haiku', durationMs: 1 }

  it('fails an empty or whitespace-only success', () => {
    const out = requireAnswer({ ...base, success: true, text: ' \n' })
    expect(out.success).toBe(false)
    expect(out.error).toBe('Delegate returned an empty answer.')
  })

  it('passes real answers and existing failures through untouched', () => {
    const ok = { ...base, success: true, text: 'done' }
    const failed = { ...base, success: false, text: '', error: 'timed out' }
    expect(requireAnswer(ok)).toBe(ok)
    expect(requireAnswer(failed)).toBe(failed)
  })
})

describe('resolveTimeoutMs', () => {
  it('defaults when unset or non-positive', () => {
    expect(resolveTimeoutMs()).toBe(DELEGATE_DEFAULTS.timeoutMs)
    expect(resolveTimeoutMs(0)).toBe(DELEGATE_DEFAULTS.timeoutMs)
    expect(resolveTimeoutMs(-5)).toBe(DELEGATE_DEFAULTS.timeoutMs)
    expect(resolveTimeoutMs(Number.NaN)).toBe(DELEGATE_DEFAULTS.timeoutMs)
  })

  it('passes through a valid value and clamps to the cap', () => {
    expect(resolveTimeoutMs(30_000)).toBe(30_000)
    expect(resolveTimeoutMs(999_999_999)).toBe(DELEGATE_DEFAULTS.maxTimeoutMs)
  })
})

describe('resolveIdleTimeoutMs', () => {
  it('defaults when unset or invalid, and keeps 0 as off', () => {
    expect(resolveIdleTimeoutMs()).toBe(DELEGATE_DEFAULTS.idleTimeoutMs)
    expect(resolveIdleTimeoutMs(-1)).toBe(DELEGATE_DEFAULTS.idleTimeoutMs)
    expect(resolveIdleTimeoutMs(Number.NaN)).toBe(DELEGATE_DEFAULTS.idleTimeoutMs)
    expect(resolveIdleTimeoutMs(0)).toBe(0)
    expect(resolveIdleTimeoutMs(999_999_999)).toBe(DELEGATE_DEFAULTS.maxTimeoutMs)
  })
})

// A quiet run is stopped by the idle timeout; a busy one is not.

/** A fetch whose stream sends `chunks` one per `gapMs`, then closes. */
function stubSlowStream(chunks: string[], gapMs: number): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
      let i = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          return new Promise<void>((resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              clearTimeout(timer)
              reject(new DOMException('aborted', 'AbortError'))
            })
            timer = setTimeout(() => {
              if (i < chunks.length) controller.enqueue(new TextEncoder().encode(chunks[i++]))
              else controller.close()
              resolve()
            }, gapMs)
          })
        }
      })
      return new Response(stream, { status: 200 })
    })
  )
}

describe('runKraDelegate idle timeout', () => {
  it('stops a run that goes quiet, naming the idle budget', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            )
          })
      )
    )
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'hang',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      idleTimeoutMs: 20
    })
    expect(result.success).toBe(false)
    expect(result.error).toBe('Delegate timed out: no activity for 0s.')
  })

  it('keeps a run alive while chunks keep arriving, even past the idle budget', async () => {
    // Every chunk lands well inside the 60 ms idle window; the whole run takes ~200 ms.
    const delta = (s: string): string => `data: {"choices":[{"delta":{"content":"${s}"}}]}\n`
    stubSlowStream([...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(delta), 'data: [DONE]\n'], 20)
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'slow',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      idleTimeoutMs: 60
    })
    expect(result.success).toBe(true)
    expect(result.text).toBe('abcdefgh')
  })

  it('pauses the idle timer while a tool runs', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"grep","arguments":"{}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    ])
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: () =>
        new Promise((resolve) => setTimeout(() => resolve({ content: 'ok', isError: false }), 80)),
      idleTimeoutMs: 30
    })
    expect(result.success).toBe(true)
    expect(result.text).toBe('done')
  })

  it('names the files a failed run already wrote', async () => {
    const writeTurn =
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"w","type":"function","function":{"name":"write_file","arguments":"{\\"path\\":\\"src/a.ts\\",\\"content\\":\\"x\\"}"}}]}}]}\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    stubFetchSequence([writeTurn, writeTurn])
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'write',
      tools: [],
      runTool: async () => ({ content: 'ok', isError: false }),
      maxIterations: 2
    })
    expect(result.success).toBe(false)
    expect(result.error).toContain('Files were written before it stopped (src/a.ts)')
  })
})

// onStep: a delegate's own activity, forwarded as the same SubagentStep shape Claude-native and
// Antigravity children emit, so the existing store and components render it. The emit side is
// `DelegateJobService.run()`.

describe('capToolInput', () => {
  it('cuts nested and array strings, leaving other values alone', () => {
    expect(
      capToolInput(
        { a: 'abcdef', n: 7, ok: true, list: ['abcdef', null], deep: { s: 'abcdef' } },
        3
      )
    ).toEqual({ a: 'abc', n: 7, ok: true, list: ['abc', null], deep: { s: 'abc' } })
  })
})

describe('runKraDelegate — onStep activity forwarding', () => {
  /** Text, then a tool call, then the final answer. */
  function textThenToolThenAnswer(): void {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"content":"Let me "}}]}\n' +
        'data: {"choices":[{"delta":{"content":"check the file."}}]}\n' +
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":\\"a.ts\\"}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"the digest"}}]}\ndata: [DONE]\n'
    ])
  }

  it('emits coalesced text, then a paired tool-use/tool-result', async () => {
    textThenToolThenAnswer()
    const steps: SubagentStep[] = []

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'file body', isError: false }),
      onStep: (s) => steps.push(s)
    })

    expect(result.success).toBe(true)
    expect(steps.map((s) => s.kind)).toEqual(['text', 'tool-use', 'tool-result'])

    // Per-token deltas coalesce into ONE logical step, not one step per token.
    expect(steps[0].text).toBe('Let me check the file.')

    expect(steps[1]).toMatchObject({
      kind: 'tool-use',
      toolName: 'read_file',
      callId: 'c1',
      toolInput: { path: 'a.ts' }
    })
    // Same callId on both halves, so the renderer joins them into one card.
    expect(steps[2]).toMatchObject({ kind: 'tool-result', callId: 'c1', text: 'file body' })
    expect(steps.every((s) => typeof s.timestamp === 'number')).toBe(true)
  })

  it('caps string values in toolInput but hands the tool its full arguments', async () => {
    const body = 'x'.repeat(50_000)
    const args = JSON.stringify(JSON.stringify({ path: 'big.ts', content: body }))
    stubFetchSequence([
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"w1","type":"function","function":{"name":"write_file","arguments":${args}}}]}}]}\n` +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"written"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []
    let received = ''

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async (call) => {
        received = call.function.arguments
        return { content: 'ok', isError: false }
      },
      onStep: (s) => steps.push(s)
    })

    const use = steps.find((s) => s.kind === 'tool-use')
    const input = use?.toolInput as { path: string; content: string }
    expect(input.path).toBe('big.ts')
    expect(input.content).toHaveLength(2000)
    expect(JSON.parse(received).content).toHaveLength(50_000)
  })

  // The final prose is the run's `text`, which the card renders under "Result".
  // Emitting it as a step too would print the delegate's answer twice.
  it('never emits the final answer as an activity step', async () => {
    textThenToolThenAnswer()
    const steps: SubagentStep[] = []

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'file body', isError: false }),
      onStep: (s) => steps.push(s)
    })

    expect(result.text).toBe('the digest')
    expect(steps.some((s) => s.kind === 'text' && s.text === 'the digest')).toBe(false)
  })

  it('emits nothing for an answer-only run that used no tools', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"content":"just an answer"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      onStep: (s) => steps.push(s)
    })

    expect(result.text).toBe('just an answer')
    expect(steps).toEqual([])
  })

  it('marks a failing tool result as an error', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"bash","arguments":"{}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'refused', isError: true }),
      onStep: (s) => steps.push(s)
    })

    expect(steps.find((s) => s.kind === 'tool-result')).toMatchObject({
      isError: true,
      text: 'refused'
    })
  })

  it('omits toolInput rather than dropping the step when arguments are unparseable', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"grep","arguments":"{not json"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'ok', isError: false }),
      onStep: (s) => steps.push(s)
    })

    const use = steps.find((s) => s.kind === 'tool-use')
    expect(use).toMatchObject({ toolName: 'grep', callId: 'c1' })
    expect(use?.toolInput).toBeUndefined()
  })

  it('caps a large tool result so one noisy call cannot bloat the step history', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'x'.repeat(5000), isError: false }),
      onStep: (s) => steps.push(s)
    })

    expect(steps.find((s) => s.kind === 'tool-result')?.text).toHaveLength(2000)
  })

  it('runs identically when no onStep is supplied', async () => {
    textThenToolThenAnswer()
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'file body', isError: false })
    })
    expect(result.success).toBe(true)
    expect(result.text).toBe('the digest')
  })
})

/** A fetch that answers each call from `responses` in order and records the request bodies. */
function stubFetchResponses(responses: Array<() => Response>): Array<Record<string, unknown>> {
  const bodies: Array<Record<string, unknown>> = []
  let i = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body) as Record<string, unknown>)
      return (responses[i++] ?? (() => sse('')))()
    })
  )
  return bodies
}

function sse(body: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body))
      controller.close()
    }
  })
  return new Response(stream, { status: 200 })
}

const openRouter = new OpenRouterProvider({ baseUrl: 'http://or', apiKey: 'k' })
const vercel = new VercelGatewayProvider({ baseUrl: 'http://vg', apiKey: 'k' })

describe('runKraDelegate — OpenRouter / Vercel AI Gateway', () => {
  it('sends native tools + usage accounting and sums OpenRouter usage.cost', async () => {
    const bodies = stubFetchResponses([
      () =>
        sse(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":\\"a\\"}"}}]},"finish_reason":"tool_calls"}]}\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"cost":0.0012}}\n'
        ),
      () =>
        sse(
          'data: {"choices":[{"delta":{"content":"done"}}]}\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":3,"cost":0.0008}}\ndata: [DONE]\n'
        )
    ])
    const tools = [{ type: 'function' as const, function: { name: 'read_file' } }]
    const result = await runKraDelegate({
      provider: openRouter,
      model: 'anthropic/claude-haiku-4.5',
      prompt: 'digest a',
      tools,
      runTool: async () => ({ content: 'body', isError: false })
    })

    expect(result.success).toBe(true)
    expect(result.text).toBe('done')
    expect(result.inputTokens).toBe(30)
    expect(result.outputTokens).toBe(8)
    expect(result.costUsd).toBeCloseTo(0.002)
    expect(bodies[0].tools).toEqual(tools)
    expect(bodies[0].usage).toEqual({ include: true })
    expect(bodies[0].model).toBe('anthropic/claude-haiku-4.5')
  })

  it("reads Vercel AI Gateway's providerMetadata.gateway.cost", async () => {
    stubFetchResponses([
      () =>
        sse(
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":2},"providerMetadata":{"gateway":{"cost":"0.00042"}}}\ndata: [DONE]\n'
        )
    ])
    const result = await runKraDelegate({
      provider: vercel,
      model: 'openai/gpt-5-nano',
      prompt: 'hi',
      tools: [],
      runTool: async () => ({ content: '', isError: false })
    })
    expect(result.success).toBe(true)
    expect(result.costUsd).toBeCloseTo(0.00042)
  })

  it('leaves costUsd undefined when the gateway reports none', async () => {
    stubFetchResponses([
      () =>
        sse(
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":2}}\ndata: [DONE]\n'
        )
    ])
    const result = await runKraDelegate({
      provider: vercel,
      model: 'm',
      prompt: 'hi',
      tools: [],
      runTool: async () => ({ content: '', isError: false })
    })
    expect(result.costUsd).toBeUndefined()
  })

  it('drives a tool-less model through the marker grammar', async () => {
    const bodies = stubFetchResponses([
      () =>
        sse(
          'data: {"choices":[{"delta":{"content":"⟦KLERON:read_file {\\"path\\":\\"a.md\\"}⟧\\n⟦KLERON:task_create {\\"subject\\":\\"x\\"}⟧"}}]}\ndata: [DONE]\n'
        ),
      () => sse('data: {"choices":[{"delta":{"content":"summary"}}]}\ndata: [DONE]\n')
    ])
    const called: ToolCall[] = []
    const result = await runKraDelegate({
      provider: openRouter,
      model: 'some/toolless',
      prompt: 'digest a.md',
      tools: [{ type: 'function', function: { name: 'read_file' } }],
      useMarkers: true,
      runTool: async (call) => {
        called.push(call)
        return { content: 'contents', isError: false }
      }
    })

    expect(result.success).toBe(true)
    expect(result.text).toBe('summary')
    expect(bodies[0].tools).toBeUndefined() // no native catalog on the marker path
    const system = (bodies[0].messages as Array<{ content: string }>)[0].content
    expect(system).toMatch(/⟦KLERON:<verb>/)
    expect(system).not.toMatch(/- bash /) // allowBash off → shell verb not taught
    expect(called.map((c) => c.function.name)).toEqual(['read_file'])
    expect(JSON.parse(called[0].function.arguments)).toEqual({ path: 'a.md' })
    const feedback = (bodies[1].messages as Array<{ role: string; content: string }>).at(-1)!
    expect(feedback.role).toBe('user')
    expect(feedback.content).toMatch(/not available to delegates/) // task_create refused
  })

  it('falls back to markers when the upstream rejects native tools mid-run', async () => {
    const bodies = stubFetchResponses([
      () =>
        new Response('{"error":{"message":"No endpoints found that support tool use"}}', {
          status: 404
        }),
      () => sse('data: {"choices":[{"delta":{"content":"fine"}}]}\ndata: [DONE]\n')
    ])
    const result = await runKraDelegate({
      provider: openRouter,
      model: 'x/y',
      prompt: 'p',
      tools: [{ type: 'function', function: { name: 'read_file' } }],
      runTool: async () => ({ content: '', isError: false })
    })
    expect(result.success).toBe(true)
    expect(result.text).toBe('fine')
    expect(bodies[0].tools).toBeDefined()
    expect(bodies[1].tools).toBeUndefined()
    expect((bodies[1].messages as Array<{ content: string }>)[0].content).toMatch(/⟦KLERON:/)
  })

  it('maps a 401 to a clear "API key was rejected" error', async () => {
    stubFetchResponses([() => new Response('{"error":"bad key"}', { status: 401 })])
    const result = await runKraDelegate({
      provider: openRouter,
      model: 'x/y',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: '', isError: false })
    })
    expect(result.success).toBe(false)
    expect(result.error).toBe('OpenRouter API key was rejected')
  })
})

describe('runKraDelegate: Ollama runtime and throughput', () => {
  const run = (
    extra: Partial<Parameters<typeof runKraDelegate>[0]> = {}
  ): ReturnType<typeof runKraDelegate> =>
    runKraDelegate({
      provider: new OllamaProvider('http://x'),
      model: 'qwen3.8:27b',
      prompt: 'go',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      ...extra
    })

  it('reports tokens per second, load time and the stop reason', async () => {
    stubFetchSequence([
      '{"message":{"content":"ok"},"done":true,"done_reason":"stop","prompt_eval_count":100,' +
        '"eval_count":50,"eval_duration":1000000000,"prompt_eval_duration":500000000,' +
        '"load_duration":2000000}\n'
    ])
    const result = await run()
    expect(result.success).toBe(true)
    expect(result.perf).toEqual({
      genTps: 50,
      promptTps: 200,
      loadMs: 2,
      calls: 1,
      doneReason: 'stop'
    })
  })

  it('names an output-cap hit that left no answer', async () => {
    stubFetchSequence([
      '{"message":{"thinking":"still working it out"}}\n' +
        '{"message":{"content":""},"done":true,"done_reason":"length","eval_count":6000,' +
        '"eval_duration":60000000000}\n'
    ])
    const result = await run()
    expect(result.success).toBe(false)
    expect(result.error).toMatch(
      /output cap or context limit while still reasoning \(20 chars of thinking\)/
    )
    expect(result.perf?.doneReason).toBe('length')
    expect(result.perf?.genTps).toBe(100)
  })

  it('flags an answer the output cap cut short', async () => {
    stubFetchSequence([
      '{"message":{"content":"partial answer"},"done":true,"done_reason":"length",' +
        '"eval_count":10,"eval_duration":1000000000}\n'
    ])
    const result = await run()
    expect(result.success).toBe(true)
    expect(result.text).toContain('this answer may be cut short')
  })

  it('sends the resolved runtime instead of the loose knobs', async () => {
    stubFetchSequence(['{"message":{"content":"ok"},"done":true}\n'])
    await run({
      numCtx: 16384,
      think: true,
      ollamaRuntime: { numCtx: 16384, numGpu: 64, numPredict: 2048, think: false }
    })
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      think?: unknown
      options: Record<string, number>
    }
    expect(body.think).toBe(false)
    expect(body.options).toEqual({ num_ctx: 16384, num_gpu: 64, num_predict: 2048 })
  })

  it('reports no perf for a provider without timing', async () => {
    stubFetchSequence(['data: {"choices":[{"delta":{"content":"hi"}}]}\ndata: [DONE]\n'])
    const result = await run({ provider })
    expect(result.perf).toBeUndefined()
  })
})
