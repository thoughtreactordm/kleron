;(function () {
  try {
    const mode = localStorage.getItem('kleron-color-mode')
    let dark = true
    if (mode === 'light') dark = false
    else if (mode === 'system') dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    document.documentElement.classList.toggle('dark', dark)
    document.documentElement.classList.toggle('light', !dark)
    // Replay the last applied theme tokens (applyTheme.ts) so the splash
    // and the first frame are already on the user's theme.
    const vars = JSON.parse(localStorage.getItem('kleron-theme-vars') || '{}')
    for (const name in vars) document.documentElement.style.setProperty(name, vars[name])
    // Panel spacing mode, derived from the cached gap like applyTheme does.
    const root = document.documentElement
    root.setAttribute(
      'data-panel-spacing',
      parseFloat(vars['--kleron-panel-gap-px']) > 0 ? 'spaced' : 'flush'
    )
    // Polish layer flags (polish.ts), replayed before first paint to avoid flashing.
    try {
      const polishRaw = localStorage.getItem('kleron-polish-flags')
      if (polishRaw) {
        const polish = JSON.parse(polishRaw)
        if (polish && typeof polish === 'object') {
          root.dataset.fxDepth = polish.depth ? 'on' : 'off'
          root.dataset.fxSheen = polish.sheen ? 'on' : 'off'
          root.dataset.fxGlass = polish.glass ? 'on' : 'off'
          const seeThrough = Boolean(
            window.api && window.api.glassWindowState && window.api.glassWindowState.seeThrough
          )
          const glassCanvas = polish.glassCanvas !== false
          root.dataset.fxGlassWindow = polish.glass && glassCanvas && seeThrough ? 'on' : 'off'
          if (
            typeof polish.glassCanvasOpacity === 'number' &&
            Number.isFinite(polish.glassCanvasOpacity)
          ) {
            const clamped = Math.max(0, Math.min(100, Math.round(polish.glassCanvasOpacity)))
            root.style.setProperty('--fx-canvas-opacity', clamped + '%')
          }
        }
      }
    } catch {
      /* ignore: corrupt or unavailable storage; live theme sync restores flags after boot */
    }
  } catch {
    /* storage blocked or unreadable — keep the class="dark" default */
  }
})()
