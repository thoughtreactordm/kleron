// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { delegatorGuidance } from '../delegatorGuidance'

// The exact strings ClaudeStreamSession.ts's DELEGATOR_GUIDANCE map carried
// before this module existed — pasted verbatim, not reformatted, so a future
// edit to delegatorGuidance.ts can't silently change what ships to Claude.
const CLAUDE_ENCOURAGE =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). ' +
  'For read-and-digest work — reading, summarizing, extracting from, or searching large files, ' +
  'docs, logs, or directories — prefer calling kleron_delegate to run it on a cheaper model and ' +
  'await the result, INSTEAD OF reading that content yourself or spawning a subagent. It keeps ' +
  'the raw content out of your context and costs a fraction of doing it yourself. Preload the ' +
  'relevant files/wikiDocs on the call. Reserve your own reading and subagents for work that ' +
  'genuinely needs your full capability (reasoning, writing code, multi-step judgment).'

const CLAUDE_INSIST =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). You MUST ' +
  'route read-and-digest work — reading, summarizing, extracting from, or searching large files, ' +
  'docs, logs, or directories — through kleron_delegate: preload the relevant files/wikiDocs, ' +
  'call it to run on a cheaper model, then await the result. Do NOT read that content yourself ' +
  'and do NOT spawn a subagent for it — that wastes your context and costs far more. Reserve ' +
  'your own reading and subagents ONLY for work that genuinely needs your full capability ' +
  '(reasoning, writing code, multi-step judgment).'

const CLAUDE_FORCE =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await), and your ' +
  'native subagent (Task) tool is DISABLED — kleron_delegate is your only way to offload work. ' +
  'You MUST route all read-and-digest work — reading, summarizing, extracting from, or searching ' +
  'large files, docs, logs, or directories — through kleron_delegate: preload the relevant ' +
  'files/wikiDocs, call it to run on a cheaper model, then await the result. Do NOT read that ' +
  'content yourself — it wastes your context and costs far more. Reserve your own reading ONLY ' +
  'for work that genuinely needs your full capability (reasoning, writing code, multi-step judgment).'

describe('delegatorGuidance — Claude output stays byte-identical to the pre-move text', () => {
  it('encourage', () => {
    expect(delegatorGuidance('encourage')).toBe(CLAUDE_ENCOURAGE)
  })

  it('insist', () => {
    expect(delegatorGuidance('insist')).toBe(CLAUDE_INSIST)
  })

  it('force, with Task passed as the disabled native subagent tool', () => {
    expect(delegatorGuidance('force', { disabledNativeSubagentTool: 'Task' })).toBe(CLAUDE_FORCE)
  })
})

describe('delegatorGuidance — brand-neutral levels ignore the native-tool option', () => {
  it('encourage is identical with or without the option', () => {
    expect(delegatorGuidance('encourage', { disabledNativeSubagentTool: 'Task' })).toBe(
      delegatorGuidance('encourage')
    )
  })

  it('insist is identical with or without the option', () => {
    expect(delegatorGuidance('insist', { disabledNativeSubagentTool: 'Task' })).toBe(
      delegatorGuidance('insist')
    )
  })
})

describe('delegatorGuidance — force without a disabled native tool (Antigravity)', () => {
  it('never claims a tool is DISABLED', () => {
    const text = delegatorGuidance('force')
    expect(text).not.toMatch(/DISABLED/)
    expect(text).not.toBe(CLAUDE_FORCE)
  })

  it('still cites the delegate tools and mandates routing through them', () => {
    const text = delegatorGuidance('force')
    expect(text).toContain('kleron_delegate')
    expect(text).toContain('kleron_delegate_await')
    expect(text).toMatch(/MUST route/)
  })

  it('an explicit empty disabledNativeSubagentTool behaves the same as omitting it', () => {
    expect(delegatorGuidance('force', { disabledNativeSubagentTool: undefined })).toBe(
      delegatorGuidance('force')
    )
  })
})
