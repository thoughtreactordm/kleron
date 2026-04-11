import { parse, type SFCBlock } from '@vue/compiler-sfc'
import { readFileSync } from 'fs'
import type { CapabilityTier, ProposeEditInput } from '@shared/builder/types/proposeEdit'
import { tierRank } from '@shared/builder/capability/ladder'

export interface ClassificationResult {
  tier: CapabilityTier
  reason: string
}

export class ClassificationError extends Error {
  constructor(
    message: string,
    public readonly file: string
  ) {
    super(message)
    this.name = 'ClassificationError'
  }
}

export function classifyBlastRadius(input: ProposeEditInput): ClassificationResult {
  const { file, range, newText } = input

  if (!file.endsWith('.vue')) {
    return classifyNonVue(input)
  }

  let source: string
  try {
    source = readFileSync(file, 'utf-8')
  } catch {
    throw new ClassificationError(`Cannot read file: ${file}`, file)
  }

  const { descriptor, errors } = parse(source, { filename: file })
  if (errors.length > 0) {
    throw new ClassificationError(
      `SFC parse error: ${errors[0].message}`,
      file
    )
  }

  const blocks = collectBlocks(descriptor)
  const touchedBlocks = blocksInRange(blocks, range)

  if (touchedBlocks.length === 0) {
    throw new ClassificationError(
      'Edit range does not overlap any SFC block (<template>, <script>, <style>)',
      file
    )
  }

  const tiers = touchedBlocks.map((block) => classifyBlock(block, source, range, newText))

  let highest = tiers[0]
  for (let i = 1; i < tiers.length; i++) {
    if (tierRank(tiers[i].tier) > tierRank(highest.tier)) {
      highest = tiers[i]
    }
  }

  return highest
}

interface BlockInfo {
  type: 'template' | 'script' | 'style'
  startLine: number
  endLine: number
  content: string
  contentOffset: number
}

function collectBlocks(descriptor: ReturnType<typeof parse>['descriptor']): BlockInfo[] {
  const blocks: BlockInfo[] = []

  if (descriptor.template) {
    blocks.push(blockToInfo('template', descriptor.template))
  }
  if (descriptor.script) {
    blocks.push(blockToInfo('script', descriptor.script))
  }
  if (descriptor.scriptSetup) {
    blocks.push(blockToInfo('script', descriptor.scriptSetup))
  }
  for (const style of descriptor.styles) {
    blocks.push(blockToInfo('style', style))
  }

  return blocks
}

function blockToInfo(type: BlockInfo['type'], block: SFCBlock): BlockInfo {
  const loc = block.loc
  return {
    type,
    startLine: loc.start.line,
    endLine: loc.end.line,
    content: block.content,
    contentOffset: loc.start.offset
  }
}

function blocksInRange(
  blocks: BlockInfo[],
  range: ProposeEditInput['range']
): BlockInfo[] {
  return blocks.filter(
    (b) => range.startLine <= b.endLine && range.endLine >= b.startLine
  )
}

function classifyBlock(
  block: BlockInfo,
  _source: string,
  _range: ProposeEditInput['range'],
  newText: string
): ClassificationResult {
  switch (block.type) {
    case 'style':
      return { tier: 'styles', reason: 'Edit is within <style> block' }

    case 'template':
      return classifyTemplateEdit(block, newText)

    case 'script':
      return classifyScriptEdit(block, newText)
  }
}

function classifyTemplateEdit(block: BlockInfo, newText: string): ClassificationResult {
  const content = block.content

  if (looksLikeMarkupChange(newText, content)) {
    return { tier: 'markup', reason: 'Edit adds/removes elements or changes structure in <template>' }
  }

  if (looksLikeClassOrStyleEdit(newText)) {
    return { tier: 'styles', reason: 'Edit touches class/style attributes in <template>' }
  }

  if (looksLikeCopyOnlyEdit(newText)) {
    return { tier: 'copy', reason: 'Edit touches text content only' }
  }

  return { tier: 'markup', reason: 'Template edit assumed markup-level (structural ambiguity)' }
}

function classifyScriptEdit(_block: BlockInfo, newText: string): ClassificationResult {
  if (looksLikeDataEdit(newText)) {
    return { tier: 'data', reason: 'Edit touches props, reactive state, or default values in <script>' }
  }

  return { tier: 'logic', reason: 'Edit touches logic in <script> block' }
}

function looksLikeMarkupChange(newText: string, _blockContent: string): boolean {
  return /<\/?[a-zA-Z]/.test(newText) || /v-(?:if|for|else|show|slot)/.test(newText)
}

function looksLikeClassOrStyleEdit(newText: string): boolean {
  return /\bclass=/.test(newText) ||
    /:class=/.test(newText) ||
    /\bstyle=/.test(newText) ||
    /:style=/.test(newText) ||
    /^[\s\w-]+$/.test(newText.trim())
}

function looksLikeCopyOnlyEdit(newText: string): boolean {
  const trimmed = newText.trim()
  if (trimmed.length === 0) return false
  if (/<|>|{{|v-|@|:|#/.test(trimmed)) return false
  return true
}

function looksLikeDataEdit(newText: string): boolean {
  return /\bdefineProps\b/.test(newText) ||
    /\bdefault\s*:/.test(newText) ||
    /\bwithDefaults\b/.test(newText) ||
    /\bprops\b/.test(newText)
}

function classifyNonVue(_input: ProposeEditInput): ClassificationResult {
  return { tier: 'logic', reason: 'Non-Vue file; defaulting to logic tier' }
}
