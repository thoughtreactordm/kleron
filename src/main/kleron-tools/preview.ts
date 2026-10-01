// preview.ts — kleron_preview_* tools: session lifecycle, navigation, readback
// (screenshot / snapshot / console / network) and the gated evaluate/input tiers.

import { z } from 'zod'
import { broadcast } from '../services/windowBroadcast'
import { getCurrentProjectPath } from '../services/projectState'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { resolvePreviewNavigation } from '../preview/previewOrigin'
import { capturePreviewScreenshot } from '../preview/previewScreenshot'
import { capturePreviewSnapshot } from '../preview/previewSnapshot'
import { getPreviewReadback } from '../preview/previewReadback'
import { evaluate as cdpEvaluate, type CdpSession } from '../preview/cdp-wrappers'
import { clickPreview, typePreview } from '../preview/previewInput'
import {
  hasPreviewGrant,
  recordPreviewGrant,
  touchPreviewGrant,
  hasAnyPreviewGrant,
  grantedTiers,
  revokePreviewGrant,
  type PreviewTier
} from './previewGrants'
import type { PreviewSession } from '../../shared/preview/preview'
import type { ToolResult } from './toolResult'
import {
  textResult,
  errMessage,
  declined,
  gateOr,
  defineTool,
  type KleronToolContext
} from './core'
import { gatePreviewPanel, gatePreviewControl, gatePreviewEvaluate, gatePreviewInput } from './gate'

/**
 * Session-scoped approval for preview control (WS18-2). The first action of a
 * tier prompts via gateOr; once granted, subsequent actions of that tier reuse
 * the grant silently within its sliding idle window (see previewGrants). Tiers
 * are not hierarchical — an observe grant never authorizes input or evaluate.
 */
export async function gatePreview(
  ctx: KleronToolContext,
  tier: PreviewTier,
  toolName: string,
  toolInput: Record<string, unknown>,
  message: string
): Promise<{ allowed: boolean; message?: string } | { error: ToolResult }> {
  if (hasPreviewGrant(ctx.conversationId, tier)) {
    touchPreviewGrant(ctx.conversationId)
    return { allowed: true }
  }
  const gate = await gateOr(ctx, toolName, toolInput, message)
  if ('error' in gate) return gate
  if (gate.allowed) {
    recordPreviewGrant(ctx.conversationId, tier)
    broadcastPreviewControl(ctx.conversationId)
  }
  return gate
}

/** Notify the renderer that a conversation's preview-control grant changed (drives the "agent is driving" indicator). */
export function broadcastPreviewControl(conversationId: string): void {
  broadcast('preview:agent-control', {
    conversationId,
    active: hasAnyPreviewGrant(conversationId),
    tiers: grantedTiers(conversationId)
  })
}

/** User-initiated revoke from the preview indicator — drops all tiers and re-shows the honest state. */
export function revokeAgentPreviewControl(conversationId: string): void {
  revokePreviewGrant(conversationId)
  broadcast('preview:agent-control', { conversationId, active: false, tiers: [] })
}

/** Live preview sessions scoped to the open project (or all if none open). */
export function previewSessionsForProject(): PreviewSession[] {
  const projectRoot = getCurrentProjectPath()
  const sessions = getPreviewSessionManager().list()
  return projectRoot ? sessions.filter((s) => s.projectRoot === projectRoot) : sessions
}

// ── Preview tools ──────────────────────────────────────────────────────────

/**
 * Short settle before an agent screenshot (WS18-5 / spec §3.4): give an
 * in-flight load or a just-applied HMR patch a beat to paint so the capture is
 * the current frame, not the pre-edit one. `settle` resolves early if a load
 * completes and caps at this quiet window otherwise — a plain HMR patch fires no
 * load event, so this is just the beat.
 */
const SCREENSHOT_SETTLE_MS = 600

export const previewStatus = defineTool({
  name: 'kleron_preview_status',
  description:
    "Check whether a live preview (dev server) is running for the user's project. " +
    'Returns the running state and the localhost URL when available.',
  inputSchema: {},
  gate: gatePreviewPanel,
  async handler() {
    const sessions = previewSessionsForProject()
    const live = sessions.find((s) => s.status === 'ready' || s.status === 'starting')
    return textResult(
      JSON.stringify({
        running: !!live,
        status: live?.status ?? sessions[0]?.status ?? 'idle',
        url: live?.url ?? null,
        sessionCount: sessions.length
      })
    )
  }
})

export const previewStart = defineTool({
  name: 'kleron_preview_start',
  description:
    "Start (or resume) the live preview dev server for the user's project and return its " +
    'localhost URL. Requires user approval. Use after making changes the user should see running.',
  inputSchema: {},
  gate: gatePreviewPanel,
  async handler(_args, ctx) {
    const projectRoot = getCurrentProjectPath()
    if (!projectRoot) return textResult('No project is open in Kleron.', true)

    const gate = await gateOr(
      ctx,
      'kleron_preview_start',
      { projectRoot },
      'Agent wants to start the live preview'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('start the preview', gate.message)

    const manager = getPreviewSessionManager()
    try {
      let session = previewSessionsForProject().find((s) => s.status !== 'crashed')
      if (!session) {
        const support = await manager.detectSupport(projectRoot)
        if (!support.devCommand) {
          return textResult(
            'No dev command could be detected for this project — start the preview from the Kleron UI first.',
            true
          )
        }
        session = manager.create({
          worktreeId: `kleron-mcp-${ctx.conversationId}`,
          projectRoot,
          devCommand: support.devCommand,
          projectSupport: support
        })
      }
      const started = await manager.start(session.id)
      return textResult(
        JSON.stringify({ url: started.url, status: started.status, sessionId: started.id })
      )
    } catch (err) {
      return textResult(`Failed to start preview: ${errMessage(err)}`, true)
    }
  }
})

export const previewStop = defineTool({
  name: 'kleron_preview_stop',
  description:
    "Stop the running live preview dev server(s) for the user's project. Requires user approval.",
  inputSchema: {},
  gate: gatePreviewPanel,
  async handler(_args, ctx) {
    const sessions = previewSessionsForProject()
    if (sessions.length === 0) return textResult(JSON.stringify({ stopped: 0 }))

    const gate = await gateOr(
      ctx,
      'kleron_preview_stop',
      { sessions: sessions.length },
      'Agent wants to stop the live preview'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('stop the preview', gate.message)

    const manager = getPreviewSessionManager()
    let stopped = 0
    for (const s of sessions) {
      try {
        await manager.stop(s.id)
        stopped++
      } catch {
        // best-effort — report what we managed to stop
      }
    }
    return textResult(JSON.stringify({ stopped }))
  }
})

// ── Preview navigation (WS18-2, observe tier) ────────────────────────────────

/** The single live, ready preview session for the current project, or null. */
export function readyPreviewSession(): PreviewSession | null {
  return previewSessionsForProject().find((s) => s.status === 'ready') ?? null
}

const PREVIEW_CONTROL_PROMPT =
  'Agent wants to control the live preview — navigate it (within your dev-server origin), reload it, and read what it renders'

export const previewNavigate = defineTool({
  name: 'kleron_preview_navigate',
  description:
    'Navigate the live preview to a path within the running app (e.g. "/" or "/settings"). ' +
    'The path resolves against the dev-server origin; external URLs are refused. Returns the ' +
    'resolved URL and whether the page finished loading. The first preview action of a session ' +
    'asks the user to allow preview control.',
  inputSchema: {
    path: z.string().describe('Path or same-origin URL within the running app, e.g. "/settings"')
  },
  gate: gatePreviewControl,
  async handler({ path }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    // Origin enforcement happens here, in main, before any approval: an
    // off-origin target is refused outright rather than prompting for it.
    const resolved = resolvePreviewNavigation(session.url, path)
    if (!resolved.ok) return textResult(resolved.error, true)

    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_navigate',
      { path },
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    try {
      const result = await getPreviewSessionManager().navigate(session.id, resolved.url)
      return textResult(JSON.stringify(result))
    } catch (err) {
      return textResult(`Failed to navigate the preview: ${errMessage(err)}`, true)
    }
  }
})

export const previewCurrent = defineTool({
  name: 'kleron_preview_current',
  description:
    "Report the live preview's current URL, page title, load status, and whether it errored — " +
    'so an agent knows where the preview is before acting on it. Read-only; no approval prompt.',
  inputSchema: {},
  gate: gatePreviewControl,
  async handler() {
    const session = readyPreviewSession()
    if (!session) return textResult(JSON.stringify({ running: false }))
    try {
      const info = getPreviewSessionManager().current(session.id)
      return textResult(JSON.stringify({ running: true, ...info }))
    } catch (err) {
      return textResult(`Failed to read the preview: ${errMessage(err)}`, true)
    }
  }
})

export const previewReload = defineTool({
  name: 'kleron_preview_reload',
  description:
    'Reload the live preview page (e.g. after an edit HMR did not pick up). Returns whether the ' +
    'page finished loading.',
  inputSchema: {},
  gate: gatePreviewControl,
  async handler(_args, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_reload',
      {},
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    try {
      const result = await getPreviewSessionManager().reload(session.id)
      return textResult(JSON.stringify(result))
    } catch (err) {
      return textResult(`Failed to reload the preview: ${errMessage(err)}`, true)
    }
  }
})

// ── Preview readback (WS18-3) ────────────────────────────────────────────────

/** Build a CdpSession the typed cdp-wrappers accept from a live PreviewSession. */
function toCdpSession(session: PreviewSession): CdpSession {
  const manager = getPreviewSessionManager()
  return {
    ...session,
    sendCommand: <T = unknown>(method: string, params?: object): Promise<T> =>
      manager.sendCommand<T>(session.id, method, params)
  }
}

export const previewScreenshot = defineTool({
  name: 'kleron_preview_screenshot',
  description:
    'Screenshot the live preview and hand it back as an image, plus a temp-file path fallback for ' +
    'models that cannot see images. Pass a CSS `selector` to clip to one element, or `fullPage:true` ' +
    'to capture the whole scrollable document (default: the current viewport). The image is downscaled ' +
    'to fit a model turn. Observe tier — the first preview action of a session asks for approval.',
  inputSchema: {
    selector: z
      .string()
      .optional()
      .describe('CSS selector to clip the shot to one element; omit for the whole viewport'),
    fullPage: z
      .boolean()
      .optional()
      .describe('Capture the entire scrollable page instead of just the visible viewport')
  },
  gate: gatePreviewControl,
  async handler({ selector, fullPage }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_screenshot',
      { selector, fullPage },
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    try {
      // Fold the shared wait-for-ready into the shot so an edit → screenshot
      // sequence can't verify a stale frame (WS18-5 / spec §3.4). Best-effort:
      // settle throws only if the live view vanished, which capture handles.
      await getPreviewSessionManager()
        .settle(session.id, SCREENSHOT_SETTLE_MS)
        .catch(() => undefined)
      const shot = await capturePreviewScreenshot(session.id, { selector, fullPage })

      // Land the shot inline in the transcript as visible proof the agent
      // actually captured the running app — independent of whether the brand's
      // model can consume the image block below (WS18-3).
      const caption = [
        session.url,
        shot.scope === 'selector' ? `selector ${shot.selector}` : shot.scope,
        shot.fallback ? '(retained frame)' : null
      ]
        .filter(Boolean)
        .join(' · ')
      ctx.emit({
        type: 'agent:screenshot',
        message: `Preview screenshot (${shot.scope})`,
        screenshot: { dataUri: shot.dataUri, mediaType: shot.mimeType, caption }
      })

      return {
        content: JSON.stringify({
          url: session.url,
          scope: shot.scope,
          ...(shot.selector ? { selector: shot.selector } : {}),
          width: shot.width,
          height: shot.height,
          // Fallback for vision-less models and the handle a user needs to open it.
          screenshotPath: shot.path,
          downscaled: shot.downscaled,
          // True when the live capture stalled and a recent retained frame was used.
          usedRetainedFrame: shot.fallback,
          // The shot was also posted to the chat as a visible image.
          postedToChat: true
        }),
        isError: false,
        images: [{ base64: shot.base64, mimeType: shot.mimeType }]
      }
    } catch (err) {
      return textResult(`Failed to screenshot the preview: ${errMessage(err)}`, true)
    }
  }
})

export const previewSnapshot = defineTool({
  name: 'kleron_preview_snapshot',
  description:
    'Read the live preview as a pruned accessibility tree — roles, names, values and states as an ' +
    'indented text outline. The text-legible alternative to a screenshot for models without vision. ' +
    'Pass a CSS `selector` to scope to one element subtree; omit for the whole page. Observe tier.',
  inputSchema: {
    selector: z
      .string()
      .optional()
      .describe(
        'CSS selector to scope the snapshot to one element subtree; omit for the whole page'
      )
  },
  gate: gatePreviewControl,
  async handler({ selector }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_snapshot',
      { selector },
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    try {
      const snap = await capturePreviewSnapshot(session.id, { selector })
      return textResult(JSON.stringify({ url: session.url, ...snap }))
    } catch (err) {
      return textResult(`Failed to snapshot the preview: ${errMessage(err)}`, true)
    }
  }
})

export const previewConsole = defineTool({
  name: 'kleron_preview_console',
  description:
    "Read the live preview's buffered console output — console.* calls and uncaught exceptions " +
    'captured since the page went live. Most useful right after a change, to see what broke. Filter ' +
    'by minimum `level` (error → errors only; warn → warnings and errors; …) and by `since` (pass the ' +
    'largest `at` you saw to poll only new lines). Observe tier.',
  inputSchema: {
    since: z
      .number()
      .optional()
      .describe(
        'Only return entries with `at` greater than this ms-epoch value (from a prior read)'
      ),
    level: z
      .enum(['debug', 'info', 'log', 'warn', 'error'])
      .optional()
      .describe('Minimum level to include')
  },
  gate: gatePreviewControl,
  async handler({ since, level }, ctx) {
    const session = readyPreviewSession()
    if (!session)
      return textResult(
        JSON.stringify({
          running: false,
          note: 'No live preview is running — the console cannot be read. Start it with kleron_preview_start; do not treat an empty result as "no errors".'
        })
      )
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_console',
      {},
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    return textResult(
      JSON.stringify(getPreviewReadback().readConsole(session.id, { since, level }))
    )
  }
})

export const previewNetwork = defineTool({
  name: 'kleron_preview_network',
  description:
    "Read the live preview's buffered network requests — failed requests only by default (4xx/5xx " +
    'and connection failures), with method, URL, status and failure text. Set `failedOnly:false` for ' +
    'the full request log (noisier). Authorization-class headers and token-ish query params are ' +
    'redacted. Observe tier.',
  inputSchema: {
    failedOnly: z
      .boolean()
      .optional()
      .describe('Default true — only failed requests. false → every request in the buffer')
  },
  gate: gatePreviewControl,
  async handler({ failedOnly }, ctx) {
    const session = readyPreviewSession()
    if (!session)
      return textResult(
        JSON.stringify({
          running: false,
          note: 'No live preview is running — network activity cannot be read. Start it with kleron_preview_start; do not treat an empty result as "no failed requests".'
        })
      )
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_network',
      {},
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    return textResult(JSON.stringify(getPreviewReadback().readNetwork(session.id, { failedOnly })))
  }
})

const PREVIEW_EVALUATE_PROMPT =
  'Agent wants to run JavaScript inside the live preview page — this executes arbitrary code in your ' +
  'running app (same origin only) and can read or change its state'

/** Cap the serialized evaluate result so a huge return can't blow the tool result. */
const MAX_EVALUATE_RESULT_CHARS = 20_000

export const previewEvaluate = defineTool({
  name: 'kleron_preview_evaluate',
  description:
    'Run a JavaScript expression in the live preview page and return its value (promises are awaited). ' +
    'Runs in the page origin, so it can read and mutate app state — the most powerful preview tool. ' +
    'Disabled unless turned on in settings; the first evaluate of a session asks a separate approval.',
  inputSchema: {
    expression: z.string().describe('JavaScript expression to evaluate in the page context')
  },
  gate: gatePreviewEvaluate,
  async handler({ expression }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'evaluate',
      'kleron_preview_evaluate',
      { expression },
      PREVIEW_EVALUATE_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('evaluate in the preview', grant.message)

    try {
      const { result } = await cdpEvaluate(toCdpSession(session), { expression })
      let serialized: string
      try {
        serialized = JSON.stringify(result ?? null) ?? 'null'
      } catch {
        serialized = String(result)
      }
      const truncated = serialized.length > MAX_EVALUATE_RESULT_CHARS
      return textResult(
        JSON.stringify({
          url: session.url,
          truncated,
          result: truncated
            ? `${serialized.slice(0, MAX_EVALUATE_RESULT_CHARS)}…`
            : (result ?? null)
        })
      )
    } catch (err) {
      return textResult(`Failed to evaluate in the preview: ${errMessage(err)}`, true)
    }
  }
})

const PREVIEW_INPUT_PROMPT =
  'Agent wants to click and type in the live preview — this drives your running app (same origin ' +
  'only) and can hit real APIs and change real data, just as a user interacting with it would'

export const previewClick = defineTool({
  name: 'kleron_preview_click',
  description:
    'Click an element in the live preview by CSS selector, dispatching a real mouse event (pointer + focus ' +
    'behaviour included, not a synthetic DOM click). The element is scrolled into view first. Fails without ' +
    'clicking if the selector matches nothing, matches many, or stays off-screen. Verify the result with a ' +
    'screenshot. Input tier — the first input action of a session asks its own approval, separate from observe.',
  inputSchema: {
    selector: z
      .string()
      .describe(
        'CSS selector of the single element to click, e.g. "#save" or "button[type=submit]"'
      )
  },
  gate: gatePreviewInput,
  async handler({ selector }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'input',
      'kleron_preview_click',
      { selector },
      PREVIEW_INPUT_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('drive input in the preview', grant.message)

    try {
      const result = await clickPreview(session.id, { selector })
      return textResult(JSON.stringify({ url: session.url, ...result }))
    } catch (err) {
      return textResult(`Failed to click in the preview: ${errMessage(err)}`, true)
    }
  }
})

export const previewType = defineTool({
  name: 'kleron_preview_type',
  description:
    'Type text into an element in the live preview by CSS selector. The element is focused with a real click, ' +
    'then each character is dispatched as a real key event, so a framework controlled input (React/Vue) updates ' +
    'its component state — not just the DOM. Pass submit:true to dispatch a trailing Enter (form-then-submit). ' +
    'Verify with a screenshot. Input tier — the first input action of a session asks its own approval.',
  inputSchema: {
    selector: z.string().describe('CSS selector of the single field to type into'),
    text: z.string().describe('Text to type, one key event per character'),
    submit: z
      .boolean()
      .optional()
      .describe('Dispatch Enter after typing to submit the form (default false)')
  },
  gate: gatePreviewInput,
  async handler({ selector, text, submit }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'input',
      'kleron_preview_type',
      { selector, text, submit },
      PREVIEW_INPUT_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('drive input in the preview', grant.message)

    try {
      const result = await typePreview(session.id, { selector, text, submit })
      return textResult(JSON.stringify({ url: session.url, ...result }))
    } catch (err) {
      return textResult(`Failed to type in the preview: ${errMessage(err)}`, true)
    }
  }
})
