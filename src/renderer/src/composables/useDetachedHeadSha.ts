import { ref, watch, type Ref } from 'vue'

/**
 * The short SHA to show while `branch` reads `HEAD` (a detached checkout),
 * otherwise null. Kept current without the picker open: the trigger shows it.
 * A lookup that a newer branch value has overtaken is ignored.
 */
export function useDetachedHeadSha(branch: () => string | null | undefined): Ref<string | null> {
  const sha = ref<string | null>(null)
  watch(
    branch,
    (b, _previous, onCleanup) => {
      let stale = false
      onCleanup(() => {
        stale = true
      })
      if (b !== 'HEAD') {
        sha.value = null
        return
      }
      window.api
        .gitHeadSha()
        .then((head) => {
          if (!stale) sha.value = head ? head.slice(0, 7) : null
        })
        .catch(() => {
          if (!stale) sha.value = null
        })
    },
    { immediate: true }
  )
  return sha
}
