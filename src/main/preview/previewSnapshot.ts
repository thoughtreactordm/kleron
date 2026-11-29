// =============================================================================
// previewSnapshot — a pruned, text-legible accessibility tree (WS18-3).
// =============================================================================
// The perception path for vision-less local models, and the reason the
// screenshot tool can stay uncurated: a Codex/Ollama agent that can't see a PNG
// can still read "button 'Save'" and "textbox 'Email' = ''" out of the a11y
// tree. Built from CDP's Accessibility domain — the full tree by default, a
// subtree when a selector is given.
//
// The raw AX tree is a flat node list joined by childIds and thick with ignored
// wrapper nodes; this renders it as an indented outline, dropping ignored nodes
// (promoting their children) and capping the node count so a large app can't
// return a novel.
// =============================================================================

import { getPreviewSessionManager } from './PreviewSessionManager'

const CDP_TIMEOUT_MS = 10_000
/** Rendered-line ceiling — a large app's tree must not blow the tool result. */
const MAX_NODES = 400
/** Per-node name/value budget. */
const MAX_LABEL_CHARS = 120

export interface PreviewSnapshotResult {
  tree: string
  nodeCount: number
  truncated: boolean
  selector?: string
}

interface AxValue {
  value?: unknown
}
interface AxProperty {
  name: string
  value: AxValue
}
interface AxNode {
  nodeId: string
  ignored?: boolean
  role?: AxValue
  name?: AxValue
  value?: AxValue
  properties?: AxProperty[]
  childIds?: string[]
  backendDOMNodeId?: number
}

/** Properties worth surfacing when truthy — state an agent reasons about. */
const STATE_PROPS = new Set([
  'disabled',
  'checked',
  'selected',
  'expanded',
  'pressed',
  'required',
  'invalid',
  'focused',
  'readonly'
])

export async function capturePreviewSnapshot(
  sessionId: string,
  opts: { selector?: string } = {}
): Promise<PreviewSnapshotResult> {
  const manager = getPreviewSessionManager()
  const send = <T = unknown>(method: string, params?: object): Promise<T> =>
    withTimeout(manager.sendCommand<T>(sessionId, method, params), CDP_TIMEOUT_MS, method)

  await send('Accessibility.enable').catch(() => undefined) // already enabled; the tree fetch below reports real failures

  let nodes: AxNode[]
  let rootId: string | undefined

  if (opts.selector) {
    await send('DOM.enable').catch(() => undefined) // already enabled; getDocument below reports real failures
    const { root } = await send<{ root: { nodeId: number } }>('DOM.getDocument', { depth: 0 })
    const { nodeId } = await send<{ nodeId: number }>('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: opts.selector
    })
    if (!nodeId) {
      throw new Error(
        `No element matches selector ${JSON.stringify(opts.selector)} on the current page.`
      )
    }
    const { node: describe } = await send<{ node: { backendNodeId: number } }>('DOM.describeNode', {
      nodeId
    })
    const res = await send<{ nodes: AxNode[] }>('Accessibility.getPartialAXTree', {
      backendNodeId: describe.backendNodeId,
      fetchRelatives: true
    })
    nodes = res.nodes ?? []
    // The subtree's root is the node bound to our element; render from there.
    rootId = nodes.find((n) => n.backendDOMNodeId === describe.backendNodeId)?.nodeId
  } else {
    const res = await send<{ nodes: AxNode[] }>('Accessibility.getFullAXTree')
    nodes = res.nodes ?? []
  }

  if (nodes.length === 0) {
    return { tree: '(empty accessibility tree)', nodeCount: 0, truncated: false, ...sel(opts) }
  }

  const byId = new Map(nodes.map((n) => [n.nodeId, n]))
  const roots = rootId
    ? [rootId]
    : nodes.filter((n) => !nodes.some((p) => p.childIds?.includes(n.nodeId))).map((n) => n.nodeId)

  const lines: string[] = []
  let truncated = false
  const visited = new Set<string>()

  const walk = (id: string, depth: number): void => {
    if (truncated) return
    const node = byId.get(id)
    if (!node || visited.has(id)) return
    visited.add(id)

    // Ignored/InlineTextBox nodes are structural noise — skip the line but
    // promote their children so real content isn't hidden behind a wrapper.
    const skip = node.ignored || roleOf(node) === 'InlineTextBox'
    if (!skip) {
      if (lines.length >= MAX_NODES) {
        truncated = true
        return
      }
      lines.push('  '.repeat(depth) + renderNode(node))
    }
    const nextDepth = skip ? depth : depth + 1
    for (const childId of node.childIds ?? []) walk(childId, nextDepth)
  }

  for (const id of roots) walk(id, 0)

  return {
    tree: lines.join('\n'),
    nodeCount: lines.length,
    truncated,
    ...sel(opts)
  }
}

function sel(opts: { selector?: string }): { selector?: string } {
  return opts.selector ? { selector: opts.selector } : {}
}

function roleOf(node: AxNode): string {
  return (node.role?.value as string | undefined) ?? ''
}

function renderNode(node: AxNode): string {
  const role = roleOf(node) || 'node'
  const name = truncate(String(node.name?.value ?? ''), MAX_LABEL_CHARS)
  let line = role
  if (name) line += ` "${name}"`

  const rawValue = node.value?.value
  if (rawValue !== undefined && rawValue !== '' && rawValue !== name) {
    line += ` = ${JSON.stringify(truncate(String(rawValue), MAX_LABEL_CHARS))}`
  }

  const states: string[] = []
  for (const p of node.properties ?? []) {
    if (!STATE_PROPS.has(p.name)) continue
    const v = p.value?.value
    if (v === true) states.push(p.name)
    else if (v !== false && v != null && v !== '') states.push(`${p.name}=${String(v)}`)
  }
  if (states.length) line += ` [${states.join(', ')}]`
  return line
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms.`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer)) as Promise<T>
}
