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
    document.documentElement.setAttribute(
      'data-panel-spacing',
      parseFloat(vars['--kleron-panel-gap-px']) > 0 ? 'spaced' : 'flush'
    )
  } catch {
    /* storage blocked or unreadable — keep the class="dark" default */
  }
})()
