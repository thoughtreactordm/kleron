import type { ResolvedTerminalShellId } from '@shared/terminalShell'
import type { ModelCapability, ReasoningEffort } from '@shared/modelCapabilities'
import type { KleronAgentAdapter } from '@shared/adapters/types'

export type EffortLevel = ReasoningEffort

export interface AgentConfig {
  id: string
  label: string
  /**
   * Runtime adapter descriptor for this agent's brand (capabilities + Kleron
   * MCP injection recipe). Resolved by brand via `adapterOf()` when omitted.
   */
  adapter?: KleronAgentAdapter
  /** Iconify name for the brand backing this agent (e.g. 'simple-icons:claude'). */
  icon?: string
  /** Brand the model is delivered through — used to group agents in pickers. */
  brand?: 'claude' | 'cursor' | 'ollama' | 'openai' | 'openrouter' | 'kimi'
  /** CLI binary name, expected on PATH (e.g. 'claude', 'agent') */
  cliCommand: string
  /** Model alias passed via --model flag (e.g. 'opus', 'sonnet', 'haiku'). When set, appended to headlessFlags. */
  model?: string
  /** When true, this agent's CLI supports `--effort low|medium|high` to control reasoning effort. */
  supportsEffort?: boolean
  /** Valid effort values for this agent/model. Omitted means use the brand default. */
  validEfforts?: EffortLevel[]
  /** Model-specific behavior and transport metadata used to harden provider-specific paths. */
  capability?: ModelCapability
  /**
   * How the spec is passed to the CLI when source is 'spec'.
   * - 'file-flag': uses `flagFormat` to pass the file path (e.g. `--file {path}`)
   * - 'inline-prompt': reads the file content and passes it as a quoted string
   * Defaults to 'file-flag' when omitted.
   */
  promptMode?: 'file-flag' | 'inline-prompt'
  /**
   * Template for how the spec file path is passed to the CLI.
   * `{path}` is replaced with the absolute path at kick-off time.
   * Only used when `promptMode` is 'file-flag' (the default).
   */
  flagFormat?: string
  shell: ResolvedTerminalShellId
  /**
   * Flags for auto (headless) mode. When omitted, defaults to a generic set.
   * Claude: -p --verbose --output-format stream-json --dangerously-skip-permissions
   * Cursor: -p --force --output-format stream-json (no --verbose or --dangerously-skip-permissions)
   */
  headlessFlags?: string
  /**
   * When true (default), auto mode with spec source pipes file content via stdin.
   * When false, uses specFilePromptTemplate with {path} replaced (e.g. Cursor reads files via tool calls).
   */
  promptFromStdin?: boolean
  /**
   * Template for spec source when promptFromStdin is false. {path} is replaced with the spec file path.
   * Cursor agent reads referenced files via tool calls, so we pass the path in the prompt.
   */
  specFilePromptTemplate?: string
  /**
   * When true, this agent supports the --remote-control flag, making the session
   * controllable from the Claude app (claude.ai/code). Only applicable in confirm mode.
   */
  supportsRemoteControl?: boolean
  /**
   * When true, this agent's CLI supports `--resume <session-id>` to continue a prior
   * stream-json session. Used by Chat to keep a single CLI session alive across turns
   * within one chat thread.
   */
  supportsResume?: boolean
  /**
   * When true, this agent's CLI supports stream-json input mode (reading NDJSON from stdin
   * rather than a single prompt string). Enables the Chat → CLI bidirectional stream protocol.
   */
  supportsStreamInput?: boolean
  /**
   * Flags to pass when launching in stream-input mode (supportsStreamInput === true).
   * These replace headlessFlags for the stream-input launch path; headlessFlags is
   * preserved as the fallback for non-stream-input (headless / autostart) launches.
   */
  streamInputFlags?: string[]
  /**
   * When true, this agent supports vision/image inputs (multimodal).
   * Used to decide whether image context cards are sent as image data or as a text fallback.
   */
  supportsVision?: boolean
  /**
   * When true, this model advertises native tool calling (OpenRouter catalog
   * `supported_parameters`, etc.). HTTP-agentic brands default to false in the
   * picker unless this (or `capability.supportsToolUse`) is set.
   */
  supportsToolUse?: boolean
  /**
   * When true, running this model bills raw API usage rather than drawing from the
   * subscription allotment. Surfaces a cost warning icon in the agent picker.
   */
  metered?: boolean
}
