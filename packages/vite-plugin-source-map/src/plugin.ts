// Placeholder — implementation lands in card ②
// (Define framework-agnostic SourceMapAdapter interface + plugin core)

export interface SourceMapPluginOptions {
  // Defined here so index.ts can re-export the type now
  adapters: import('./adapter').SourceMapAdapter[]
  includePackages?: string[]
  attrName?: string
}

export declare function allurbaseSourceMapPlugin(
  opts: SourceMapPluginOptions
): import('vite').Plugin
