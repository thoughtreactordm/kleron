// Clipboard access for the renderer, with fallbacks.
import { serializeError } from '@shared/diagnostics'
import { diagEvent } from '@renderer/diagnostics/install'

export async function copyToClipboard(text: string): Promise<boolean> {
  if (window.api?.clipboardWriteText) {
    try {
      if (await window.api.clipboardWriteText(text)) return true
      diagEvent(
        'clipboard',
        'native copy did not take effect; trying the web clipboard',
        undefined,
        'debug'
      )
    } catch (err) {
      diagEvent(
        'clipboard',
        'native IPC copy failed; trying the web clipboard fallback',
        {
          error: serializeError(err)
        },
        'debug'
      )
    }
  }

  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch (err) {
    diagEvent(
      'clipboard',
      'web clipboard failed; trying the execCommand fallback',
      {
        error: serializeError(err)
      },
      'debug'
    )
  }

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
    diagEvent(
      'clipboard',
      'all clipboard fallbacks failed',
      { error: serializeError(err) },
      'error'
    )
    return false
  } finally {
    previouslyFocused?.focus?.()
  }
}

export async function readFromClipboard(): Promise<string> {
  if (window.api?.clipboardReadText) {
    try {
      return await window.api.clipboardReadText()
    } catch (err) {
      diagEvent(
        'clipboard',
        'native IPC read failed; trying the web clipboard fallback',
        {
          error: serializeError(err)
        },
        'debug'
      )
    }
  }

  try {
    if (navigator?.clipboard?.readText) return await navigator.clipboard.readText()
  } catch (err) {
    diagEvent('clipboard', 'web clipboard read failed', { error: serializeError(err) }, 'warn')
  }

  // There is no execCommand('paste') equivalent — Chromium removed it.
  return ''
}
