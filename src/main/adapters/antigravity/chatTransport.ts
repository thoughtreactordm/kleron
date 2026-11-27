/**
 * The app's Antigravity chat: `agy acp` or Cascade per
 * `antigravity.chatTransport` (see {@link AntigravityChatRouter}).
 */
import type { StreamSessionStartOpts } from '../../services/ClaudeStreamSession'
import { settingsService } from '../../services/SettingsService'
import { readAntigravityTransport } from './agyApiAuth'
import { agyAcpChat } from './agySession'
import { AntigravityChatRouter } from './chatRouter'
import { antigravitySession } from './session'

type StartOpts = StreamSessionStartOpts & { agentLabel?: string }

export const antigravityChat = new AntigravityChatRouter<StartOpts>(
  {
    acp: agyAcpChat,
    // Cascade's facade takes no images and answers no permission replies.
    cascade: {
      start: async (opts) => {
        // Only `agy acp` asks before edits (WS40-11) and holds a gate (WS40-10).
        if (opts.toolGate) {
          throw new Error("Antigravity's Cascade transport can't route tool calls through a gate")
        }
        if (opts.permissionHandler) {
          throw new Error(
            "Antigravity's Cascade transport can't route permission requests to a handler"
          )
        }
        return antigravitySession.start(opts)
      },
      sendUser: (id, text) => antigravitySession.sendUser(id, text),
      interrupt: (id, opts) => antigravitySession.interrupt(id, opts),
      setPermissionMode: (id, mode) => antigravitySession.setPermissionMode(id, mode),
      respondToPermission: () => antigravitySession.respondToPermission(),
      stop: (id) => antigravitySession.stop(id),
      isAlive: (id) => antigravitySession.isAlive(id),
      getSessionId: (id) => antigravitySession.getSessionId(id),
      stopAll: () => antigravitySession.stopAll()
    }
  },
  {
    transport: readAntigravityTransport,
    enabled: () => {
      try {
        return settingsService.get('antigravity.enabled') === true
      } catch {
        return false
      }
    },
    log: (event, conversationId, meta) =>
      console.log(`[AntigravityChat] ${JSON.stringify({ event, conversationId, ...meta })}`)
  }
)
