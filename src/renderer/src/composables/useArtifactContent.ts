import { ref, watch, type Ref } from 'vue'

/**
 * Read an artifact version's text into the renderer (WS14-6).
 *
 * The `html` type never comes through here — it is served to a WebContentsView
 * over the `kleron-artifact://` scheme and the renderer never sees its bytes.
 * Every inline type (`svg`, `markdown`, `mermaid`) does: it needs the source in
 * hand to sanitize / parse / draw it.
 *
 * Passing `null` for either input parks the composable — that is the state
 * while the panel's entry is still hydrating.
 */
export function useArtifactContent(
  artifactId: Ref<string | null>,
  version: Ref<number | null>
): {
  content: Ref<string | null>
  loading: Ref<boolean>
  error: Ref<string | null>
  reload: () => Promise<void>
} {
  const content = ref<string | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  // A version switch (WS14-8) can outrun an in-flight read; only the newest
  // one is allowed to write.
  let seq = 0

  async function reload(): Promise<void> {
    const id = artifactId.value
    const v = version.value
    const mine = ++seq

    if (!id || !v) {
      content.value = null
      error.value = null
      loading.value = false
      return
    }

    loading.value = true
    try {
      const read = await window.api.artifactsReadVersion(id, v)
      if (mine !== seq) return
      content.value = read?.content ?? null
      error.value = read ? null : `Version ${v} of "${id}" is missing from the store.`
    } catch (e) {
      if (mine !== seq) return
      content.value = null
      error.value = e instanceof Error ? e.message : 'Failed to read the artifact file'
    } finally {
      if (mine === seq) loading.value = false
    }
  }

  watch([artifactId, version], () => void reload(), { immediate: true })

  return { content, loading, error, reload }
}
