/**
 * Clipboard access for the renderer, with fallbacks.
 *
 * Tier 1 is Electron's native clipboard over IPC. It is the load-bearing path:
 * it runs in the main process, so it is unaffected by Chromium's permission
 * model (which `WindowManager`'s permission handlers constrain) and by the
 * document-focus rules the async web API enforces. Tiers 2 and 3 only matter in
 * frames without the preload bridge.
 *
 * `clipboard.writeText()` returns void, so "the IPC call did not throw" is not
 * proof the OS accepted the write — notably on Linux/Wayland, where compositors
 * can reject writes from an unfocused surface. The main-process handler
 * therefore reads the value back and reports a real boolean, so callers that
 * show a success affirmation only show it when the clipboard actually changed.
 */

export async function copyToClipboard(text: string): Promise<boolean> {
  if (window.api?.clipboardWriteText) {
    try {
      if (await window.api.clipboardWriteText(text)) return true
      console.warn('[clipboard] Native copy did not take effect, trying web clipboard')
    } catch (err) {
      console.warn('[clipboard] Native IPC copy failed, attempting web clipboard fallback:', err)
    }
  }

  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch (err) {
    console.warn('[clipboard] Web clipboard failed, attempting execCommand fallback:', err)
  }

  // Last resort. execCommand('copy') requires a focused selection, which means
  // stealing focus — so restore it afterwards or the caller loses their caret.
  const previouslyFocused = document.activeElement as HTMLElement | null
  try {
    const textArea = document.createElement('textarea')
    textArea.value = text
    textArea.style.position = 'fixed'
    textArea.style.left = '-9999px'
    textArea.style.top = '0'
    textArea.setAttribute('readonly', '')
    document.body.appendChild(textArea)
    textArea.focus()
    textArea.select()
    const successful = document.execCommand('copy')
    document.body.removeChild(textArea)
    return successful
  } catch (err) {
    console.error('[clipboard] All clipboard fallbacks failed:', err)
    return false
  } finally {
    previouslyFocused?.focus?.()
  }
}

/** Read clipboard text. Returns '' when every path is unavailable or denied. */
export async function readFromClipboard(): Promise<string> {
  if (window.api?.clipboardReadText) {
    try {
      return await window.api.clipboardReadText()
    } catch (err) {
      console.warn('[clipboard] Native IPC read failed, attempting web clipboard fallback:', err)
    }
  }

  try {
    if (navigator?.clipboard?.readText) return await navigator.clipboard.readText()
  } catch (err) {
    console.warn('[clipboard] Web clipboard read failed:', err)
  }

  // There is no execCommand('paste') equivalent — Chromium removed it.
  return ''
}
