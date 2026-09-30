<template>
  <UTooltip
    v-if="target"
    :key="shownId"
    :reference="target"
    :text="target.dataset.tooltip"
    open
    disable-hoverable-content
    @update:open="(value) => value || hide()"
  />
</template>

<script setup lang="ts">
/**
 * Nuxt UI tooltips for markup Vue can't wrap: v-html'd chat and wiki markdown,
 * whose file-ref and wikilink pills are plain HTML strings. Such elements opt in
 * with `data-tooltip="…"`, paired with `aria-description` for assistive tech
 * (a `title` would draw a second, native tooltip on top of this one).
 *
 * One document-level delegate anchors a single UTooltip to whichever opted-in
 * element is hovered or keyboard-focused, mirroring UTooltip's own timing: the
 * provider's open delay, instant hand-off between neighbours, and closing on
 * press or scroll.
 */
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { injectTooltipProviderContext } from 'reka-ui'

const SELECTOR = '[data-tooltip]'
// Reka's own TooltipProvider default, for when no provider is configured.
const DEFAULT_DELAY_MS = 700

const provider = injectTooltipProviderContext(null)

const target = shallowRef<HTMLElement | null>(null)
const shownId = ref(0)
let timer: ReturnType<typeof setTimeout> | undefined

function tooltipTarget(event: Event): HTMLElement | null {
  return event.target instanceof Element ? event.target.closest<HTMLElement>(SELECTOR) : null
}

function show(el: HTMLElement, delay: number): void {
  clearTimeout(timer)
  if (el === target.value) return
  timer = setTimeout(() => {
    target.value = el
    shownId.value++
  }, delay)
}

function hide(): void {
  clearTimeout(timer)
  target.value = null
}

function onPointerOver(event: PointerEvent): void {
  const el = tooltipTarget(event)
  // Also covers a hovered pill being re-rendered away under a still pointer.
  if (!el) return hide()
  show(el, target.value ? 0 : (provider?.delayDuration.value ?? DEFAULT_DELAY_MS))
}

function onPointerOut(event: PointerEvent): void {
  const el = tooltipTarget(event)
  if (!el || (event.relatedTarget instanceof Node && el.contains(event.relatedTarget))) return
  hide()
}

function onFocusIn(event: FocusEvent): void {
  const el = tooltipTarget(event)
  // Pills are focusable, so a click focuses them too — only keyboard focus opens.
  if (el?.matches(':focus-visible')) show(el, 0)
}

function onFocusOut(event: FocusEvent): void {
  if (tooltipTarget(event)) hide()
}

const listeners = [
  ['pointerover', onPointerOver],
  ['pointerout', onPointerOut],
  ['focusin', onFocusIn],
  ['focusout', onFocusOut],
  ['pointerdown', hide],
  ['scroll', hide]
] as const

onMounted(() => {
  for (const [type, fn] of listeners) {
    document.addEventListener(type, fn as EventListener, { capture: true, passive: true })
  }
})

onUnmounted(() => {
  clearTimeout(timer)
  for (const [type, fn] of listeners) {
    document.removeEventListener(type, fn as EventListener, { capture: true })
  }
})
</script>
