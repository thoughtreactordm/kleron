// Base argv for every persistent Claude stream-json chat session. Kept in its
// own module (no Electron imports) so tests and live probes can spawn the CLI
// with exactly the flags ClaudeStreamSession uses.

import type { RewindTarget } from '../../shared/streamEvents'

export const STREAM_INPUT_FLAGS: readonly string[] = [
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  // Permission decisions go over the control protocol, one can_use_tool request per gated tool.
  // Don't add --permission-mode: acceptEdits and bypassPermissions never emit system/init here
  // (verified on claude 2.1.156). Only a resume or a retry needs an initialize handshake.
  '--permission-prompt-tool',
  'stdio',
  // Without this flag, non-interactive sessions get `display: "omitted"` thinking: blocks arrive
  // with empty text, so no reasoning shows on any Claude model. Summaries restore the text
  // (verified on claude 2.1.319) and override the showThinkingSummaries setting.
  '--thinking-display',
  'summarized',
  // Adds stream_event lines so reply text streams token by token. The whole-block assistant line
  // still arrives, and the parser skips text already streamed (verified on claude 2.1.319). Always
  // passed: the parser reads chat.claudeStreamReplies, so the switch works on live sessions.
  '--include-partial-messages'
]

// Resume or fork with `--system-prompt-snapshot off`: by default the CLI pins the first request's
// system prompt, so changed steers never reach a resumed chat (claude 2.1.319). Off costs no cache
// when the steer is unchanged. New sessions keep the default, so this is not in STREAM_INPUT_FLAGS.
export function resumeFlags(sessionId: string, fork?: boolean, rewind?: RewindTarget): string[] {
  return [
    '--resume',
    sessionId,
    ...(fork ? ['--fork-session'] : []),
    // Neither flag is in `claude --help` (the Agent SDK uses them). A CLI without them exits.
    ...(rewind ? ['--resume-session-at', rewind.entryId] : []),
    ...(rewind?.dropsMessageId ? ['--resume-drops-turn', rewind.dropsMessageId] : []),
    '--system-prompt-snapshot',
    'off'
  ]
}
