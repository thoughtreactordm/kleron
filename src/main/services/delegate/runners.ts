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
export type { DelegateRunResult, PreloadDoc } from './runnerCore'
export {
  preloadBudgetBytes,
  delegateSystemPrompt,
  composeDelegateMessage,
  composeDelegate
} from './promptBuilder'
export { resolveOllamaDelegateThink, runKraDelegate } from './kraRunner'
export { parseClaudeOutput, runClaudeDelegate } from './claudeRunner'
export { parseCodexOutput, runCodexDelegate } from './codexRunner'
export { parseCursorOutput, runCursorDelegate } from './cursorRunner'
export { agyPermissionVerdict, runAgyDelegate } from './agyRunner'
export type { AgyDelegateParams } from './agyRunner'
export { kiroPermissionRefusal, runKiroDelegate } from './kiroRunner'
export type { KiroDelegateParams } from './kiroRunner'
