/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
// Local accessibility lint rules (WS49-6). Registered as the `kleron-a11y`
// plugin in eslint.config.mjs, next to eslint-plugin-vuejs-accessibility.
import pluginVueA11y from 'eslint-plugin-vuejs-accessibility'

/** `true` when the element carries `name` as a static or bound attribute. */
function hasAttr(element, name) {
  return element.startTag.attributes.some((attr) =>
    attr.directive
      ? attr.key.name.name === 'bind' && attr.key.argument?.name === name
      : attr.key.name === name
  )
}

/** `v-bind="obj"` with no argument: anything could be in there. */
function hasObjectBind(element) {
  return element.startTag.attributes.some(
    (attr) => attr.directive && attr.key.name.name === 'bind' && !attr.key.argument
  )
}

function hasOn(element, events) {
  return element.startTag.attributes.some(
    (attr) =>
      attr.directive &&
      attr.key.name.name === 'on' &&
      attr.key.argument?.type === 'VIdentifier' &&
      events.includes(attr.key.argument.name)
  )
}

/** Default-slot content: any non-blank text, expression or element that isn't a named `<template #x>`. */
function hasDefaultSlotContent(element) {
  return element.children.some((child) => {
    if (child.type === 'VText') return child.value.trim() !== ''
    if (child.type === 'VExpressionContainer') return true
    if (child.type !== 'VElement') return false
    if (child.rawName !== 'template') return true
    const slot = child.startTag.attributes.find(
      (attr) => attr.directive && attr.key.name.name === 'slot'
    )
    return !slot || !slot.key.argument || slot.key.argument.name === 'default'
  })
}

const upstreamStatic = pluginVueA11y.rules['no-static-element-interactions']

/** Activation events a keyboard user also needs a way to trigger. */
const ACTIVATION_EVENTS = ['click', 'dblclick']

/**
 * `vuejs-accessibility/no-static-element-interactions`, narrowed to what is an
 * actual defect here. Upstream counts every pointer/keyboard listener as
 * "interactive", so it flags drop zones (`@drop`), context-menu hosts
 * (`@contextmenu`, whose keyboard path is the Menu key), resize/drag starts
 * (`@mousedown`, `@dragstart`, which have their own keyboard handles) and
 * container `@keydown` delegation (which only ever sees keys bubbling from a
 * focusable child). None of those make an element a control. What does is a
 * click or double-click on a plain element with no role, so only those report.
 * It also reads a bound `:role` as a role: a conditional `:role="x ? 'button'
 * : undefined"` (paired with a matching `:tabindex`) is the house pattern for
 * rows that are only sometimes controls, and upstream can't evaluate it.
 */
const noStaticElementInteractions = {
  meta: { ...upstreamStatic.meta, docs: { description: upstreamStatic.meta.docs?.description } },
  create(context) {
    const filtered = Object.create(context, {
      report: {
        value(descriptor) {
          const node = descriptor.node
          if (!hasOn(node, ACTIVATION_EVENTS)) return
          if (hasAttr(node, 'role') || hasObjectBind(node)) return
          context.report(descriptor)
        }
      }
    })
    return upstreamStatic.create(filtered)
  }
}

const ICON_PROPS = ['icon', 'leading-icon', 'trailing-icon', 'leadingIcon', 'trailingIcon']
const NAME_PROPS = ['label', 'aria-label', 'aria-labelledby', 'ariaLabel']

/**
 * An icon-only `UButton` has no accessible name: a `UTooltip` around it only
 * describes, it doesn't name. Use `IconButton` (`label` required), which sets
 * both the `aria-label` and the tooltip from one string.
 */
const iconButtonName = {
  meta: {
    type: 'problem',
    docs: { description: 'Icon-only UButton must have an accessible name (use IconButton)' },
    messages: {
      unnamed:
        'Icon-only UButton has no accessible name. Use IconButton (components/shared/IconButton.vue) with a `label`, or give it a `label`/`aria-label`.'
    },
    schema: []
  },
  create(context) {
    return context.sourceCode.parserServices.defineTemplateBodyVisitor({
      VElement(node) {
        if (node.rawName !== 'UButton') return
        if (!ICON_PROPS.some((p) => hasAttr(node, p))) return
        if (NAME_PROPS.some((p) => hasAttr(node, p)) || hasObjectBind(node)) return
        if (hasDefaultSlotContent(node)) return
        context.report({ node: node.startTag, messageId: 'unnamed' })
      }
    })
  }
}

export default {
  meta: { name: 'kleron-a11y' },
  rules: {
    'no-static-element-interactions': noStaticElementInteractions,
    'icon-button-name': iconButtonName
  }
}
