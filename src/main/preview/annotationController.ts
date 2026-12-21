// =============================================================================
// Browser Review Tray — Annotation Controller (WS66-4, BR6 & BR7)
// =============================================================================
// Coordinates multi-DOM-node picking, highlighted-text capture, themed on-page
// numbered Shadow DOM pin overlays, Kleron-styled DOM hover pills, temporary
// scoped `::selection` styling, and scroll-to-target behavior over CDP.
//
// In-page helper code is installed idempotently on `window.__kleronAnnotations`
// and renders ALL overlays inside an open ShadowRoot (`pointer-events: none`)
// on `#__kleron-annotation-overlay`, tearing down the host and listeners when
// both the pin list and hover state are empty.
// =============================================================================

import type {
  AnnotationDomPickedEvent,
  AnnotationModeChangedEvent,
  AnnotationOverlayPin,
  AnnotationOverlayTheme,
  AnnotationTextCapturedEvent,
  BrowserAnnotateMode,
  BrowserAnnotationDomNode,
  BrowserAnnotationRect,
  CapturedTextHighlight,
  ScrollToAnnotationRequest
} from '@shared/preview/annotations'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import type { PreviewSessionManager } from './PreviewSessionManager'
import type { PickerController } from './picker'
import { parseAndNormalizeSourceBinding } from './source-binding'

const ANNOTATE_OWNER = 'browser-annotations'
const TEXT_BINDING_NAME = '__kleronAnnotationEmit'
const MAX_QUOTE_LEN = 4000
const MAX_HTML_SNIPPET_LEN = 600
const MAX_SOURCE_DEPTH = 50

export interface AnnotationEventSink {
  onDomPicked(event: AnnotationDomPickedEvent): void
  onTextCaptured(event: AnnotationTextCapturedEvent): void
  onModeChanged(event: AnnotationModeChangedEvent): void
}

interface RawDomNodeExtract {
  selector: string
  tag: string
  rect: BrowserAnnotationRect
  htmlSnippet: string
  rawSource: string | null
  pageUrl: string
}

interface RawHoverExtract {
  selector: string
  label: string
  width: number
  height: number
  rawSource: string | null
}

interface RawTextCapture {
  quote: string
  selector: string
  rect?: BrowserAnnotationRect
  rawSource: string | null
  pageUrl: string
}

interface RuntimeEvaluateResult<T> {
  result?: { value?: T }
  exceptionDetails?: { text?: string }
}

interface DomResolveNodeResult {
  object?: { objectId?: string }
}

interface BindingCalledParams {
  name?: string
  payload?: string
}

function safeRecordDiagnostic(
  level: 'info' | 'warn' | 'error',
  tag: string,
  msg: string,
  data?: Record<string, unknown>
): void {
  try {
    getDiagnosticsLog().record({ src: 'main', level, tag, msg, data })
  } catch {
    // Unit tests run without initializing the diagnostics log file.
  }
}

function sameRgb(
  a: AnnotationOverlayTheme['primaryRgb'] | undefined,
  b: AnnotationOverlayTheme['primaryRgb'] | undefined
): boolean {
  if (!a || !b) return false
  return a.r === b.r && a.g === b.g && a.b === b.b
}

/**
 * Self-contained in-page runtime installed onto `window.__kleronAnnotations`.
 * Avoids importing anything from outside the browser page realm.
 */
const IN_PAGE_HELPER_SCRIPT = `(() => {
  if (window.__kleronAnnotations && window.__kleronAnnotations.__version === 3) {
    return true;
  }

  const OVERLAY_ID = '__kleron-annotation-overlay';
  const SELECTION_STYLE_ID = '__kleron-annotation-selection-style';
  const MAX_DEPTH = ${MAX_SOURCE_DEPTH};
  const MAX_QUOTE = ${MAX_QUOTE_LEN};
  const MAX_SNIPPET = ${MAX_HTML_SNIPPET_LEN};
  const BINDING_NAME = ${JSON.stringify(TEXT_BINDING_NAME)};

  const DEFAULT_THEME = {
    mode: 'dark',
    primaryHex: '#3b82f6',
    primaryStrongHex: '#60a5fa',
    primaryRgb: { r: 59, g: 130, b: 246 },
    textHex: '#f59e0b',
    textStrongHex: '#fbbf24',
    textRgb: { r: 245, g: 158, b: 11 },
    surfaceHex: '#18181b',
    surfaceElevatedHex: '#27272a',
    borderHex: '#3f3f46',
    textBaseHex: '#f4f4f5',
    textMutedHex: '#a1a1aa',
    onPrimaryHex: '#ffffff',
    onTextHex: '#18181b',
    fontSans: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    radius: '6px'
  };

  let currentTheme = DEFAULT_THEME;
  let currentPins = [];
  let currentHover = null;
  let rafId = null;
  let listenersAttached = false;
  let textModeActive = false;
  let textTimer = null;

  function rgbCss(rgb, alpha) {
    const r = rgb && Number.isFinite(rgb.r) ? rgb.r : 59;
    const g = rgb && Number.isFinite(rgb.g) ? rgb.g : 130;
    const b = rgb && Number.isFinite(rgb.b) ? rgb.b : 246;
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  function clampedRadius(raw, maxPx) {
    const n = parseFloat(raw);
    if (!Number.isFinite(n) || n < 0) return '4px';
    const isRem = typeof raw === 'string' && raw.trim().endsWith('rem');
    const px = isRem ? n * 16 : n;
    return Math.min(maxPx, Math.max(0, px)) + 'px';
  }

  function isInsideOverlay(node) {
    let cur = node;
    while (cur) {
      if (
        cur.nodeType === 1 &&
        (cur.id === OVERLAY_ID ||
          cur.id === '__kleron-recording-overlay' ||
          cur.getAttribute?.('data-kleron-internal') === 'true')
      ) {
        return true;
      }
      if (cur.parentNode) {
        cur = cur.parentNode;
      } else if (cur.host) {
        cur = cur.host;
      } else {
        break;
      }
    }
    return false;
  }

  function resolveElement(selector) {
    if (!selector || typeof selector !== 'string') return null;
    const parts = selector.split(' >>> ');
    let root = document;
    let el = null;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i].trim();
      if (!part) return null;
      try {
        el = root.querySelector(part);
      } catch {
        return null;
      }
      if (!el) return null;
      if (i < parts.length - 1) {
        if (el.shadowRoot) {
          root = el.shadowRoot;
        } else {
          try {
            if (el.contentDocument) {
              root = el.contentDocument;
            } else {
              return null;
            }
          } catch {
            return null;
          }
        }
      }
    }
    return el;
  }

  function escapeIdent(val) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(val);
    }
    return String(val).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  }

  function countMatches(root, sel) {
    try {
      return root.querySelectorAll(sel).length;
    } catch {
      return 0;
    }
  }

  function buildSelectorInRoot(el, root) {
    if (el.id && el.id !== OVERLAY_ID) {
      const idSel = '#' + escapeIdent(el.id);
      if (countMatches(root, idSel) === 1) return idSel;
    }
    const testId = el.getAttribute && el.getAttribute('data-testid');
    if (testId) {
      const attrSel = '[data-testid="' + String(testId).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"') + '"]';
      if (countMatches(root, attrSel) === 1) return attrSel;
    }

    const segments = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== root) {
      const tag = cur.tagName.toLowerCase();
      if (cur.id && cur.id !== OVERLAY_ID) {
        const idSel = '#' + escapeIdent(cur.id);
        if (countMatches(root, idSel) === 1) {
          segments.unshift(idSel);
          break;
        }
      }
      const curTestId = cur.getAttribute && cur.getAttribute('data-testid');
      if (curTestId) {
        const attrSel = '[data-testid="' + String(curTestId).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"') + '"]';
        if (countMatches(root, attrSel) === 1) {
          segments.unshift(attrSel);
          break;
        }
      }

      let seg = tag;
      if (cur.classList && cur.classList.length > 0) {
        const good = [];
        for (let i = 0; i < cur.classList.length && good.length < 2; i++) {
          const cls = cur.classList[i];
          if (!cls || cls.length > 40) continue;
          if (/[:[\\]/]/.test(cls)) continue;
          good.push('.' + escapeIdent(cls));
        }
        if (good.length > 0) seg += good.join('');
      }

      const parent = cur.parentElement;
      if (parent) {
        let sameTagCount = 0;
        let index = 0;
        for (let i = 0; i < parent.children.length; i++) {
          const child = parent.children[i];
          if (child.tagName === cur.tagName) {
            sameTagCount++;
            if (child === cur) index = sameTagCount;
          }
        }
        if (sameTagCount > 1 && index > 0) {
          seg += ':nth-of-type(' + index + ')';
        }
      }

      segments.unshift(seg);
      const candidate = segments.join(' > ');
      if (countMatches(root, candidate) === 1) break;
      if (tag === 'body' || tag === 'html') break;
      cur = cur.parentElement;
    }
    return segments.join(' > ') || (el.tagName ? el.tagName.toLowerCase() : 'div');
  }

  function buildUniqueSelector(el) {
    if (!el || el.nodeType !== 1 || isInsideOverlay(el)) return 'body';
    const chain = [];
    let cur = el;
    let guard = 0;
    while (cur && guard < 12) {
      guard++;
      const rootNode = typeof cur.getRootNode === 'function' ? cur.getRootNode() : document;
      const root = rootNode && rootNode.nodeType === 11 ? rootNode : document;
      chain.unshift(buildSelectorInRoot(cur, root));
      if (root === document) break;
      cur = root.host || null;
    }
    return chain.join(' >>> ');
  }

  function shortElementLabel(el) {
    const tag = (el.tagName || 'div').toLowerCase();
    let label = tag;
    if (el.id && el.id !== OVERLAY_ID) {
      label += '#' + el.id;
    } else if (el.classList && el.classList.length > 0) {
      let added = 0;
      for (let i = 0; i < el.classList.length && added < 2; i++) {
        const cls = el.classList[i];
        if (!cls || cls.length > 28) continue;
        if (/[:[\\]/]/.test(cls)) continue;
        label += '.' + cls;
        added++;
      }
    }
    return label.length > 44 ? label.slice(0, 43) + '…' : label;
  }

  function findNearestSourceAttr(el) {
    let cur = el && el.nodeType === 1 ? el : el && el.parentElement ? el.parentElement : null;
    for (let i = 0; i < MAX_DEPTH && cur; i++) {
      if (cur.nodeType === 1 && cur.getAttribute) {
        const val = cur.getAttribute('data-kleron-source');
        if (val) return val;
      }
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else {
        const root = typeof cur.getRootNode === 'function' ? cur.getRootNode() : null;
        cur = root && root.host ? root.host : null;
      }
    }
    return null;
  }

  function compactHtmlSnippet(el, maxLen) {
    const cap = maxLen || MAX_SNIPPET;
    const raw = (el && typeof el.outerHTML === 'string' ? el.outerHTML : '').trim();
    if (!raw) return '';
    if (raw.length <= cap) return raw;
    const openEnd = raw.indexOf('>');
    if (openEnd < 0) return raw.slice(0, cap) + '…';
    const tag = (el.tagName || 'div').toLowerCase();
    const opening = raw.slice(0, openEnd + 1);
    const closing = '</' + tag + '>';
    const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
    const budget = Math.max(0, cap - opening.length - closing.length - 1);
    if (budget <= 0) return opening.slice(0, cap - 1) + '…';
    const inner = text.length > budget ? text.slice(0, budget) + '…' : text;
    return opening + inner + closing;
  }

  function roundRect(r) {
    return {
      x: Math.round(r.x),
      y: Math.round(r.y),
      w: Math.round(r.width),
      h: Math.round(r.height)
    };
  }

  function extractDomNode(el) {
    if (!el || el.nodeType !== 1 || isInsideOverlay(el)) return null;
    const rect = el.getBoundingClientRect();
    return {
      selector: buildUniqueSelector(el),
      tag: (el.tagName || 'div').toLowerCase(),
      rect: roundRect(rect),
      htmlSnippet: compactHtmlSnippet(el, MAX_SNIPPET),
      rawSource: findNearestSourceAttr(el),
      pageUrl: window.location.href
    };
  }

  function extractHoverInfo(el) {
    if (!el || el.nodeType !== 1 || isInsideOverlay(el)) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    return {
      selector: buildUniqueSelector(el),
      label: shortElementLabel(el),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      rawSource: findNearestSourceAttr(el)
    };
  }

  function findQuoteRects(container, quote) {
    if (!container || !quote) return [];
    const target = quote.trim();
    if (!target) return [];
    const nodes = [];
    let fullText = '';
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const val = node.nodeValue || '';
      nodes.push({ node, start: fullText.length, end: fullText.length + val.length });
      fullText += val;
    }
    const idx = fullText.indexOf(target);
    if (idx < 0) return [];
    const endIdx = idx + target.length;
    const startEntry = nodes.find((n) => idx >= n.start && idx < n.end);
    const endEntry = nodes.find((n) => endIdx > n.start && endIdx <= n.end);
    if (!startEntry || !endEntry) return [];
    try {
      const range = document.createRange();
      range.setStart(startEntry.node, idx - startEntry.start);
      range.setEnd(endEntry.node, endIdx - endEntry.start);
      return Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    } catch {
      return [];
    }
  }

  function syncSelectionStyle() {
    let styleEl = document.getElementById(SELECTION_STYLE_ID);
    if (!textModeActive) {
      if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
      return;
    }
    const t = currentTheme || DEFAULT_THEME;
    const isDark = t.mode === 'dark';
    const css =
      '::selection { background: ' +
      rgbCss(t.textRgb, isDark ? 0.38 : 0.32) +
      ' !important; color: inherit !important; }';
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = SELECTION_STYLE_ID;
      styleEl.setAttribute('data-kleron-internal', 'true');
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = css;
  }

  function getOrCreateOverlayRoot() {
    let host = document.getElementById(OVERLAY_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = OVERLAY_ID;
      host.setAttribute('data-kleron-internal', 'true');
      host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
      document.documentElement.appendChild(host);
    }
    return host.shadowRoot || host.attachShadow({ mode: 'open' });
  }

  function removeOverlay() {
    const host = document.getElementById(OVERLAY_ID);
    if (host && host.parentNode) host.parentNode.removeChild(host);
    if (listenersAttached) {
      window.removeEventListener('scroll', scheduleReposition, true);
      window.removeEventListener('resize', scheduleReposition);
      listenersAttached = false;
    }
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function ensureListeners() {
    if (listenersAttached) return;
    window.addEventListener('scroll', scheduleReposition, true);
    window.addEventListener('resize', scheduleReposition);
    listenersAttached = true;
  }

  function scheduleReposition() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      paintOverlay();
    });
  }

  function buildStylesheet(t) {
    const isDark = t.mode === 'dark';
    const boxRadius = clampedRadius(t.radius, 6);
    const pillRadius = clampedRadius(t.radius, 8);
    const shadow = isDark
      ? '0 4px 14px rgba(0, 0, 0, 0.45)'
      : '0 4px 14px rgba(0, 0, 0, 0.16)';
    return \`
      .k-pin-box {
        position: fixed;
        box-sizing: border-box;
        pointer-events: none;
        border-radius: \${boxRadius};
        border: 1.5px solid \${rgbCss(t.primaryRgb, 0.85)};
        background: \${rgbCss(t.primaryRgb, isDark ? 0.12 : 0.08)};
      }
      .k-pin-box.active {
        border-color: \${t.primaryStrongHex};
        background: \${rgbCss(t.primaryRgb, isDark ? 0.22 : 0.16)};
        box-shadow: 0 0 0 2px \${rgbCss(t.primaryRgb, 0.3)};
      }
      .k-text-rect {
        position: fixed;
        pointer-events: none;
        border-radius: 2px;
        background: \${rgbCss(t.textRgb, isDark ? 0.28 : 0.24)};
        border-bottom: 2px solid \${t.textHex};
      }
      .k-text-rect.active {
        background: \${rgbCss(t.textRgb, isDark ? 0.42 : 0.36)};
        border-bottom-color: \${t.textStrongHex};
        box-shadow: 0 0 0 1px \${rgbCss(t.textRgb, 0.5)};
      }
      .k-badge {
        position: fixed;
        pointer-events: none;
        min-width: 20px;
        height: 20px;
        padding: 0 5px;
        box-sizing: border-box;
        border-radius: 9999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font: 600 11px/1 \${t.fontSans};
        color: \${t.onPrimaryHex};
        background: \${t.primaryHex};
        box-shadow: 0 1px 4px rgba(0, 0, 0, \${isDark ? '0.45' : '0.24'}), 0 0 0 1.5px \${t.surfaceHex};
      }
      .k-badge.text {
        color: \${t.onTextHex};
        background: \${t.textHex};
      }
      .k-badge.active {
        transform: scale(1.1);
        box-shadow: 0 2px 8px rgba(0, 0, 0, \${isDark ? '0.55' : '0.3'}), 0 0 0 2px \${t.surfaceHex};
      }
      .k-hover-box {
        position: fixed;
        box-sizing: border-box;
        pointer-events: none;
        border-radius: \${boxRadius};
        border: 1.5px dashed \${t.primaryHex};
        background: \${rgbCss(t.primaryRgb, 0.06)};
      }
      .k-hover-pill {
        position: fixed;
        pointer-events: none;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        max-width: min(360px, calc(100vw - 8px));
        padding: 3px 8px;
        box-sizing: border-box;
        border-radius: \${pillRadius};
        background: \${t.surfaceElevatedHex};
        border: 1px solid \${t.borderHex};
        color: \${t.textBaseHex};
        font: 500 11px/1.25 \${t.fontMono};
        box-shadow: \${shadow};
        white-space: nowrap;
        overflow: hidden;
      }
      .k-hover-label {
        color: \${t.primaryStrongHex};
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .k-hover-size {
        color: \${t.textMutedHex};
        font-variant-numeric: tabular-nums;
        flex-shrink: 0;
      }
      .k-hover-src {
        color: \${t.textBaseHex};
        padding-left: 6px;
        border-left: 1px solid \${t.borderHex};
        overflow: hidden;
        text-overflow: ellipsis;
      }
    \`;
  }

  function paintOverlay() {
    const hasPins = Array.isArray(currentPins) && currentPins.length > 0;
    const hasHover = Boolean(currentHover && currentHover.selector);
    if (!hasPins && !hasHover) {
      removeOverlay();
      return;
    }

    ensureListeners();
    const shadow = getOrCreateOverlayRoot();
    shadow.innerHTML = '';

    const style = document.createElement('style');
    style.textContent = buildStylesheet(currentTheme || DEFAULT_THEME);
    shadow.appendChild(style);

    if (hasPins) {
      for (const pin of currentPins) {
        const targets = Array.isArray(pin.targets) ? pin.targets : [];
        for (const target of targets) {
          const el = resolveElement(target.selector);
          if (!el || !el.isConnected) continue;

          if (pin.kind === 'text-highlight') {
            let rects = findQuoteRects(el, target.quote);
            if (rects.length === 0) {
              const fallback = el.getBoundingClientRect();
              if (fallback.width === 0 && fallback.height === 0) continue;
              rects = [fallback];
            }
            for (const r of rects) {
              const mark = document.createElement('div');
              mark.className = pin.active ? 'k-text-rect active' : 'k-text-rect';
              mark.style.left = r.left + 'px';
              mark.style.top = r.top + 'px';
              mark.style.width = r.width + 'px';
              mark.style.height = r.height + 'px';
              shadow.appendChild(mark);
            }
            const first = rects[0];
            const badge = document.createElement('div');
            badge.className = pin.active ? 'k-badge text active' : 'k-badge text';
            badge.textContent = String(target.label);
            badge.style.left = Math.max(4, first.left - 10) + 'px';
            badge.style.top = Math.max(4, first.top - 12) + 'px';
            shadow.appendChild(badge);
          } else {
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            const box = document.createElement('div');
            box.className = pin.active ? 'k-pin-box active' : 'k-pin-box';
            box.style.left = r.left + 'px';
            box.style.top = r.top + 'px';
            box.style.width = r.width + 'px';
            box.style.height = r.height + 'px';
            shadow.appendChild(box);

            const badge = document.createElement('div');
            badge.className = pin.active ? 'k-badge active' : 'k-badge';
            badge.textContent = String(target.label);
            badge.style.left = Math.max(4, r.left - 10) + 'px';
            badge.style.top = Math.max(4, r.top - 10) + 'px';
            shadow.appendChild(badge);
          }
        }
      }
    }

    if (hasHover) {
      const el = resolveElement(currentHover.selector);
      if (el && el.isConnected) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 || r.height > 0) {
          const box = document.createElement('div');
          box.className = 'k-hover-box';
          box.style.left = r.left + 'px';
          box.style.top = r.top + 'px';
          box.style.width = r.width + 'px';
          box.style.height = r.height + 'px';
          shadow.appendChild(box);

          const pill = document.createElement('div');
          pill.className = 'k-hover-pill';

          const labelSpan = document.createElement('span');
          labelSpan.className = 'k-hover-label';
          labelSpan.textContent = String(currentHover.label || 'element');
          pill.appendChild(labelSpan);

          if (currentHover.sizeText) {
            const sizeSpan = document.createElement('span');
            sizeSpan.className = 'k-hover-size';
            sizeSpan.textContent = String(currentHover.sizeText);
            pill.appendChild(sizeSpan);
          }

          if (currentHover.sourceLabel) {
            const srcSpan = document.createElement('span');
            srcSpan.className = 'k-hover-src';
            srcSpan.textContent = String(currentHover.sourceLabel);
            pill.appendChild(srcSpan);
          }

          const top = r.top >= 28 ? r.top - 26 : Math.min(window.innerHeight - 26, r.bottom + 6);
          const left = Math.max(4, Math.min(r.left, window.innerWidth - 180));
          pill.style.left = left + 'px';
          pill.style.top = Math.max(4, top) + 'px';
          shadow.appendChild(pill);
        }
      }
    }
  }

  function setTheme(theme) {
    if (theme && typeof theme === 'object') {
      currentTheme = theme;
    }
    syncSelectionStyle();
    if ((currentPins && currentPins.length > 0) || currentHover) {
      paintOverlay();
    }
  }

  function renderPins(pins) {
    currentPins = Array.isArray(pins) ? pins : [];
    paintOverlay();
  }

  function setHover(hover) {
    currentHover = hover && hover.selector ? hover : null;
    paintOverlay();
  }

  function scrollToTarget(selector) {
    const el = resolveElement(selector);
    if (!el || !el.isConnected) return false;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    } catch {
      try {
        el.scrollIntoView();
      } catch {
        return false;
      }
    }
    scheduleReposition();
    return true;
  }

  function captureSelection() {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const rawText = sel.toString().trim();
    if (!rawText) return null;
    const range = sel.getRangeAt(0);
    const common = range.commonAncestorContainer;
    if (!common || isInsideOverlay(common)) return null;
    const el = common.nodeType === 1 ? common : common.parentElement;
    if (!el || isInsideOverlay(el)) return null;
    const quote = rawText.length > MAX_QUOTE ? rawText.slice(0, MAX_QUOTE) : rawText;
    const rect = range.getBoundingClientRect();
    const payload = {
      quote,
      selector: buildUniqueSelector(el),
      rect: rect.width > 0 || rect.height > 0 ? roundRect(rect) : undefined,
      rawSource: findNearestSourceAttr(el),
      pageUrl: window.location.href
    };
    try {
      sel.removeAllRanges();
    } catch {
      // Best-effort clear so the themed pin overlay replaces the transient selection.
    }
    return payload;
  }

  function scheduleTextCapture() {
    if (!textModeActive) return;
    if (textTimer !== null) clearTimeout(textTimer);
    // Defer one macrotask so double-/triple-click selection settles first.
    textTimer = setTimeout(() => {
      textTimer = null;
      if (!textModeActive) return;
      const payload = captureSelection();
      if (!payload) return;
      const emit = window[BINDING_NAME];
      if (typeof emit === 'function') {
        try {
          emit(JSON.stringify(payload));
        } catch {
          // Binding may be torn down during navigation or mode exit.
        }
      }
    }, 0);
  }

  function onMouseUp() {
    scheduleTextCapture();
  }

  function onKeyUp(e) {
    if (e && (e.shiftKey || e.key === 'Shift' || e.key === 'Enter')) {
      scheduleTextCapture();
    }
  }

  function setTextMode(enabled) {
    const next = Boolean(enabled);
    if (next === textModeActive) {
      syncSelectionStyle();
      return;
    }
    textModeActive = next;
    syncSelectionStyle();
    if (textTimer !== null) {
      clearTimeout(textTimer);
      textTimer = null;
    }
    if (next) {
      document.addEventListener('mouseup', onMouseUp, true);
      document.addEventListener('keyup', onKeyUp, true);
    } else {
      document.removeEventListener('mouseup', onMouseUp, true);
      document.removeEventListener('keyup', onKeyUp, true);
    }
  }

  window.__kleronAnnotations = {
    __version: 3,
    extractDomNode,
    extractHoverInfo,
    setTheme,
    renderPins,
    setHover,
    scrollToTarget,
    captureSelection,
    setTextMode
  };
  return true;
})()`

function normalizeTextCapture(
  raw: RawTextCapture,
  projectRoot?: string | null
): CapturedTextHighlight | null {
  const quote = typeof raw.quote === 'string' ? raw.quote.trim().slice(0, MAX_QUOTE_LEN) : ''
  const selector = typeof raw.selector === 'string' ? raw.selector.trim() : ''
  if (!quote || !selector) return null
  const sourceBinding = parseAndNormalizeSourceBinding(raw.rawSource, projectRoot)
  return {
    quote,
    selector,
    ...(raw.rect ? { rect: raw.rect } : {}),
    ...(sourceBinding ? { sourceBinding } : {}),
    ...(raw.pageUrl ? { pageUrl: raw.pageUrl } : {})
  }
}

export class BrowserAnnotationController {
  private readonly modes = new Map<string, BrowserAnnotateMode>()
  private readonly textUnsubscribers = new Map<string, () => void>()
  private readonly themes = new Map<string, AnnotationOverlayTheme>()
  private readonly hoverSeq = new Map<string, number>()

  constructor(
    private readonly manager: PreviewSessionManager,
    private readonly picker: PickerController,
    private readonly sink: AnnotationEventSink
  ) {}

  getMode(sessionId: string): BrowserAnnotateMode {
    return this.modes.get(sessionId) ?? 'off'
  }

  async setMode(
    sessionId: string,
    mode: BrowserAnnotateMode,
    theme?: AnnotationOverlayTheme
  ): Promise<void> {
    if (theme) this.themes.set(sessionId, theme)
    const effectiveTheme = theme ?? this.themes.get(sessionId)
    const prev = this.getMode(sessionId)
    if (prev === mode) {
      if (mode === 'dom' && effectiveTheme) {
        await this.picker.updateHighlightTheme(sessionId, effectiveTheme.primaryRgb)
      }
      if (effectiveTheme) {
        await this.pushThemeIfReady(sessionId, effectiveTheme)
      }
      return
    }

    // Tear down the prior mode cleanly before activating the next.
    if (prev === 'dom') {
      await this.clearHover(sessionId)
      if (this.picker.isMultiPicking(sessionId)) {
        await this.picker.exitPicker(sessionId)
      }
    }
    if (prev === 'text') {
      await this.disableTextMode(sessionId)
    }

    if (mode === 'off') {
      this.modes.delete(sessionId)
      this.sink.onModeChanged({ sessionId, mode: 'off' })
      return
    }

    if (mode === 'dom') {
      await this.picker.enterPicker(sessionId, {
        multi: true,
        ...(effectiveTheme ? { highlightRgb: effectiveTheme.primaryRgb } : {})
      })
      this.modes.set(sessionId, 'dom')
      if (effectiveTheme) {
        await this.pushThemeIfReady(sessionId, effectiveTheme)
      }
      this.sink.onModeChanged({ sessionId, mode: 'dom' })
      return
    }

    // Entering 'text' mode: claim DOM/Runtime, install binding, subscribe, enable listeners.
    await this.manager.enableDomain(sessionId, 'DOM', ANNOTATE_OWNER)
    await this.manager.enableDomain(sessionId, 'Runtime', ANNOTATE_OWNER)

    let unsubscribe: (() => void) | null = null
    try {
      await this.manager.sendCommand(sessionId, 'Runtime.addBinding', {
        name: TEXT_BINDING_NAME
      })
      unsubscribe = this.manager.onCdpEvent(sessionId, (method, params) => {
        if (method !== 'Runtime.bindingCalled') return
        if (this.getMode(sessionId) !== 'text') return
        const p = params as BindingCalledParams | undefined
        if (p?.name !== TEXT_BINDING_NAME || typeof p.payload !== 'string') return
        this.handleTextBindingPayload(sessionId, p.payload)
      })
      await this.ensureHelperInstalled(sessionId)
      const themeExpr = effectiveTheme
        ? `window.__kleronAnnotations.setTheme(${JSON.stringify(effectiveTheme)}); `
        : ''
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: `${themeExpr}window.__kleronAnnotations.setTextMode(true)`,
        returnByValue: true
      })
      this.textUnsubscribers.set(sessionId, unsubscribe)
      this.modes.set(sessionId, 'text')
      this.sink.onModeChanged({ sessionId, mode: 'text' })
    } catch (err) {
      if (unsubscribe) {
        try {
          unsubscribe()
        } catch {
          // Best-effort unsubscribe on failed activation.
        }
      }
      this.modes.delete(sessionId)
      this.sink.onModeChanged({ sessionId, mode: 'off' })
      throw err
    }
  }

  async handleMultiDomHover(sessionId: string, backendNodeId: number): Promise<void> {
    if (this.getMode(sessionId) !== 'dom') return
    const session = this.manager.get(sessionId)
    if (!session || session.status !== 'ready' || !session.debuggerAttached) return

    const seq = (this.hoverSeq.get(sessionId) ?? 0) + 1
    this.hoverSeq.set(sessionId, seq)

    let objectId: string | undefined
    try {
      await this.manager.enableDomain(sessionId, 'DOM', ANNOTATE_OWNER)
      await this.manager.enableDomain(sessionId, 'Runtime', ANNOTATE_OWNER)
      await this.ensureHelperInstalled(sessionId)
      if (this.hoverSeq.get(sessionId) !== seq || this.getMode(sessionId) !== 'dom') return

      const resolved = await this.manager.sendCommand<DomResolveNodeResult>(
        sessionId,
        'DOM.resolveNode',
        { backendNodeId }
      )
      objectId = resolved.object?.objectId
      if (!objectId || this.hoverSeq.get(sessionId) !== seq || this.getMode(sessionId) !== 'dom') {
        return
      }

      const evalRes = await this.manager.sendCommand<RuntimeEvaluateResult<RawHoverExtract | null>>(
        sessionId,
        'Runtime.callFunctionOn',
        {
          objectId,
          functionDeclaration:
            'function() { return window.__kleronAnnotations.extractHoverInfo(this); }',
          returnByValue: true
        }
      )
      if (this.hoverSeq.get(sessionId) !== seq || this.getMode(sessionId) !== 'dom') return
      const raw = evalRes.result?.value
      if (!raw || !raw.selector) {
        await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
          expression: 'window.__kleronAnnotations.setHover(null)',
          returnByValue: true
        })
        return
      }

      const parsed = parseAndNormalizeSourceBinding(raw.rawSource, session.projectRoot)
      const sourceLabel = parsed
        ? `${parsed.file.split('/').pop() ?? parsed.file}:${parsed.line}`
        : undefined
      const hoverPayload = {
        selector: raw.selector,
        label: raw.label,
        sizeText: `${raw.width}×${raw.height}`,
        ...(sourceLabel ? { sourceLabel } : {})
      }
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: `window.__kleronAnnotations.setHover(${JSON.stringify(hoverPayload)})`,
        returnByValue: true
      })
    } catch {
      // Hover pill updates are best-effort; transient detached nodes are skipped.
    } finally {
      if (objectId) {
        await this.manager
          .sendCommand(sessionId, 'Runtime.releaseObject', { objectId })
          .catch(() => {
            // Best-effort remote handle release; node or session may already be gone.
          })
      }
    }
  }

  async handleMultiDomPick(sessionId: string, backendNodeId: number): Promise<void> {
    const session = this.manager.get(sessionId)
    if (!session) return

    // Invalidate any in-flight hover so it never lands on top of a pick.
    this.hoverSeq.set(sessionId, (this.hoverSeq.get(sessionId) ?? 0) + 1)

    let objectId: string | undefined
    try {
      await this.manager.enableDomain(sessionId, 'DOM', ANNOTATE_OWNER)
      await this.manager.enableDomain(sessionId, 'Runtime', ANNOTATE_OWNER)
      await this.ensureHelperInstalled(sessionId)

      const resolved = await this.manager.sendCommand<DomResolveNodeResult>(
        sessionId,
        'DOM.resolveNode',
        { backendNodeId }
      )
      objectId = resolved.object?.objectId
      if (!objectId) {
        throw new Error(`node_gone: could not resolve backendNodeId=${backendNodeId}`)
      }

      const evalRes = await this.manager.sendCommand<
        RuntimeEvaluateResult<RawDomNodeExtract | null>
      >(sessionId, 'Runtime.callFunctionOn', {
        objectId,
        functionDeclaration:
          'function() { return window.__kleronAnnotations.extractDomNode(this); }',
        returnByValue: true
      })
      if (evalRes.exceptionDetails) {
        throw new Error(evalRes.exceptionDetails.text ?? 'extractDomNode failed')
      }
      const raw = evalRes.result?.value
      if (!raw || !raw.selector) return

      const sourceBinding = parseAndNormalizeSourceBinding(raw.rawSource, session.projectRoot)
      const node: BrowserAnnotationDomNode = {
        selector: raw.selector,
        tag: raw.tag || 'div',
        rect: raw.rect ?? { x: 0, y: 0, w: 0, h: 0 },
        htmlSnippet: (raw.htmlSnippet ?? '').slice(0, MAX_HTML_SNIPPET_LEN),
        backendNodeId,
        ...(sourceBinding ? { sourceBinding } : {})
      }

      this.sink.onDomPicked({
        sessionId,
        tabId: session.activeTabId ?? null,
        node,
        ...(raw.pageUrl ? { pageUrl: raw.pageUrl } : {})
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[browser:annotate] failed to extract DOM node', {
        sessionId,
        backendNodeId,
        error: message
      })
      safeRecordDiagnostic(
        'warn',
        'browser:annotate-error',
        'Failed to extract annotated DOM node',
        {
          sessionId,
          backendNodeId,
          error: message
        }
      )
    } finally {
      if (objectId) {
        await this.manager
          .sendCommand(sessionId, 'Runtime.releaseObject', { objectId })
          .catch(() => {
            // Best-effort remote handle release; node or session may already be gone.
          })
      }
    }
  }

  async captureCurrentTextSelection(sessionId: string): Promise<CapturedTextHighlight | null> {
    const session = this.manager.get(sessionId)
    if (!session || session.status !== 'ready' || !session.debuggerAttached) {
      return null
    }
    await this.manager.enableDomain(sessionId, 'Runtime', ANNOTATE_OWNER)
    await this.ensureHelperInstalled(sessionId)
    const evalRes = await this.manager.sendCommand<RuntimeEvaluateResult<RawTextCapture | null>>(
      sessionId,
      'Runtime.evaluate',
      {
        expression: 'window.__kleronAnnotations.captureSelection()',
        returnByValue: true
      }
    )
    if (evalRes.exceptionDetails) {
      throw new Error(evalRes.exceptionDetails.text ?? 'captureSelection failed')
    }
    const raw = evalRes.result?.value
    if (!raw) return null
    return normalizeTextCapture(raw, session.projectRoot)
  }

  async syncPins(
    sessionId: string,
    pins: AnnotationOverlayPin[],
    theme?: AnnotationOverlayTheme
  ): Promise<void> {
    const prevTheme = this.themes.get(sessionId)
    if (theme) this.themes.set(sessionId, theme)
    const effectiveTheme = theme ?? prevTheme

    if (
      theme &&
      this.getMode(sessionId) === 'dom' &&
      !sameRgb(prevTheme?.primaryRgb, theme.primaryRgb)
    ) {
      await this.picker.updateHighlightTheme(sessionId, theme.primaryRgb)
    }

    const session = this.manager.get(sessionId)
    if (!session || session.status !== 'ready' || !session.debuggerAttached) return

    await this.manager.enableDomain(sessionId, 'Runtime', ANNOTATE_OWNER)
    await this.ensureHelperInstalled(sessionId)
    const themeExpr = effectiveTheme
      ? `window.__kleronAnnotations.setTheme(${JSON.stringify(effectiveTheme)}); `
      : ''
    await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
      expression: `${themeExpr}window.__kleronAnnotations.renderPins(${JSON.stringify(pins)})`,
      returnByValue: true
    })
  }

  async scrollToTarget(sessionId: string, req: ScrollToAnnotationRequest): Promise<void> {
    const session = this.manager.get(sessionId)
    if (!session || session.status !== 'ready' || !session.debuggerAttached) return

    await this.manager.enableDomain(sessionId, 'Runtime', ANNOTATE_OWNER)
    await this.ensureHelperInstalled(sessionId)
    await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
      expression: `window.__kleronAnnotations.scrollToTarget(${JSON.stringify(req.selector)})`,
      returnByValue: true
    })
  }

  handleNavigated(sessionId: string): void {
    this.forget(sessionId)
  }

  forget(sessionId: string): void {
    this.hoverSeq.delete(sessionId)
    const unsub = this.textUnsubscribers.get(sessionId)
    if (unsub) {
      this.textUnsubscribers.delete(sessionId)
      try {
        unsub()
      } catch {
        // Best-effort cleanup on crash, swap, or navigation.
      }
    }
    const prev = this.modes.get(sessionId)
    if (prev && prev !== 'off') {
      this.modes.delete(sessionId)
      this.sink.onModeChanged({ sessionId, mode: 'off' })
    } else {
      this.modes.delete(sessionId)
    }
  }

  private async pushThemeIfReady(sessionId: string, theme: AnnotationOverlayTheme): Promise<void> {
    const session = this.manager.get(sessionId)
    if (!session || session.status !== 'ready' || !session.debuggerAttached) return
    try {
      await this.manager.enableDomain(sessionId, 'Runtime', ANNOTATE_OWNER)
      await this.ensureHelperInstalled(sessionId)
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: `window.__kleronAnnotations.setTheme(${JSON.stringify(theme)})`,
        returnByValue: true
      })
    } catch {
      // Session may be navigating or detached while updating overlay theme.
    }
  }

  private async clearHover(sessionId: string): Promise<void> {
    this.hoverSeq.set(sessionId, (this.hoverSeq.get(sessionId) ?? 0) + 1)
    try {
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: 'window.__kleronAnnotations && window.__kleronAnnotations.setHover(null)',
        returnByValue: true
      })
    } catch {
      // Session may already be navigated, crashed, or detached.
    }
  }

  private async disableTextMode(sessionId: string): Promise<void> {
    const unsub = this.textUnsubscribers.get(sessionId)
    if (unsub) {
      this.textUnsubscribers.delete(sessionId)
      try {
        unsub()
      } catch {
        // Best-effort unsubscribe when exiting text mode.
      }
    }
    try {
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: 'window.__kleronAnnotations && window.__kleronAnnotations.setTextMode(false)',
        returnByValue: true
      })
    } catch {
      // Session may already be navigated, crashed, or detached.
    }
  }

  private async ensureHelperInstalled(sessionId: string): Promise<void> {
    const res = await this.manager.sendCommand<RuntimeEvaluateResult<boolean>>(
      sessionId,
      'Runtime.evaluate',
      {
        expression: IN_PAGE_HELPER_SCRIPT,
        returnByValue: true
      }
    )
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text ?? 'Failed to install annotation helper')
    }
  }

  private handleTextBindingPayload(sessionId: string, payload: string): void {
    const session = this.manager.get(sessionId)
    if (!session) return
    try {
      const raw = JSON.parse(payload) as RawTextCapture
      const capture = normalizeTextCapture(raw, session.projectRoot)
      if (!capture) return
      this.sink.onTextCaptured({
        sessionId,
        tabId: session.activeTabId ?? null,
        capture
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[browser:annotate] invalid text capture payload', {
        sessionId,
        error: message
      })
      safeRecordDiagnostic(
        'warn',
        'browser:annotate-error',
        'Invalid text annotation payload from page',
        { sessionId, error: message }
      )
    }
  }
}
