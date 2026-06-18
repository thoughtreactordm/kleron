export interface PopoutBounds {
  x: number
  y: number
  width: number
  height: number
}

/** Serialisable panel params carried through the pop-out round-trip. */
export type PopoutPanelParams = Record<string, unknown>

export interface PopoutWindowInfo {
  panelId: string
  bounds: PopoutBounds
}
