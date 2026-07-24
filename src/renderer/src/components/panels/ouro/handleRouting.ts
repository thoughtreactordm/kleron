// ---------------------------------------------------------------------------
// Dynamic handle routing — one port per side; edges face their peers
// ---------------------------------------------------------------------------

import { Position } from '@vue-flow/core'

/** Approximate Ouro node box — used when Vue Flow dimensions are not yet measured. */
export const OURO_NODE_SIZE = { width: 180, height: 56 } as const

export type HandleSide = 'left' | 'right' | 'top' | 'bottom'

export type HandleIds = {
  sourceHandle: `h-${HandleSide}`
  targetHandle: `h-${HandleSide}`
}

const SIDE_TO_POSITION: Record<HandleSide, Position> = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom
}

export function sideToPosition(side: HandleSide): Position {
  return SIDE_TO_POSITION[side]
}

/** Shared in/out port id for a side (ConnectionMode.Loose). */
export function handleId(side: HandleSide): `h-${HandleSide}` {
  return `h-${side}`
}

export function parseHandleSide(id: string | null | undefined): HandleSide | null {
  if (!id) return null
  const m = /^h-(left|right|top|bottom)$/.exec(id)
  return (m?.[1] as HandleSide | undefined) ?? null
}

type XY = { x: number; y: number }
type Box = XY & { width?: number; height?: number }

function centerOf(box: Box): XY {
  const w = box.width && box.width > 0 ? box.width : OURO_NODE_SIZE.width
  const h = box.height && box.height > 0 ? box.height : OURO_NODE_SIZE.height
  return { x: box.x + w / 2, y: box.y + h / 2 }
}

/** Dominant side of `to` relative to `from` (facing direction). */
export function facingSide(from: XY, to: XY): HandleSide {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'right' : 'left'
  }
  return dy >= 0 ? 'bottom' : 'top'
}

/**
 * Choose source/target handle ids so the edge leaves the side facing the peer
 * and enters on the opposite-facing side (e.g. loop-back on the right → exit left).
 */
export function pickHandleIds(source: Box, target: Box): HandleIds {
  const sc = centerOf(source)
  const tc = centerOf(target)
  return {
    sourceHandle: handleId(facingSide(sc, tc)),
    targetHandle: handleId(facingSide(tc, sc))
  }
}

export const HANDLE_SIDES: HandleSide[] = ['left', 'right', 'top', 'bottom']
