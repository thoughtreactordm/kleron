// =============================================================================
// Browser Micro-Recording — In-Page Marquee & Outline Overlay (WS66-5, BR8)
// =============================================================================
// Self-contained Shadow DOM overlay script injected onto
// `window.__kleronRecordingOverlay` via CDP `Runtime.evaluate`.
//   - `startMarquee()`: transient full-viewport capture layer with live pixel
//     dimension pill and Escape/blur cancellation. Emits selections via
//     `window.__kleronRecordingEmit(...)`.
//   - `showRecordingOutline(rect)`: passive dashed border placed strictly
//     OUTSIDE `rect` (1px clearance outside the 2px border) so the outline
//     never bleeds into captured `webContents.capturePage(cropRect)` frames.
//   - `startCursorTracker()` / `stopCursorTracker()`: passive ring + dot cursor
//     indicator with expanding click ripples captured inside recorded frames.
//   - `clear()`: tears down listeners and removes the host element.
// =============================================================================

import { MICRO_RECORDING_MIN_REGION_PX } from '@shared/preview/recording'

export const RECORDING_OVERLAY_ID = '__kleron-recording-overlay'
export const RECORDING_BINDING_NAME = '__kleronRecordingEmit'

export const MICRO_RECORDING_OVERLAY_SCRIPT = `(() => {
  if (window.__kleronRecordingOverlay && window.__kleronRecordingOverlay.__version === 2) {
    return true;
  }

  const OVERLAY_ID = ${JSON.stringify(RECORDING_OVERLAY_ID)};
  const BINDING_NAME = ${JSON.stringify(RECORDING_BINDING_NAME)};
  const MIN_REGION = ${MICRO_RECORDING_MIN_REGION_PX};

  let currentTheme = {
    mode: 'dark',
    primaryHex: '#3b82f6',
    primaryStrongHex: '#60a5fa',
    primaryRgb: { r: 59, g: 130, b: 246 },
    surfaceHex: '#111827',
    surfaceElevatedHex: '#1f2937',
    borderHex: '#374151',
    textBaseHex: '#f9fafb',
    textMutedHex: '#9ca3af',
    onPrimaryHex: '#ffffff',
    fontSans: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    radius: '6px'
  };

  let hostEl = null;
  let shadowRoot = null;
  let styleEl = null;
  let marqueeCleanup = null;
  let cursorCleanup = null;
  let outlineEl = null;
  const rippleCleanups = new Set();

  function rgbCss(rgb, alpha) {
    const r = Number.isFinite(rgb && rgb.r) ? Math.max(0, Math.min(255, Math.round(rgb.r))) : 59;
    const g = Number.isFinite(rgb && rgb.g) ? Math.max(0, Math.min(255, Math.round(rgb.g))) : 130;
    const b = Number.isFinite(rgb && rgb.b) ? Math.max(0, Math.min(255, Math.round(rgb.b))) : 246;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  function buildStylesheet(t) {
    const scrim = t.mode === 'light' ? 'rgba(15,23,42,0.28)' : 'rgba(0,0,0,0.42)';
    return \`
      :host { all: initial; }
      .k-capture {
        position: fixed;
        inset: 0;
        pointer-events: auto;
        cursor: crosshair;
        user-select: none;
        touch-action: none;
        background: \${scrim};
        font-family: \${t.fontSans};
      }
      .k-capture.dragging {
        background: transparent;
      }
      .k-hint {
        position: fixed;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        padding: 6px 12px;
        border-radius: 9999px;
        background: \${t.surfaceElevatedHex};
        color: \${t.textBaseHex};
        border: 1px solid \${t.borderHex};
        font-family: \${t.fontSans};
        font-size: 12px;
        font-weight: 500;
        line-height: 1.25;
        box-shadow: 0 8px 24px rgba(0,0,0,0.32);
        pointer-events: none;
        white-space: nowrap;
      }
      .k-selection {
        position: fixed;
        box-sizing: border-box;
        border: 2px solid \${t.primaryStrongHex};
        background: \${rgbCss(t.primaryRgb, 0.08)};
        box-shadow: 0 0 0 99999px \${scrim};
        pointer-events: none;
        display: none;
      }
      .k-dims {
        position: absolute;
        left: 0;
        top: -26px;
        padding: 2px 7px;
        border-radius: 4px;
        background: \${t.primaryHex};
        color: \${t.onPrimaryHex};
        font-family: \${t.fontMono};
        font-size: 11px;
        font-weight: 600;
        line-height: 1.3;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        box-shadow: 0 2px 8px rgba(0,0,0,0.28);
      }
      .k-dims.inside {
        top: 6px;
        left: 6px;
      }
      .k-outline {
        position: fixed;
        box-sizing: border-box;
        border: 2px dashed \${t.primaryStrongHex};
        pointer-events: none;
        border-radius: 2px;
        box-shadow: 0 0 0 1px \${rgbCss(t.primaryRgb, 0.25)};
      }
      .k-cursor {
        position: fixed;
        width: 18px;
        height: 18px;
        border-radius: 9999px;
        box-sizing: border-box;
        border: 2px solid \${t.primaryStrongHex};
        background: \${rgbCss(t.primaryRgb, 0.16)};
        box-shadow: 0 0 0 1px rgba(0,0,0,0.45);
        transform: translate(-50%, -50%);
        pointer-events: none;
        display: none;
        align-items: center;
        justify-content: center;
        transition: transform 80ms ease-out, background-color 80ms ease-out;
        z-index: 2;
      }
      .k-cursor.pressed {
        transform: translate(-50%, -50%) scale(0.82);
        background: \${rgbCss(t.primaryRgb, 0.34)};
      }
      .k-cursor-dot {
        width: 5px;
        height: 5px;
        border-radius: 9999px;
        box-sizing: border-box;
        background: \${t.primaryStrongHex};
        border: 1px solid \${t.onPrimaryHex};
      }
      @keyframes k-ripple-expand {
        from {
          width: 10px;
          height: 10px;
          opacity: 0.9;
        }
        to {
          width: 40px;
          height: 40px;
          opacity: 0;
        }
      }
      .k-ripple {
        position: fixed;
        width: 10px;
        height: 10px;
        border-radius: 9999px;
        box-sizing: border-box;
        border: 2.5px solid \${t.primaryStrongHex};
        box-shadow: 0 0 0 1px rgba(0,0,0,0.35);
        transform: translate(-50%, -50%);
        pointer-events: none;
        animation: k-ripple-expand 380ms ease-out forwards;
        z-index: 1;
      }
    \`;
  }

  function ensureHost() {
    if (hostEl && hostEl.isConnected && shadowRoot) {
      return shadowRoot;
    }
    const existing = document.getElementById(OVERLAY_ID);
    if (existing) existing.remove();
    hostEl = document.createElement('div');
    hostEl.id = OVERLAY_ID;
    hostEl.setAttribute('data-kleron-internal', 'true');
    hostEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    shadowRoot = hostEl.attachShadow({ mode: 'open' });
    styleEl = document.createElement('style');
    styleEl.textContent = buildStylesheet(currentTheme);
    shadowRoot.appendChild(styleEl);
    (document.documentElement || document.body).appendChild(hostEl);
    return shadowRoot;
  }

  function emit(payload) {
    try {
      const fn = window[BINDING_NAME];
      if (typeof fn === 'function') {
        fn(JSON.stringify(payload));
      }
    } catch {
      // Binding may have been torn down while cancelling.
    }
  }

  function teardownMarquee() {
    if (marqueeCleanup) {
      const fn = marqueeCleanup;
      marqueeCleanup = null;
      fn();
    }
  }

  function stopCursorTracker() {
    if (cursorCleanup) {
      const fn = cursorCleanup;
      cursorCleanup = null;
      fn();
    }
    for (const cleanup of Array.from(rippleCleanups)) {
      cleanup();
    }
    rippleCleanups.clear();
  }

  function removeOutline() {
    if (outlineEl) {
      outlineEl.remove();
      outlineEl = null;
    }
  }

  function maybeRemoveHost() {
    if (!marqueeCleanup && !outlineEl && !cursorCleanup && hostEl) {
      hostEl.remove();
      hostEl = null;
      shadowRoot = null;
      styleEl = null;
    }
  }

  function setTheme(theme) {
    if (!theme || typeof theme !== 'object') return;
    currentTheme = Object.assign({}, currentTheme, theme);
    if (styleEl) {
      styleEl.textContent = buildStylesheet(currentTheme);
    }
  }

  function startMarquee() {
    teardownMarquee();
    stopCursorTracker();
    removeOutline();
    const root = ensureHost();
    if (styleEl) styleEl.textContent = buildStylesheet(currentTheme);

    const capture = document.createElement('div');
    capture.className = 'k-capture';

    const hint = document.createElement('div');
    hint.className = 'k-hint';
    hint.textContent = 'Drag to select recording region \\u00b7 Esc to cancel';

    const selection = document.createElement('div');
    selection.className = 'k-selection';

    const dims = document.createElement('div');
    dims.className = 'k-dims';
    selection.appendChild(dims);

    capture.appendChild(selection);
    capture.appendChild(hint);
    root.appendChild(capture);

    let dragging = false;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let lastRect = { x: 0, y: 0, w: 0, h: 0 };

    function clampPoint(clientX, clientY) {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      return {
        x: Math.min(vw, Math.max(0, Math.round(clientX))),
        y: Math.min(vh, Math.max(0, Math.round(clientY)))
      };
    }

    function updateSelectionBox(x, y, w, h) {
      lastRect = { x, y, w, h };
      selection.style.display = 'block';
      selection.style.left = x + 'px';
      selection.style.top = y + 'px';
      selection.style.width = w + 'px';
      selection.style.height = h + 'px';
      dims.textContent = w + ' \\u00d7 ' + h + ' px';
      if (y < 32) {
        dims.classList.add('inside');
      } else {
        dims.classList.remove('inside');
      }
    }

    function cancel() {
      teardownMarquee();
      maybeRemoveHost();
      emit({ kind: 'marquee-cancelled' });
    }

    function onPointerDown(e) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const pt = clampPoint(e.clientX, e.clientY);
      dragging = true;
      activePointerId = e.pointerId;
      startX = pt.x;
      startY = pt.y;
      capture.classList.add('dragging');
      try {
        capture.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable for synthetic events.
      }
      updateSelectionBox(pt.x, pt.y, 0, 0);
    }

    function onPointerMove(e) {
      if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
      e.preventDefault();
      e.stopPropagation();
      const pt = clampPoint(e.clientX, e.clientY);
      const x = Math.min(startX, pt.x);
      const y = Math.min(startY, pt.y);
      const w = Math.abs(pt.x - startX);
      const h = Math.abs(pt.y - startY);
      updateSelectionBox(x, y, w, h);
    }

    function onPointerUp(e) {
      if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
      e.preventDefault();
      e.stopPropagation();
      dragging = false;
      activePointerId = null;
      try {
        capture.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer was already released.
      }
      const pt = clampPoint(e.clientX, e.clientY);
      const x = Math.min(startX, pt.x);
      const y = Math.min(startY, pt.y);
      const w = Math.abs(pt.x - startX);
      const h = Math.abs(pt.y - startY);
      lastRect = { x, y, w, h };

      if (w >= MIN_REGION && h >= MIN_REGION) {
        const payload = {
          kind: 'marquee-selected',
          rect: lastRect,
          viewport: { width: window.innerWidth, height: window.innerHeight }
        };
        teardownMarquee();
        maybeRemoveHost();
        emit(payload);
        return;
      }

      capture.classList.remove('dragging');
      selection.style.display = 'none';
      hint.textContent = 'Drag a region at least ' + MIN_REGION + '\\u00d7' + MIN_REGION + ' px \\u00b7 Esc to cancel';
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    }

    function onBlur() {
      cancel();
    }

    capture.addEventListener('pointerdown', onPointerDown, true);
    capture.addEventListener('pointermove', onPointerMove, true);
    capture.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);

    marqueeCleanup = () => {
      capture.removeEventListener('pointerdown', onPointerDown, true);
      capture.removeEventListener('pointermove', onPointerMove, true);
      capture.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      capture.remove();
    };
  }

  function showRecordingOutline(rect) {
    if (!rect || rect.w <= 0 || rect.h <= 0) return;
    teardownMarquee();
    const root = ensureHost();
    if (styleEl) styleEl.textContent = buildStylesheet(currentTheme);
    removeOutline();

    const el = document.createElement('div');
    el.className = 'k-outline';
    // Placed strictly outside the captured cropRect (2px border + 1px gap).
    el.style.left = Math.round(rect.x - 3) + 'px';
    el.style.top = Math.round(rect.y - 3) + 'px';
    el.style.width = Math.round(rect.w + 6) + 'px';
    el.style.height = Math.round(rect.h + 6) + 'px';
    root.appendChild(el);
    outlineEl = el;
  }

  function startCursorTracker() {
    stopCursorTracker();
    const root = ensureHost();
    if (styleEl) styleEl.textContent = buildStylesheet(currentTheme);

    const cursorEl = document.createElement('div');
    cursorEl.className = 'k-cursor';
    const dotEl = document.createElement('div');
    dotEl.className = 'k-cursor-dot';
    cursorEl.appendChild(dotEl);
    root.appendChild(cursorEl);

    function moveCursor(x, y) {
      cursorEl.style.left = Math.round(x) + 'px';
      cursorEl.style.top = Math.round(y) + 'px';
      cursorEl.style.display = 'flex';
    }

    function hideCursor() {
      cursorEl.style.display = 'none';
      cursorEl.classList.remove('pressed');
    }

    function spawnRipple(x, y) {
      const ripple = document.createElement('div');
      ripple.className = 'k-ripple';
      ripple.style.left = Math.round(x) + 'px';
      ripple.style.top = Math.round(y) + 'px';
      root.appendChild(ripple);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearTimeout(timer);
        ripple.removeEventListener('animationend', cleanup);
        ripple.remove();
        rippleCleanups.delete(cleanup);
      };
      const timer = setTimeout(cleanup, 450);
      ripple.addEventListener('animationend', cleanup);
      rippleCleanups.add(cleanup);
    }

    function onPointerMove(e) {
      moveCursor(e.clientX, e.clientY);
      if (e.buttons !== 0) {
        cursorEl.classList.add('pressed');
      } else {
        cursorEl.classList.remove('pressed');
      }
    }

    function onPointerDown(e) {
      moveCursor(e.clientX, e.clientY);
      cursorEl.classList.add('pressed');
      spawnRipple(e.clientX, e.clientY);
    }

    function onPointerUp() {
      cursorEl.classList.remove('pressed');
    }

    function onMouseLeave() {
      hideCursor();
    }

    function onBlur() {
      hideCursor();
    }

    const docEl = document.documentElement;
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointerUp, { capture: true, passive: true });
    window.addEventListener('pointercancel', onPointerUp, { capture: true, passive: true });
    if (docEl) {
      docEl.addEventListener('mouseleave', onMouseLeave, { passive: true });
    }
    window.addEventListener('blur', onBlur);

    cursorCleanup = () => {
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      if (docEl) {
        docEl.removeEventListener('mouseleave', onMouseLeave);
      }
      window.removeEventListener('blur', onBlur);
      cursorEl.remove();
    };
  }

  function clear() {
    teardownMarquee();
    stopCursorTracker();
    removeOutline();
    maybeRemoveHost();
  }

  window.__kleronRecordingOverlay = {
    __version: 2,
    setTheme,
    startMarquee,
    showRecordingOutline,
    startCursorTracker,
    stopCursorTracker,
    clear
  };
  return true;
})();`
