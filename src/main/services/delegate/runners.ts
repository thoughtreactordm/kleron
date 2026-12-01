// runners.ts — the bounded, one-shot delegate execution primitives (WS7-1).
// This file is the barrel; each runner lives in its own module (named below).
//
// A delegate takes a prompt (plus optional preloaded context) and returns a
// single structured result: `{ text, tokens, cost? }`. Runners:
//   • KRA bounded runner — for every HTTP-agentic brand (Ollama, OpenRouter,
//     Vercel AI Gateway). Drives the shared `runLoop` (the http-agentic tool
//     loop) with a FRESH message array, a text-collecting emitter, a caller-built
//     tool subset, its own AbortController + run budget (`startDeadline`), and
//     a low iteration cap. This is the awaitable run API that `HttpAgenticSession`
//     (persistent/broadcast-only) never exposed.
//   • Claude one-shot runner — a `claude -p --output-format stream-json`
//     subprocess whose result event yields `.result`, `.usage`, and
//     `.total_cost_usd`.
//   • Codex / Cursor one-shot runners (WS23-6) — `codex exec --json` and
//     `agent -p --output-format stream-json`, on the same one-shot spawn helper.
//   • Antigravity runner (WS40-3) — one `agy acp` session on a Gemini API key
//     or Vertex sign-in, never a Google subscription (`runAgyDelegate`).
//
// This module is deliberately electron-import-free so it is unit-testable (vitest
// has no electron stub — see [[vitest-no-electron-stub]]). The electron-bound
// wiring (provider resolution, the tool catalog + wiki tools, reading files/wiki
// docs for preload) lives in `./index`, which injects `provider`, `tools`, and
// `runTool` into the KRA runner. See [[delegator-design]] (Q1, Q2).

export {
  DELEGATE_DEFAULTS,
  resolveTimeoutMs,
  resolveIdleTimeoutMs,
  capToolInput,
  runnerLogger,
  nonAnswerKind,
  requireAnswer
} from './runnerCore'
export type { DelegateRunResult, PreloadDoc, PreloadReport } from './runnerCore'
export {
  preloadBudgetBytes,
  delegateSystemPrompt,
  TOOLLESS_SYSTEM_PROMPT,
  formatPreload,
  composeDelegateMessage,
  composeDelegate
} from './promptBuilder'
export { resolveOllamaDelegateThink, runKraDelegate } from './kraRunner'
export type { KraDelegateParams } from './kraRunner'
export type {
  OneShotOutcome,
  CliToolCall,
  CliToolResult,
  OneShotDelegateParams,
  ShellHookSpawn
} from './cliRunner'
export {
  parseClaudeOutput,
  claudeToolCalls,
  claudeToolResults,
  runClaudeDelegate
} from './claudeRunner'
export type { ClaudeDelegateParams } from './claudeRunner'
export { parseCodexOutput, codexToolCalls, codexToolResults, runCodexDelegate } from './codexRunner'
export {
  parseCursorOutput,
  cursorToolCalls,
  cursorToolResults,
  runCursorDelegate
} from './cursorRunner'
export type { CursorDelegateParams } from './cursorRunner'
export { agyPermissionVerdict, runAgyDelegate } from './agyRunner'
export type { AgyDelegateParams } from './agyRunner'
