// Lazy-loaded raw bundle of axe-core so it never runs or loads until an
// accessibility audit is explicitly triggered (BR5).
import axeMinSource from 'axe-core/axe.min.js?raw'

export function getAxeSource(): string {
  return axeMinSource
}
