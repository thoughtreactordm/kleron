// delegatorToolPolicy.ts — whether a session gets the diagnostic
// kleron_delegate_route tool (WS23-12). Electron-free (the tool handler files are not),
// so the gate is unit-tested directly.

export interface RoutePreviewGateInput {
  delegatorEnabled: boolean
  routerEnabled: boolean
  routePreviewToolEnabled: boolean
}

/**
 * Off unless the user opted in AND routing is live: without the router there
 * is nothing to preview, so the tool is left off the MCP list entirely rather
 * than registered and refusing.
 */
export function exposesRoutePreviewTool(g: RoutePreviewGateInput): boolean {
  return g.delegatorEnabled && g.routerEnabled && g.routePreviewToolEnabled
}
