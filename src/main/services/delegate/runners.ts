// The barrel for the one-shot delegate runners, each in its own module. Electron-free so it is
// unit-testable; `./index` injects the provider, tool catalog and runTool into the KRA runner.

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
