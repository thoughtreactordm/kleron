// preview.ts — kleron_preview_* tools: session lifecycle, navigation, readback
// (screenshot / snapshot / console / network) and the gated evaluate/input tiers.

import { z } from 'zod'
import { broadcast } from '../services/windowBroadcast'
import { previewConfigService } from '../services/PreviewConfigService'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { describePreviewTarget, getPreviewTargetRoot } from '../preview/previewTarget'
import {
  PREVIEW_HIDDEN_ERROR,
  pickTargetSession,
  previewUnavailableError
} from '../preview/previewAgentState'
import { resolvePreviewNavigation } from '../preview/previewOrigin'
import { capturePreviewScreenshot } from '../preview/previewScreenshot'
import { capturePreviewSnapshot } from '../preview/previewSnapshot'
import { getPreviewReadback } from '../preview/previewReadback'
import { evaluate as cdpEvaluate, type CdpSession } from '../preview/cdp-wrappers'
import {
  clickPreview,
  hoverPreview,
  pressPreview,
  scrollPreview,
  setPreviewViewport,
  settlePreview,
  typePreview,
  waitForPreview
} from '../preview/previewInput'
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
  // Taking control back also gives the user their full-size page back.
  const session = targetPreviewSession()
  const manager = getPreviewSessionManager()
  if (session && manager.getViewportOverride(session.id)) {
    void manager.setViewportOverride(session.id, null).catch(() => {
      // the preview session may already be gone; restoring the viewport is advisory
    })
  }
}

/** Live preview sessions scoped to the preview target root (or all if none open). */
export function previewSessionsForProject(): PreviewSession[] {
  const projectRoot = getPreviewTargetRoot()
  const sessions = getPreviewSessionManager().list()
  return projectRoot ? sessions.filter((s) => s.projectRoot === projectRoot) : sessions
}

/** Broadcast that asks the renderer to show the Preview panel (WS18-7). */
const KLERON_OPEN_PREVIEW_CHANNEL = 'kleron:open-preview'

/**
 * The one session every preview tool targets: the target root's, preferring
 * ready > starting > sleeping (WS18-7 B5). See pickTargetSession.
 */
export function targetPreviewSession(): PreviewSession | null {
  return pickTargetSession(getPreviewSessionManager().list(), getPreviewTargetRoot())
}

/** The target session when it is ready, else null. */
export function readyPreviewSession(): PreviewSession | null {
  const session = targetPreviewSession()
  return session?.status === 'ready' ? session : null
}

/** Why the target session can't be used right now, or null when it is ready (D7). */
function unavailableReason(session: PreviewSession | null): string | null {
  const failure = session ? getPreviewSessionManager().getLastFailure(session.id) : null
  return previewUnavailableError(session, failure?.message)
}

/** The ready target session, or the isError result that says why not and what to do. */
function requireReadySession(): { session: PreviewSession } | { error: ToolResult } {
  const session = targetPreviewSession()
  const why = unavailableReason(session)
  if (why || !session) return { error: textResult(why ?? 'No preview is running.', true) }
  return { session }
}

/** Ask the renderer to show the Preview panel without taking focus from chat. */
function revealPreview(sessionId: string): void {
  broadcast(KLERON_OPEN_PREVIEW_CHANNEL, { sessionId })
}

/** How long a paint-dependent tool waits for the revealed panel to report a surface. */
const SURFACE_WAIT_MS = 8_000
/** A beat for Chromium to lay out and paint at the new size after a reveal. */
const REVEAL_PAINT_MS = 200

/**
 * Paint-dependent tools (screenshot, click, type) need a visible, non-zero
 * view (D6): a hidden or never-laid-out view paints nothing. Reveal the panel
 * and wait for the renderer to report one. Null when the view can paint.
 */
async function ensurePaintable(sessionId: string): Promise<ToolResult | null> {
  const manager = getPreviewSessionManager()
  if (manager.hasSurface(sessionId)) return null
  revealPreview(sessionId)
  if (!(await manager.waitForSurface(sessionId, SURFACE_WAIT_MS))) {
    return textResult(PREVIEW_HIDDEN_ERROR, true)
  }
  await new Promise((resolve) => setTimeout(resolve, REVEAL_PAINT_MS))
  return null
}

// ── Preview tools ──────────────────────────────────────────────────────────

/**
 * Short settle before an agent screenshot (WS18-5 / spec §3.4): give an
 * in-flight load or a just-applied HMR patch a beat to paint so the capture is
 * the current frame, not the pre-edit one. `settle` resolves once the DOM has
 * been quiet for SCREENSHOT_QUIET_MS and a frame painted (WS18-13), capped here.
 * The quiet window is longer than an input settle's because an HMR patch can
 * land a beat after the agent's edit.
 */
const SCREENSHOT_SETTLE_MS = 600
const SCREENSHOT_QUIET_MS = 250

/**
 * Cap on kleron_preview_start's wait for ready (D5). The agent CLIs abandon a
 * tool call at 60 s, and the approval prompt counts against that too.
 */
const START_WAIT_MS = 40_000

export const previewStatus = defineTool({
  name: 'kleron_preview_status',
  description:
    'Check whether the live preview of a web app (dev server) is running for the active folder, ' +
    'and whether that folder is previewable at all (`previewable`: web, unknown, native or none, ' +
    'with a `reason`). Returns the running state and the localhost URL when available.',
  inputSchema: {},
  gate: gatePreviewPanel,
  async handler() {
    const root = getPreviewTargetRoot()
    const target = root ? describePreviewTarget(root) : null
    const session = targetPreviewSession()
    const ready = session?.status === 'ready'
    const hint = unavailableReason(session)
    return textResult(
      JSON.stringify({
        running: ready,
        status: session?.status ?? 'idle',
        url: ready ? session.url : null,
        sessionId: session?.id ?? null,
        ...(hint ? { hint } : {}),
        root,
        previewable: target?.support.previewable ?? 'none',
        reason: target?.support.reason ?? 'No folder is open in Kleron.',
        framework: target?.support.framework ?? 'unknown',
        hasConfig: target?.hasConfig ?? false
      })
    )
  }
})

/** The refusal an agent gets for a folder it may not start a preview in (D2). */
function notPreviewableResult(support: { previewable: string; reason: string }): ToolResult {
  return textResult(
    `This folder is not a previewable web app (previewable: ${support.previewable}). ${support.reason} ` +
      'Nothing was started. If the user wants a preview here, they can configure a preview command ' +
      'in Settings → Preview.',
    true
  )
}

export const previewStart = defineTool({
  name: 'kleron_preview_start',
  description:
    'Make sure the live preview of a web app (dev server) in the active folder is up and visible: ' +
    'starts it, wakes it, or restarts it after a crash, shows the Preview panel, waits until the page ' +
    'is ready and returns its localhost URL. Safe to call when it is already running (that just shows ' +
    'it). Refuses folders that are not web apps (Electron/Tauri apps, CLIs, libraries) unless the user ' +
    'configured a preview command. Spawning a dev server asks for user approval.',
  inputSchema: {},
  gate: gatePreviewPanel,
  async handler(_args, ctx) {
    const startedAt = Date.now()
    const projectRoot = getPreviewTargetRoot()
    if (!projectRoot) return textResult('No folder is open in Kleron.', true)
    const manager = getPreviewSessionManager()
    const target = describePreviewTarget(projectRoot)
    let session = targetPreviewSession()

    // Reusing a ready, starting or sleeping session spawns nothing, so it needs
    // no prompt. A fresh session must pass the previewability gate (D2); an
    // existing one was started by the user or by an earlier gated start.
    const spawns = !session || !['ready', 'starting', 'sleeping'].includes(session.status)
    if (spawns) {
      if (!session && !target.trusted) return notPreviewableResult(target.support)
      const gate = await gateOr(
        ctx,
        'kleron_preview_start',
        { projectRoot },
        'Agent wants to start the live preview'
      )
      if ('error' in gate) return gate.error
      if (!gate.allowed) return declined('start the preview', gate.message)
    }

    try {
      if (!session) {
        // A saved config is the user's chosen command; detection is the fallback.
        const config = previewConfigService.getSavedActive(projectRoot)
        const devCommand = config?.command ?? target.support.devCommand
        if (!devCommand) return notPreviewableResult(target.support)
        session = manager.create({
          worktreeId: `kleron-mcp-${ctx.conversationId}`,
          projectRoot,
          devCommand,
          cwd: config?.cwd,
          env: config?.env,
          projectSupport: target.support
        })
      }
      if (session.status === 'sleeping') session = await manager.wake(session.id)
      else if (session.status === 'crashed') session = await manager.restart(session.id)
      else if (session.status === 'idle' || session.status === 'stopped') {
        session = await manager.start(session.id)
      }

      revealPreview(session.id)
      if (session.status === 'starting') {
        const remaining = START_WAIT_MS - (Date.now() - startedAt)
        session = (await manager.waitForStartup(session.id, remaining)) ?? session
      }

      const result = {
        url: session.status === 'ready' ? session.url : null,
        status: session.status,
        sessionId: session.id,
        previewable: target.support.previewable
      }
      if (session.status === 'ready') return textResult(JSON.stringify(result))
      if (session.status === 'starting') {
        return textResult(
          JSON.stringify({
            ...result,
            hint:
              `The dev server has not printed its URL after ${Math.round(START_WAIT_MS / 1000)} s. ` +
              'It is still starting: poll kleron_preview_status rather than calling start again.'
          })
        )
      }
      return textResult(unavailableReason(session) ?? `The preview is ${session.status}.`, true)
    } catch (err) {
      // surfaced: becomes the tool's error result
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
    const ready = requireReadySession()
    if ('error' in ready) return ready.error
    const { session } = ready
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
      const result = await getPreviewSessionManager().navigate(session.id, resolved.url, {
        busy: () => getPreviewReadback().networkBusy(session.id)
      })
      return textResult(JSON.stringify(result))
    } catch (err) {
      // surfaced: becomes the tool's error result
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
    const ready = requireReadySession()
    if ('error' in ready) return ready.error
    const { session } = ready
    try {
      const info = getPreviewSessionManager().current(session.id)
      return textResult(JSON.stringify({ running: true, ...info }))
    } catch (err) {
      // surfaced: becomes the tool's error result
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
    const ready = requireReadySession()
    if ('error' in ready) return ready.error
    const { session } = ready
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
      const result = await getPreviewSessionManager().reload(session.id, {
        busy: () => getPreviewReadback().networkBusy(session.id)
      })
      return textResult(JSON.stringify(result))
    } catch (err) {
      // surfaced: becomes the tool's error result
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
    'Screenshot the live preview of the web app (dev server) and hand it back as an image, plus a ' +
    'temp-file path fallback for ' +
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
    const ready = requireReadySession()
    if ('error' in ready) return ready.error
    const { session } = ready
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_screenshot',
      { selector, fullPage },
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)
    const hidden = await ensurePaintable(session.id)
    if (hidden) return hidden

    try {
      // Fold the shared wait-for-ready into the shot so an edit → screenshot
      // sequence can't verify a stale frame (WS18-5 / spec §3.4). Best-effort:
      // settle throws only if the live view vanished, which capture handles.
      await settlePreview(session.id, SCREENSHOT_SETTLE_MS, SCREENSHOT_QUIET_MS).catch(
        () => undefined
      )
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
          // Says plainly when the image is not what was asked for (e.g. viewport
          // instead of full page).
          ...(shot.note ? { note: shot.note } : {}),
          // The shot was also posted to the chat as a visible image.
          postedToChat: true
        }),
        isError: false,
        images: [{ base64: shot.base64, mimeType: shot.mimeType }]
      }
    } catch (err) {
      // surfaced: becomes the tool's error result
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
    const ready = requireReadySession()
    if ('error' in ready) return ready.error
    const { session } = ready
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
      // surfaced: becomes the tool's error result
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
    const ready = requireReadySession()
    if ('error' in ready) return ready.error
    const { session } = ready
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
    const ready = requireReadySession()
    if ('error' in ready) return ready.error
    const { session } = ready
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
    const ready = requireReadySession()
    if ('error' in ready) return ready.error
    const { session } = ready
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
        // result is not JSON-serializable (circular, BigInt): fall back to its string form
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
      // surfaced: becomes the tool's error result
      return textResult(`Failed to evaluate in the preview: ${errMessage(err)}`, true)
    }
  }
})

// ── Waiting and viewport (WS18-13, observe tier) ─────────────────────────────

/** Default and cap for wait_for: the agent CLIs abandon a tool call at 60 s. */
const WAIT_FOR_DEFAULT_MS = 10_000
const WAIT_FOR_MAX_MS = 30_000

/**
 * The shared preamble of a tool that acts on the preview session: a ready
 * session, the tier's grant, and (for pointer and key input) a view that can
 * paint. Returns the refusal as a ToolResult, or runs `run`.
 */
async function withPreviewSession(
  ctx: KleronToolContext,
  opts: {
    tier: PreviewTier
    toolName: string
    toolInput: Record<string, unknown>
    prompt: string
    declinedWhat: string
    needsPaint?: boolean
  },
  run: (session: PreviewSession) => Promise<ToolResult>
): Promise<ToolResult> {
  const ready = requireReadySession()
  if ('error' in ready) return ready.error
  const { session } = ready
  const grant = await gatePreview(ctx, opts.tier, opts.toolName, opts.toolInput, opts.prompt)
  if ('error' in grant) return grant.error
  if (!grant.allowed) return declined(opts.declinedWhat, grant.message)
  if (opts.needsPaint) {
    const hidden = await ensurePaintable(session.id)
    if (hidden) return hidden
  }
  return run(session)
}

export const previewWaitFor = defineTool({
  name: 'kleron_preview_wait_for',
  description:
    'Wait until the live preview is in the state you want to look at, instead of sleeping: a CSS ' +
    '`selector` is visible, some `text` is visible on the page (or inside the selector), and/or the ' +
    'network is idle (`networkIdle`: no request in flight for 500 ms). `gone:true` waits for the ' +
    'selector/text to disappear instead (a spinner, a toast). Returns as soon as the condition holds; ' +
    'errors with what was missing after `timeoutMs` (default 10 s, max 30 s). Observe tier.',
  inputSchema: {
    selector: z.string().optional().describe('CSS selector that must match a visible element'),
    text: z
      .string()
      .optional()
      .describe(
        'Text that must be visible on the page, or inside the selector when both are given'
      ),
    gone: z
      .boolean()
      .optional()
      .describe('Wait for the selector/text to disappear instead of appear (default false)'),
    networkIdle: z
      .boolean()
      .optional()
      .describe('Also wait until no request has been in flight for 500 ms'),
    timeoutMs: z
      .number()
      .int()
      .min(0)
      .max(WAIT_FOR_MAX_MS)
      .optional()
      .describe(
        `Give up after this many ms (default ${WAIT_FOR_DEFAULT_MS}, max ${WAIT_FOR_MAX_MS})`
      )
  },
  gate: gatePreviewControl,
  async handler({ selector, text, gone, networkIdle, timeoutMs }, ctx) {
    return withPreviewSession(
      ctx,
      {
        tier: 'observe',
        toolName: 'kleron_preview_wait_for',
        toolInput: { selector, text, gone, networkIdle },
        prompt: PREVIEW_CONTROL_PROMPT,
        declinedWhat: 'control the preview'
      },
      async (session) => {
        try {
          const result = await waitForPreview(session.id, {
            selector,
            text,
            gone,
            networkIdle,
            timeoutMs: timeoutMs ?? WAIT_FOR_DEFAULT_MS
          })
          return textResult(JSON.stringify({ url: session.url, ...result }))
        } catch (err) {
          // surfaced: becomes the tool's error result
          return textResult(`Failed waiting on the preview: ${errMessage(err)}`, true)
        }
      }
    )
  }
})

export const previewViewport = defineTool({
  name: 'kleron_preview_viewport',
  description:
    'Resize the live preview page to check a responsive layout — e.g. width 375, height 812, ' +
    'mobile:true for a phone — then screenshot it. The page re-lays out at that size (media queries ' +
    'apply) without resizing the Preview panel. Pass reset:true when done to fill the panel again; ' +
    'the size otherwise stays until reset, a restart of the preview, or the user taking control back. ' +
    'Observe tier.',
  inputSchema: {
    width: z.number().int().min(50).max(4096).optional().describe('Viewport width in CSS px'),
    height: z.number().int().min(50).max(4096).optional().describe('Viewport height in CSS px'),
    deviceScaleFactor: z
      .number()
      .min(0)
      .max(4)
      .optional()
      .describe("Device pixel ratio, e.g. 3 for a modern phone (default: the display's own)"),
    mobile: z
      .boolean()
      .optional()
      .describe(
        'Emulate a mobile browser (default false): honours <meta name=viewport>, so a page without ' +
          'one lays out 980 px wide like a real phone. false applies the width directly'
      ),
    reset: z.boolean().optional().describe('Clear the emulation; width and height are ignored')
  },
  gate: gatePreviewControl,
  async handler({ width, height, deviceScaleFactor, mobile, reset }, ctx) {
    return withPreviewSession(
      ctx,
      {
        tier: 'observe',
        toolName: 'kleron_preview_viewport',
        toolInput: { width, height, deviceScaleFactor, mobile, reset },
        prompt: PREVIEW_CONTROL_PROMPT,
        declinedWhat: 'control the preview'
      },
      async (session) => {
        try {
          const result = await setPreviewViewport(session.id, {
            width,
            height,
            deviceScaleFactor,
            mobile,
            reset
          })
          return textResult(JSON.stringify({ url: session.url, ...result }))
        } catch (err) {
          // surfaced: becomes the tool's error result
          return textResult(`Failed to set the preview viewport: ${errMessage(err)}`, true)
        }
      }
    )
  }
})

// ── Input tier (WS18-4, WS18-13) ─────────────────────────────────────────────

const PREVIEW_INPUT_PROMPT =
  'Agent wants to click, type, press keys, hover and scroll in the live preview — this drives your ' +
  'running app (same origin only) and can hit real APIs and change real data, just as a user ' +
  'interacting with it would'

/** The grant/paint preamble every input tool shares. */
function inputToolOpts(
  toolName: string,
  toolInput: Record<string, unknown>
): Parameters<typeof withPreviewSession>[1] {
  return {
    tier: 'input',
    toolName,
    toolInput,
    prompt: PREVIEW_INPUT_PROMPT,
    declinedWhat: 'drive input in the preview',
    needsPaint: true
  }
}

export const previewClick = defineTool({
  name: 'kleron_preview_click',
  description:
    'Click an element in the live preview by CSS selector, dispatching a real mouse event (pointer + focus ' +
    'behaviour included, not a synthetic DOM click). The element is scrolled into view first. Fails without ' +
    'clicking if the selector matches nothing, matches many, or stays off-screen. Returns once the page has ' +
    'loaded or settled and painted. Verify the result with a screenshot. Input tier — the first input action ' +
    'of a session asks its own approval, separate from observe.',
  inputSchema: {
    selector: z
      .string()
      .describe(
        'CSS selector of the single element to click, e.g. "#save" or "button[type=submit]"'
      )
  },
  gate: gatePreviewInput,
  async handler({ selector }, ctx) {
    return withPreviewSession(
      ctx,
      inputToolOpts('kleron_preview_click', { selector }),
      async (session) => {
        try {
          const result = await clickPreview(session.id, { selector })
          return textResult(JSON.stringify({ url: session.url, ...result }))
        } catch (err) {
          // surfaced: becomes the tool's error result
          return textResult(`Failed to click in the preview: ${errMessage(err)}`, true)
        }
      }
    )
  }
})

export const previewType = defineTool({
  name: 'kleron_preview_type',
  description:
    'Type text into an element in the live preview by CSS selector. The element is focused with a real click, ' +
    'then the text is inserted as real input, so a framework controlled input (React/Vue) updates its ' +
    'component state — not just the DOM. Newlines and tabs are real Enter/Tab presses. clear:true empties the ' +
    'field first; submit:true presses Enter afterwards (form-then-submit); perKey:true sends every character ' +
    'as a key event, for pages that listen on keydown/keyup (slower). Verify with a screenshot. Input tier — ' +
    'the first input action of a session asks its own approval.',
  inputSchema: {
    selector: z.string().describe('CSS selector of the single field to type into'),
    text: z.string().describe('Text to type'),
    clear: z
      .boolean()
      .optional()
      .describe('Clear the field before typing (default false — text goes in at the caret)'),
    submit: z
      .boolean()
      .optional()
      .describe('Dispatch Enter after typing to submit the form (default false)'),
    perKey: z
      .boolean()
      .optional()
      .describe('Send one key event per character instead of inserting the text (default false)')
  },
  gate: gatePreviewInput,
  async handler({ selector, text, clear, submit, perKey }, ctx) {
    return withPreviewSession(
      ctx,
      inputToolOpts('kleron_preview_type', { selector, text, clear, submit }),
      async (session) => {
        try {
          const result = await typePreview(session.id, { selector, text, clear, submit, perKey })
          return textResult(JSON.stringify({ url: session.url, ...result }))
        } catch (err) {
          // surfaced: becomes the tool's error result
          return textResult(`Failed to type in the preview: ${errMessage(err)}`, true)
        }
      }
    )
  }
})

export const previewPress = defineTool({
  name: 'kleron_preview_press',
  description:
    'Press a key on whatever holds focus in the live preview: Tab / Shift+Tab through a form, Escape to close ' +
    'a dialog, Enter to submit, arrow keys in a menu or list, or a shortcut like Control+k. `key` is a key ' +
    'name (Enter, Tab, Escape, Backspace, Delete, Space, ArrowUp…, Home, End, PageUp, PageDown, F1–F12) or a ' +
    'single character, optionally as a chord ("Shift+Tab"). Returns the element focused afterwards. Input tier.',
  inputSchema: {
    key: z
      .string()
      .describe('Key name or single character, e.g. "Tab", "Escape", "a", "Shift+Tab"'),
    modifiers: z
      .array(z.enum(['Alt', 'Control', 'Meta', 'Shift']))
      .optional()
      .describe('Modifiers held during the press')
  },
  gate: gatePreviewInput,
  async handler({ key, modifiers }, ctx) {
    return withPreviewSession(
      ctx,
      inputToolOpts('kleron_preview_press', { key, modifiers }),
      async (session) => {
        try {
          const result = await pressPreview(session.id, { key, modifiers })
          return textResult(JSON.stringify({ url: session.url, ...result }))
        } catch (err) {
          // surfaced: becomes the tool's error result
          return textResult(`Failed to press a key in the preview: ${errMessage(err)}`, true)
        }
      }
    )
  }
})

export const previewHover = defineTool({
  name: 'kleron_preview_hover',
  description:
    'Move the pointer over an element in the live preview by CSS selector and leave it there, so hover-only ' +
    'UI opens — dropdown menus, tooltips, :hover styles — for a screenshot. The element is scrolled into view ' +
    'first; fails without moving if the selector matches nothing or many. Input tier.',
  inputSchema: {
    selector: z.string().describe('CSS selector of the single element to hover')
  },
  gate: gatePreviewInput,
  async handler({ selector }, ctx) {
    return withPreviewSession(
      ctx,
      inputToolOpts('kleron_preview_hover', { selector }),
      async (session) => {
        try {
          const result = await hoverPreview(session.id, { selector })
          return textResult(JSON.stringify({ url: session.url, ...result }))
        } catch (err) {
          // surfaced: becomes the tool's error result
          return textResult(`Failed to hover in the preview: ${errMessage(err)}`, true)
        }
      }
    )
  }
})

export const previewScroll = defineTool({
  name: 'kleron_preview_scroll',
  description:
    'Scroll the live preview with a real mouse wheel by `dy` CSS px (positive = down). Pass a `selector` to ' +
    'scroll inside that element (a nested scroll container); omit it to scroll the page. Real wheel input ' +
    'fires the scroll handlers that lazy lists and infinite feeds load on. Returns the page scroll offset ' +
    'afterwards. Input tier.',
  inputSchema: {
    dy: z.number().describe('Pixels to scroll vertically; negative scrolls up'),
    selector: z
      .string()
      .optional()
      .describe('CSS selector of the element to scroll over; omit for the page')
  },
  gate: gatePreviewInput,
  async handler({ dy, selector }, ctx) {
    return withPreviewSession(
      ctx,
      inputToolOpts('kleron_preview_scroll', { dy, selector }),
      async (session) => {
        try {
          const result = await scrollPreview(session.id, { selector, dy })
          return textResult(JSON.stringify({ url: session.url, ...result }))
        } catch (err) {
          // surfaced: becomes the tool's error result
          return textResult(`Failed to scroll the preview: ${errMessage(err)}`, true)
        }
      }
    )
  }
})
