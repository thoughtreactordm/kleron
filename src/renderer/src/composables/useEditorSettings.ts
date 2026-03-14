import { ref, watch, type Ref } from 'vue'

export type EditorTheme = 'vs' | 'vs-dark' | 'hc-black'

export interface EditorSettings {
  fontFamily: string
  fontSize: number
  theme: EditorTheme
}

const DEFAULT_FONT_FAMILY = 'Menlo, Monaco, Courier New, monospace'
const DEFAULT_FONT_SIZE = 14
const DEFAULT_THEME: EditorTheme = 'vs-dark'

// Module-level state shared across all composable instances
const fontFamily: Ref<string> = ref(DEFAULT_FONT_FAMILY)
const fontSize: Ref<number> = ref(DEFAULT_FONT_SIZE)
const theme: Ref<EditorTheme> = ref(DEFAULT_THEME)
let loaded = false
let debounceTimer: ReturnType<typeof setTimeout> | null = null

export function useEditorSettings() {
  async function load(): Promise<void> {
    if (loaded) return
    loaded = true
    const settings = (await window.api.storeGet('settings.editor')) as EditorSettings | null
    if (settings) {
      fontFamily.value = settings.fontFamily ?? DEFAULT_FONT_FAMILY
      fontSize.value = settings.fontSize ?? DEFAULT_FONT_SIZE
      theme.value = settings.theme ?? DEFAULT_THEME
    }
  }

  async function persist(): Promise<void> {
    await window.api.storeSet('settings.editor', {
      fontFamily: fontFamily.value,
      fontSize: fontSize.value,
      theme: theme.value
    })
  }

  function persistDebounced(): void {
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      persist()
      debounceTimer = null
    }, 300)
  }

  // Auto-persist on any change (font family debounced, others immediate)
  watch(theme, () => persist())
  watch(fontSize, () => persist())
  watch(fontFamily, () => persistDebounced())

  return { fontFamily, fontSize, theme, load }
}
