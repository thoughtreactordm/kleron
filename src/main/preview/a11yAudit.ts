// =============================================================================
// Browser — On-demand Accessibility Audit Engine (BR5)
// =============================================================================
// Runs an accessibility audit against the active Browser tab using:
//   1. Lazily injected `axe-core` (never loaded until an audit runs), saving
//      and restoring any existing `window.axe` global on the page.
//   2. CDP `Accessibility.getFullAXTree` for role/name enrichment and as a
//      fallback ruleset if axe injection/execution fails.
//   3. `source-binding.ts` parsing for ancestor `data-kleron-source` bindings,
//      normalized to workspace-relative POSIX paths when inside projectRoot.
//   4. Existing `cdp-wrappers.ts` `highlight()` for click-to-highlight.
// =============================================================================

import path from 'node:path'
import {
  classifyA11yCategory,
  type A11yAuditResult,
  type A11yFinding,
  type A11yHighlightRequest,
  type A11yImpact,
  type A11ySourceBinding
} from '@shared/preview/insights'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import { getPreviewSessionManager } from './PreviewSessionManager'
import { highlight as cdpHighlight, toPreviewError, type CdpSession } from './cdp-wrappers'
import { parseSourceBinding } from './source-binding'

const AUDIT_OWNER = 'a11y-audit'
const HIGHLIGHT_OWNER = 'a11y-highlight'
const MAX_FINDINGS = 200
const MAX_BACKEND_RESOLVES = 100
const AXE_EVAL_TIMEOUT_MS = 20_000
const AX_TREE_TIMEOUT_MS = 5_000
const MAX_SOURCE_DEPTH = 50
const SNIPPET_MAX_LEN = 400
const SHADOW_SEPARATOR = ' >>> '

const IMPACT_ORDER: Record<A11yImpact, number> = {
  critical: 0,
  serious: 1,
  moderate: 2,
  minor: 3
}

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'checkbox',
  'combobox',
  'menuitem',
  'radio',
  'switch',
  'searchbox',
  'tab'
])

interface RawAxeFinding {
  id: string
  ruleId: string
  impact: string
  tags: string[]
  summary: string
  failureSummary?: string
  helpUrl?: string
  selector: string
  snippet: string
  rect?: { x: number; y: number; width: number; height: number }
  rawSource?: string | null
  targetIndex: number
}

interface RawAxePayload {
  url: string
  passedRulesCount: number
  findings: RawAxeFinding[]
}

interface CdpAxNode {
  nodeId: string
  backendDOMNodeId?: number
  ignored?: boolean
  role?: { value?: unknown }
  name?: { value?: unknown }
}

interface CdpAxTreeResult {
  nodes?: CdpAxNode[]
}

interface CdpEvalResult<T> {
  result?: {
    type?: string
    value?: T
    objectId?: string
    description?: string
  }
  exceptionDetails?: {
    text?: string
    exception?: { description?: string }
  }
}

interface CdpPropertyDescriptor {
  name: string
  value?: { objectId?: string; type?: string }
}

interface CdpGetPropertiesResult {
  result?: CdpPropertyDescriptor[]
}

interface CdpDescribeNodeResult {
  node?: { backendNodeId?: number }
}

interface CdpResolveNodeResult {
  object?: { objectId?: string }
}

interface CdpRgba {
  r: number
  g: number
  b: number
  a: number
}

interface CdpHighlightConfig {
  showInfo: boolean
  showAccessibilityInfo: boolean
  showRulers: boolean
  showExtensionLines: boolean
  contentColor: CdpRgba
  paddingColor: CdpRgba
  borderColor: CdpRgba
  marginColor: CdpRgba
}

function buildHighlightConfig(impact?: A11yImpact): CdpHighlightConfig {
  let contentColor: CdpRgba = { r: 59, g: 130, b: 246, a: 0.28 }
  let borderColor: CdpRgba = { r: 37, g: 99, b: 235, a: 0.9 }
  if (impact === 'critical') {
    contentColor = { r: 239, g: 68, b: 68, a: 0.28 }
    borderColor = { r: 220, g: 38, b: 38, a: 0.9 }
  } else if (impact === 'serious') {
    contentColor = { r: 245, g: 158, b: 11, a: 0.28 }
    borderColor = { r: 217, g: 119, b: 6, a: 0.9 }
  }
  return {
    showInfo: true,
    showAccessibilityInfo: true,
    showRulers: false,
    showExtensionLines: false,
    contentColor,
    paddingColor: { r: 147, g: 196, b: 125, a: 0.2 },
    borderColor,
    marginColor: { r: 246, g: 178, b: 107, a: 0.2 }
  }
}

function emptyCounts(): Record<A11yImpact, number> {
  return { critical: 0, serious: 0, moderate: 0, minor: 0 }
}

function normalizeImpact(raw: string | undefined | null): A11yImpact {
  if (raw === 'critical' || raw === 'serious' || raw === 'moderate' || raw === 'minor') {
    return raw
  }
  return 'moderate'
}

function toPosixRelative(filePath: string, projectRoot: string | null | undefined): string {
  const normalized = filePath.replace(/\\/g, '/')
  if (!projectRoot) return normalized
  const resolvedRoot = path.resolve(projectRoot)
  const resolvedFile = path.resolve(filePath)
  const rel = path.relative(resolvedRoot, resolvedFile)
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.replace(/\\/g, '/')
  }
  return normalized
}

function parseBinding(
  rawSource: string | null | undefined,
  projectRoot: string | null | undefined
): A11ySourceBinding | undefined {
  const parsed = parseSourceBinding(rawSource)
  if (!parsed) return undefined
  return {
    file: toPosixRelative(parsed.file, projectRoot),
    line: parsed.line,
    column: parsed.column,
    ...(parsed.componentName ? { componentName: parsed.componentName } : {})
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    promise.then(
      (val) => {
        clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

function getLiveCdpSession(sessionId: string): {
  manager: ReturnType<typeof getPreviewSessionManager>
  cdp: CdpSession
} {
  const manager = getPreviewSessionManager()
  const session = manager.get(sessionId)
  if (!session) {
    throw toPreviewError(new Error(`No Browser session "${sessionId}"`), 'no_session')
  }
  if (session.status !== 'ready' || !session.debuggerAttached) {
    throw toPreviewError(
      new Error('The Browser debugger is not attached to the active tab.'),
      'detached'
    )
  }
  const cdp: CdpSession = {
    ...session,
    sendCommand: <T = unknown>(method: string, params?: object) =>
      manager.sendCommand(sessionId, method, params) as Promise<T>
  }
  return { manager, cdp }
}

async function releaseObjects(cdp: CdpSession, objectIds: string[]): Promise<void> {
  if (objectIds.length === 0) return
  await Promise.allSettled(
    objectIds.map((objectId) =>
      cdp.sendCommand('Runtime.releaseObject', { objectId }).catch(() => {
        // Object may already have been released on navigation or page teardown.
      })
    )
  )
}

async function ensureAxeInjected(cdp: CdpSession): Promise<void> {
  const probe = await cdp.sendCommand<CdpEvalResult<boolean>>('Runtime.evaluate', {
    expression: `typeof window.__kleronAxe?.run === 'function'`,
    returnByValue: true
  })
  if (probe?.result?.value === true) return

  const { getAxeSource } = await import('./axeSource')
  const axeSource = getAxeSource()
  const injectExpr = `(() => {
    const prev = Object.prototype.hasOwnProperty.call(window, 'axe')
      ? { had: true, value: window.axe }
      : { had: false, value: undefined };
    try {
      ${axeSource}
      const instance = window.axe;
      if (!instance || typeof instance.run !== 'function') {
        throw new Error('axe-core did not initialize window.axe.run');
      }
      Object.defineProperty(window, '__kleronAxe', {
        value: instance,
        configurable: true,
        enumerable: false,
        writable: true
      });
      return true;
    } finally {
      if (prev.had) {
        window.axe = prev.value;
      } else {
        try { delete window.axe; } catch { /* non-configurable global */ }
      }
    }
  })()`

  const injected = await withTimeout(
    cdp.sendCommand<CdpEvalResult<boolean>>('Runtime.evaluate', {
      expression: injectExpr,
      returnByValue: true
    }),
    AXE_EVAL_TIMEOUT_MS,
    'axe-core injection'
  )
  if (injected?.exceptionDetails) {
    throw new Error(
      injected.exceptionDetails.exception?.description ??
        injected.exceptionDetails.text ??
        'axe-core injection failed'
    )
  }
}

function buildAxeRunExpression(): string {
  return `(async () => {
    const axe = window.__kleronAxe;
    if (!axe || typeof axe.run !== 'function') {
      throw new Error('axe-core is not available on this page');
    }
    const results = await axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
      },
      resultTypes: ['violations', 'passes']
    });
    const flattenTarget = (target) => {
      if (!Array.isArray(target)) return target ? [String(target)] : [];
      const out = [];
      for (const entry of target) {
        if (Array.isArray(entry)) {
          for (const nested of entry) out.push(String(nested));
        } else if (entry !== null && entry !== undefined) {
          out.push(String(entry));
        }
      }
      return out;
    };
    const nextRoot = (el) => {
      if (el.shadowRoot) return el.shadowRoot;
      try {
        if (el.contentDocument) return el.contentDocument;
      } catch {
        // Cross-origin iframe; cannot inspect contentDocument.
      }
      return el;
    };
    const resolveTarget = (target) => {
      const parts = flattenTarget(target);
      if (parts.length === 0) return null;
      let root = document;
      let el = null;
      for (const sel of parts) {
        try {
          el = root.querySelector(sel);
        } catch {
          return null;
        }
        if (!el) return null;
        root = nextRoot(el);
      }
      return el;
    };
    const findSource = (el) => {
      let cur = el;
      let depth = 0;
      while (cur && depth <= ${MAX_SOURCE_DEPTH}) {
        if (cur.nodeType === 1 && cur.getAttribute) {
          const val = cur.getAttribute('data-kleron-source');
          if (val) return val;
        }
        cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
        depth += 1;
      }
      return null;
    };
    const targets = [];
    const findings = [];
    for (const violation of results.violations || []) {
      const nodes = violation.nodes || [];
      for (let i = 0; i < nodes.length; i += 1) {
        if (findings.length >= ${MAX_FINDINGS}) break;
        const node = nodes[i];
        const flatParts = flattenTarget(node.target);
        const selector =
          flatParts.length > 0 ? flatParts.join(${JSON.stringify(SHADOW_SEPARATOR)}) : '';
        const el = resolveTarget(node.target);
        const targetIndex = targets.length;
        targets.push(el);
        let rect;
        if (el && typeof el.getBoundingClientRect === 'function') {
          const r = el.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) {
            rect = {
              x: Math.round(r.x),
              y: Math.round(r.y),
              width: Math.round(r.width),
              height: Math.round(r.height)
            };
          }
        }
        const rawHtml = String(node.html || '');
        findings.push({
          id: violation.id + ':' + targetIndex,
          ruleId: String(violation.id || ''),
          impact: String(violation.impact || 'moderate'),
          tags: Array.isArray(violation.tags) ? violation.tags.map(String) : [],
          summary: String(violation.help || violation.description || violation.id || 'Accessibility issue'),
          failureSummary: node.failureSummary ? String(node.failureSummary) : undefined,
          helpUrl: violation.helpUrl ? String(violation.helpUrl) : undefined,
          selector,
          snippet: rawHtml.length > ${SNIPPET_MAX_LEN} ? rawHtml.slice(0, ${SNIPPET_MAX_LEN}) : rawHtml,
          rect,
          rawSource: el ? findSource(el) : null,
          targetIndex
        });
      }
      if (findings.length >= ${MAX_FINDINGS}) break;
    }
    Object.defineProperty(window, '__kleronA11yTargets', {
      value: targets,
      configurable: true,
      enumerable: false,
      writable: true
    });
    return {
      url: String(location.href || ''),
      passedRulesCount: Array.isArray(results.passes) ? results.passes.length : 0,
      findings
    };
  })()`
}

async function resolveTargetBackendNodeIds(
  cdp: CdpSession,
  limit: number
): Promise<Map<number, number>> {
  const map = new Map<number, number>()
  if (limit <= 0) return map
  const objectIdsToRelease: string[] = []
  try {
    const arrEval = await cdp.sendCommand<CdpEvalResult<unknown>>('Runtime.evaluate', {
      expression: 'window.__kleronA11yTargets',
      returnByValue: false
    })
    const arrObjectId = arrEval?.result?.objectId
    if (!arrObjectId) return map
    objectIdsToRelease.push(arrObjectId)

    const props = await cdp.sendCommand<CdpGetPropertiesResult>('Runtime.getProperties', {
      objectId: arrObjectId,
      ownProperties: true
    })
    const descriptors = (props?.result ?? []).filter((p) => {
      if (!/^\d+$/.test(p.name)) return false
      const idx = Number(p.name)
      return idx >= 0 && idx < limit && Boolean(p.value?.objectId)
    })

    for (const desc of descriptors) {
      const oid = desc.value?.objectId
      if (!oid) continue
      objectIdsToRelease.push(oid)
      try {
        const described = await cdp.sendCommand<CdpDescribeNodeResult>('DOM.describeNode', {
          objectId: oid
        })
        const backendNodeId = described?.node?.backendNodeId
        if (typeof backendNodeId === 'number' && backendNodeId > 0) {
          map.set(Number(desc.name), backendNodeId)
        }
      } catch {
        // Element may have been detached between axe.run() and DOM.describeNode().
      }
    }
  } finally {
    await releaseObjects(cdp, objectIdsToRelease)
  }
  return map
}

async function fetchAxTree(cdp: CdpSession): Promise<CdpAxNode[]> {
  try {
    const res = await withTimeout(
      cdp.sendCommand<CdpAxTreeResult>('Accessibility.getFullAXTree'),
      AX_TREE_TIMEOUT_MS,
      'Accessibility.getFullAXTree'
    )
    return Array.isArray(res?.nodes) ? res.nodes : []
  } catch {
    // AX tree enrichment is non-fatal when axe succeeds; callers fall back gracefully.
    return []
  }
}

function indexAxNodes(nodes: CdpAxNode[]): Map<number, { role?: string; name?: string }> {
  const index = new Map<number, { role?: string; name?: string }>()
  for (const node of nodes) {
    if (typeof node.backendDOMNodeId !== 'number' || node.backendDOMNodeId <= 0) continue
    const role = typeof node.role?.value === 'string' ? node.role.value : undefined
    const name = typeof node.name?.value === 'string' ? node.name.value : undefined
    if (role || name) index.set(node.backendDOMNodeId, { role, name })
  }
  return index
}

function runCdpFallbackChecks(axNodes: CdpAxNode[]): A11yFinding[] {
  const findings: A11yFinding[] = []
  let hasMain = false

  for (const node of axNodes) {
    if (node.ignored) continue
    const role = typeof node.role?.value === 'string' ? node.role.value.toLowerCase() : ''
    const name = typeof node.name?.value === 'string' ? node.name.value.trim() : ''
    if (role === 'main') hasMain = true

    if (INTERACTIVE_ROLES.has(role) && !name && findings.length < MAX_FINDINGS) {
      findings.push({
        id: `cdp-unnamed-${role}:${node.nodeId}`,
        ruleId: `${role}-name`,
        impact: 'serious',
        category: 'aria',
        summary: `Interactive ${role} is missing an accessible name`,
        selector: `[role="${role}"]`,
        snippet: `<${role}>`,
        axRole: role,
        axName: name,
        ...(node.backendDOMNodeId ? { backendNodeId: node.backendDOMNodeId } : {})
      })
    } else if (role === 'heading' && !name && findings.length < MAX_FINDINGS) {
      findings.push({
        id: `cdp-empty-heading:${node.nodeId}`,
        ruleId: 'empty-heading',
        impact: 'moderate',
        category: 'headings',
        summary: 'Heading element has no accessible text',
        selector: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
        snippet: '<heading>',
        axRole: role,
        axName: name,
        ...(node.backendDOMNodeId ? { backendNodeId: node.backendDOMNodeId } : {})
      })
    }
  }

  if (!hasMain && axNodes.length > 0 && findings.length < MAX_FINDINGS) {
    findings.push({
      id: 'cdp-landmark-main:document',
      ruleId: 'landmark-one-main',
      impact: 'moderate',
      category: 'landmarks',
      summary: 'Document should have one main landmark',
      selector: 'body',
      snippet: '<body>'
    })
  }

  return findings
}

function sortAndCountFindings(findings: A11yFinding[]): {
  findings: A11yFinding[]
  counts: Record<A11yImpact, number>
} {
  const sorted = [...findings].sort((a, b) => {
    const impactDiff = IMPACT_ORDER[a.impact] - IMPACT_ORDER[b.impact]
    if (impactDiff !== 0) return impactDiff
    const ruleDiff = a.ruleId.localeCompare(b.ruleId)
    if (ruleDiff !== 0) return ruleDiff
    return a.selector.localeCompare(b.selector)
  })
  const counts = emptyCounts()
  for (const f of sorted) {
    counts[f.impact] += 1
  }
  return { findings: sorted, counts }
}

async function resolveElementObjectBySelector(
  cdp: CdpSession,
  selector: string
): Promise<string | null> {
  if (!selector.trim()) return null
  const expr = `(() => {
    const parts = ${JSON.stringify(selector.split(SHADOW_SEPARATOR))};
    let root = document;
    let el = null;
    for (const raw of parts) {
      const part = String(raw).trim();
      if (!part) return null;
      try {
        el = root.querySelector(part);
      } catch {
        return null;
      }
      if (!el) return null;
      if (el.shadowRoot) {
        root = el.shadowRoot;
      } else {
        let frameDoc = null;
        try {
          frameDoc = el.contentDocument || null;
        } catch {
          // Cross-origin iframe; stop descending.
        }
        root = frameDoc || el;
      }
    }
    return el;
  })()`
  const evaluated = await cdp.sendCommand<CdpEvalResult<unknown>>('Runtime.evaluate', {
    expression: expr,
    returnByValue: false
  })
  return evaluated?.result?.objectId ?? null
}

export async function runA11yAudit(sessionId: string): Promise<A11yAuditResult> {
  const startedAt = Date.now()
  const { manager, cdp } = getLiveCdpSession(sessionId)
  const tabId = cdp.activeTabId ?? null

  await Promise.all([
    manager.enableDomain(sessionId, 'Accessibility', AUDIT_OWNER),
    manager.enableDomain(sessionId, 'DOM', AUDIT_OWNER),
    manager.enableDomain(sessionId, 'Runtime', AUDIT_OWNER)
  ])

  try {
    let engine: A11yAuditResult['engine'] = 'axe+cdp'
    let url = cdp.url ?? ''
    let passedRulesCount = 0
    let findings: A11yFinding[] = []

    const axNodesPromise = fetchAxTree(cdp)

    try {
      await ensureAxeInjected(cdp)
      const evalRes = await withTimeout(
        cdp.sendCommand<CdpEvalResult<RawAxePayload>>('Runtime.evaluate', {
          expression: buildAxeRunExpression(),
          awaitPromise: true,
          returnByValue: true
        }),
        AXE_EVAL_TIMEOUT_MS,
        'axe-core run'
      )
      if (evalRes?.exceptionDetails) {
        throw new Error(
          evalRes.exceptionDetails.exception?.description ??
            evalRes.exceptionDetails.text ??
            'axe-core evaluation failed'
        )
      }
      const payload = evalRes?.result?.value
      if (!payload || !Array.isArray(payload.findings)) {
        throw new Error('axe-core returned an unexpected payload')
      }
      url = payload.url || url
      passedRulesCount = payload.passedRulesCount ?? 0

      const [axNodes, backendIdMap] = await Promise.all([
        axNodesPromise,
        resolveTargetBackendNodeIds(cdp, Math.min(payload.findings.length, MAX_BACKEND_RESOLVES))
      ])
      const axIndex = indexAxNodes(axNodes)

      findings = payload.findings.map((raw) => {
        const backendNodeId = backendIdMap.get(raw.targetIndex)
        const axInfo = backendNodeId !== undefined ? axIndex.get(backendNodeId) : undefined
        const sourceBinding = parseBinding(raw.rawSource, cdp.projectRoot)
        return {
          id: raw.id,
          ruleId: raw.ruleId,
          impact: normalizeImpact(raw.impact),
          category: classifyA11yCategory(raw.ruleId, raw.tags),
          summary: raw.summary,
          ...(raw.failureSummary ? { failureSummary: raw.failureSummary } : {}),
          ...(raw.helpUrl ? { helpUrl: raw.helpUrl } : {}),
          selector: raw.selector,
          snippet: raw.snippet,
          ...(raw.rect ? { rect: raw.rect } : {}),
          ...(axInfo?.role ? { axRole: axInfo.role } : {}),
          ...(axInfo?.name ? { axName: axInfo.name } : {}),
          ...(backendNodeId !== undefined ? { backendNodeId } : {}),
          ...(sourceBinding ? { sourceBinding } : {})
        }
      })
    } catch (axeErr) {
      console.warn('[a11yAudit] axe-core failed; falling back to CDP AX checks:', axeErr)
      const axNodes = await axNodesPromise
      engine = 'cdp-fallback'
      findings = runCdpFallbackChecks(axNodes)
    }

    const sorted = sortAndCountFindings(findings)
    const durationMs = Date.now() - startedAt
    const result: A11yAuditResult = {
      sessionId,
      tabId,
      url,
      auditedAt: Date.now(),
      durationMs,
      engine,
      findings: sorted.findings,
      counts: sorted.counts,
      passedRulesCount
    }

    getDiagnosticsLog().record({
      src: 'main',
      level: 'info',
      tag: 'browser:a11y-audit',
      msg: 'Accessibility audit completed',
      data: {
        sessionId,
        tabId,
        engine,
        count: result.findings.length,
        durationMs
      }
    })

    return result
  } catch (err) {
    getDiagnosticsLog().record({
      src: 'main',
      level: 'warn',
      tag: 'browser:a11y-audit-failed',
      msg: 'Accessibility audit failed',
      data: {
        sessionId,
        tabId,
        error: err instanceof Error ? err.message : String(err)
      }
    })
    throw err
  } finally {
    await Promise.allSettled([
      manager.disableDomain(sessionId, 'Accessibility', AUDIT_OWNER),
      manager.disableDomain(sessionId, 'DOM', AUDIT_OWNER),
      manager.disableDomain(sessionId, 'Runtime', AUDIT_OWNER)
    ])
  }
}

export async function highlightA11yTarget(
  sessionId: string,
  req: A11yHighlightRequest
): Promise<void> {
  const { manager, cdp } = getLiveCdpSession(sessionId)

  if ('clear' in req) {
    await cdp.sendCommand('Overlay.hideHighlight').catch(() => {
      // Best-effort hide; debugger may already have cleared the overlay.
    })
    await cdpHighlight(cdp, null).catch(() => {
      // Best-effort cleanup of any legacy CSS selection outline.
    })
    await Promise.allSettled([
      manager.disableDomain(sessionId, 'Overlay', HIGHLIGHT_OWNER),
      manager.disableDomain(sessionId, 'DOM', HIGHLIGHT_OWNER),
      manager.disableDomain(sessionId, 'Runtime', HIGHLIGHT_OWNER)
    ])
    return
  }

  // Hold DOM/Overlay/Runtime under HIGHLIGHT_OWNER until explicitly cleared:
  // Overlay.disable() immediately erases the compositor highlight.
  await Promise.all([
    manager.enableDomain(sessionId, 'DOM', HIGHLIGHT_OWNER),
    manager.enableDomain(sessionId, 'Overlay', HIGHLIGHT_OWNER),
    manager.enableDomain(sessionId, 'Runtime', HIGHLIGHT_OWNER)
  ])

  await cdp.sendCommand('DOM.getDocument', { depth: 0 }).catch(() => {
    // Best-effort DOM root initialization so resolveNode/highlightNode recognize document nodes.
  })

  let targetId: number | null =
    req.backendNodeId && req.backendNodeId > 0 ? req.backendNodeId : null
  let objectId: string | null = null

  try {
    if (targetId !== null) {
      try {
        const resolved = await cdp.sendCommand<CdpResolveNodeResult>('DOM.resolveNode', {
          backendNodeId: targetId
        })
        const oid = resolved?.object?.objectId
        if (typeof oid === 'string' && oid.length > 0) {
          objectId = oid
        } else {
          targetId = null
        }
      } catch (err) {
        const tagged = toPreviewError(err, 'internal')
        if (tagged.previewError.code !== 'node_gone') throw err
        // Stale backendNodeId after DOM update — retry by selector below.
        targetId = null
      }
    }

    if (!objectId) {
      const selectorObjId = await resolveElementObjectBySelector(cdp, req.selector)
      if (selectorObjId) {
        objectId = selectorObjId
        const described = await cdp.sendCommand<CdpDescribeNodeResult>('DOM.describeNode', {
          objectId
        })
        const id = described?.node?.backendNodeId
        if (typeof id === 'number' && id > 0) {
          targetId = id
        }
      }
    }

    if (!objectId || targetId === null) {
      throw toPreviewError(new Error('Could not find target element in the page.'), 'node_gone')
    }

    if (req.scrollIntoView !== false) {
      let scrolled = true
      await cdp
        .sendCommand('Runtime.callFunctionOn', {
          objectId,
          functionDeclaration:
            "function() { if (typeof this.scrollIntoView === 'function') this.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' }); }",
          returnByValue: true
        })
        .catch(() => {
          // Fall back to DOM.scrollIntoViewIfNeeded when callFunctionOn fails.
          scrolled = false
        })
      if (!scrolled) {
        await cdp
          .sendCommand('DOM.scrollIntoViewIfNeeded', { backendNodeId: targetId })
          .catch(() => {
            // Best-effort scroll; element may already be visible or non-scrollable.
          })
      }
    }

    await cdp.sendCommand('Overlay.highlightNode', {
      backendNodeId: targetId,
      highlightConfig: buildHighlightConfig(req.impact)
    })
  } finally {
    if (objectId) {
      await releaseObjects(cdp, [objectId])
    }
  }
}
