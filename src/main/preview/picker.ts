// Phase X — Preview Mode — Element Picker (WS-C)
import { recordDiagnostic } from '../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import type { PreviewSessionManager } from './PreviewSessionManager'
import type { PreviewError } from '@shared/preview/types'

const previewDrops = createRepeatCollapser(60_000)
function previewDrop(context: string, err?: unknown, data?: Record<string, unknown>): void {
  const { report, repeats } = previewDrops(context, Date.now())
  if (!report) return
  recordDiagnostic({
    level: 'debug',
    tag: 'preview:drop',
    msg: 'preview best-effort step failed',
    data: {
      context,
      ...data,
      ...(repeats ? { repeats } : {}),
      ...(err !== undefined ? { error: serializeError(err) } : {})
    }
  })
}

interface OverlayInspectNodeRequestedParams {
  backendNodeId: number
}

interface OverlayNodeHighlightRequestedParams {
  nodeId: number
}

interface DomDescribeNodeResult {
  node: { backendNodeId: number }
}

export interface PickerEventSink {
  onHover(payload: { backendNodeId: number }): void
  onPick(payload: { backendNodeId: number }): void
}

export class PickerError extends Error {
  readonly previewError: PreviewError
  constructor(code: PreviewError['code'], message: string) {
    super(`[picker] ${code}: ${message}`)
    this.previewError = { code, message }
  }
}

interface PickerState {
  unsubscribe: () => void

  lastHoverNodeId: number | null
}

export class PickerController {
  private readonly states = new Map<string, PickerState>()

  constructor(
    private readonly manager: PreviewSessionManager,
    private readonly sink: PickerEventSink
  ) {}

  async enterPicker(sessionId: string): Promise<void> {
    if (this.states.has(sessionId)) return

    try {
      await this.manager.enableDomain(sessionId, 'DOM', 'picker')
      await this.manager.enableDomain(sessionId, 'Overlay', 'picker')
    } catch (err) {
      throw wrapCdpError(err, 'internal', 'failed to enable DOM/Overlay domains')
    }

    let unsubscribe: () => void
    try {
      unsubscribe = this.manager.onCdpEvent(sessionId, (method, params) => {
        if (method === 'Overlay.inspectNodeRequested') {
          this.handleInspectNodeRequested(sessionId, params as OverlayInspectNodeRequestedParams)
        } else if (method === 'Overlay.nodeHighlightRequested') {
          void this.handleNodeHighlightRequested(
            sessionId,
            params as OverlayNodeHighlightRequestedParams
          )
        } else if (method === 'DOM.documentUpdated') {
          const state = this.states.get(sessionId)
          if (state) state.lastHoverNodeId = null
        }
      })
    } catch (err) {
      throw wrapCdpError(err, 'detached', 'failed to subscribe to CDP events')
    }
    this.states.set(sessionId, { unsubscribe, lastHoverNodeId: null })

    try {
      await this.manager.sendCommand(sessionId, 'Overlay.setInspectMode', {
        mode: 'searchForNode',
        highlightConfig: {
          showInfo: true,
          showRulers: false,
          showExtensionLines: false,
          contentColor: { r: 111, g: 168, b: 220, a: 0.3 },
          paddingColor: { r: 147, g: 196, b: 125, a: 0.3 },
          borderColor: { r: 255, g: 229, b: 153, a: 0.4 },
          marginColor: { r: 246, g: 178, b: 107, a: 0.25 }
        }
      })
    } catch (err) {
      try {
        unsubscribe()
      } catch (err) {
        previewDrop('picker.ts:unsubscribe', err)
      }
      this.states.delete(sessionId)
      throw wrapCdpError(err, 'cdp_error', 'Overlay.setInspectMode failed')
    }
  }

  async exitPicker(sessionId: string): Promise<void> {
    const state = this.states.get(sessionId)
    this.states.delete(sessionId)

    try {
      await this.manager.sendCommand(sessionId, 'Overlay.setInspectMode', {
        mode: 'none',
        highlightConfig: {}
      })
    } catch (err) {
      previewDrop('picker.ts:sendCommand', err)
    }
    try {
      await this.manager.sendCommand(sessionId, 'Overlay.hideHighlight')
    } catch (err) {
      previewDrop('picker.ts:sendCommand', err)
    }
    if (state) {
      try {
        state.unsubscribe()
      } catch (err) {
        previewDrop('picker.ts:unsubscribe', err)
      }
    }
  }

  forget(sessionId: string): void {
    const state = this.states.get(sessionId)
    if (!state) return
    this.states.delete(sessionId)
    try {
      state.unsubscribe()
    } catch (err) {
      previewDrop('picker.ts:unsubscribe', err)
    }
  }

  isPicking(sessionId: string): boolean {
    return this.states.has(sessionId)
  }

  private handleInspectNodeRequested(
    sessionId: string,
    params: OverlayInspectNodeRequestedParams
  ): void {
    this.sink.onPick({ backendNodeId: params.backendNodeId })

    void this.exitPicker(sessionId)
  }

  private async handleNodeHighlightRequested(
    sessionId: string,
    params: OverlayNodeHighlightRequestedParams
  ): Promise<void> {
    const state = this.states.get(sessionId)
    if (!state || state.lastHoverNodeId === params.nodeId) return
    state.lastHoverNodeId = params.nodeId
    try {
      const described = await this.manager.sendCommand<DomDescribeNodeResult>(
        sessionId,
        'DOM.describeNode',
        { nodeId: params.nodeId, depth: 0, pierce: false }
      )
      this.sink.onHover({ backendNodeId: described.node.backendNodeId })
    } catch {
      if (state.lastHoverNodeId === params.nodeId) state.lastHoverNodeId = null
    }
  }
}

function wrapCdpError(err: unknown, code: PreviewError['code'], prefix: string): PickerError {
  const message = err instanceof Error ? err.message : String(err)
  return new PickerError(code, `${prefix}: ${message}`)
}
