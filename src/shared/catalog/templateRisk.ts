// catalog/templateRisk - advisory notes on a model's chat template and built-in instructions.
import { inspectUntrustedText, type TextRiskFlag } from '../security/inspectText'

export interface TemplateReview {
  flags: TextRiskFlag[]
  notes: string[]
}

/** Shapes seen in ordinary chat templates. */
const KNOWN_SHAPES = [/\{\{/, /<\|[a-z_]+\|>/i, /\[INST\]/, /<start_of_turn>/]

/**
 * What a reviewer should know before trusting a model. An empty review only
 * means none of these patterns matched.
 */
export function diffChatTemplate(input: {
  template?: string
  system?: string
  previousTemplate?: string
}): TemplateReview {
  const notes: string[] = []
  const template = input.template ?? ''
  const system = input.system?.trim() ?? ''
  if (!template.trim()) {
    notes.push('Ollama reported no chat template, so there was nothing to check.')
  } else if (!KNOWN_SHAPES.some((shape) => shape.test(template))) {
    notes.push("The chat template doesn't look like the usual formats.")
  }
  if (input.previousTemplate !== undefined && input.previousTemplate !== template) {
    notes.push('The chat template changed since this model was last pulled.')
  }
  if (system) notes.push('The model comes with its own system instructions.')
  return { flags: inspectUntrustedText(`${template}\n${system}`), notes }
}
