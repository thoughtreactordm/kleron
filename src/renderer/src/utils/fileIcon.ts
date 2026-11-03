// ---------------------------------------------------------------------------
// File / directory icons
// ---------------------------------------------------------------------------
// Monotone devicon-plain glyphs with lucide fallbacks. Lifted out of
// the Explorer tree so surfaces that list files outside the tree — the editor's
// empty state — label them the same way the explorer does.
// ---------------------------------------------------------------------------

/** File-extension → icon. */
const extIconMap: Record<string, string> = {
  // Languages
  ts: 'devicon-plain:typescript',
  tsx: 'devicon-plain:typescript',
  js: 'devicon-plain:javascript',
  jsx: 'devicon-plain:javascript',
  vue: 'devicon-plain:vuejs',
  py: 'devicon-plain:python',
  rs: 'devicon-plain:rust',
  go: 'devicon-plain:go',
  java: 'devicon-plain:java',
  c: 'devicon-plain:c',
  cpp: 'devicon-plain:cplusplus',
  h: 'devicon-plain:c',
  cs: 'devicon-plain:csharp',
  rb: 'devicon-plain:ruby',
  php: 'devicon-plain:php',
  swift: 'devicon-plain:swift',
  kt: 'devicon-plain:kotlin',
  dart: 'devicon-plain:dart',
  lua: 'devicon-plain:lua',
  scala: 'devicon-plain:scala',
  hs: 'devicon-plain:haskell',
  ex: 'devicon-plain:elixir',
  exs: 'devicon-plain:elixir',
  r: 'devicon-plain:r',
  pl: 'devicon-plain:perl',
  sh: 'devicon-plain:bash',
  bash: 'devicon-plain:bash',
  ps1: 'devicon-plain:powershell',

  // Markup & style
  html: 'devicon-plain:html5',
  htm: 'devicon-plain:html5',
  css: 'devicon-plain:css3',
  xml: 'devicon-plain:xml',

  // Data & config
  json: 'devicon-plain:json',
  yaml: 'devicon-plain:yaml',
  yml: 'devicon-plain:yaml',
  md: 'i-lucide-file-text',
  mdx: 'i-lucide-file-text',

  // Tooling
  astro: 'devicon-plain:astro'
}

/** Filename → icon, for config files whose extension says nothing useful. */
const nameIconMap: Record<string, string> = {
  dockerfile: 'devicon-plain:docker',
  'docker-compose.yml': 'devicon-plain:docker',
  'docker-compose.yaml': 'devicon-plain:docker',
  '.gitignore': 'devicon-plain:git',
  '.gitattributes': 'devicon-plain:git',
  '.eslintrc': 'devicon-plain:eslint',
  '.eslintrc.js': 'devicon-plain:eslint',
  '.eslintrc.cjs': 'devicon-plain:eslint',
  'eslint.config.js': 'devicon-plain:eslint',
  'eslint.config.mjs': 'devicon-plain:eslint',
  'eslint.config.ts': 'devicon-plain:eslint',
  'webpack.config.js': 'devicon-plain:webpack',
  'package.json': 'devicon-plain:npm',
  'package-lock.json': 'devicon-plain:npm',
  '.npmrc': 'devicon-plain:npm',
  'pnpm-lock.yaml': 'devicon-plain:pnpm',
  'vitest.config.ts': 'devicon-plain:vitest',
  'vitest.config.js': 'devicon-plain:vitest'
}

/** Directory name → icon. */
const dirIconMap: Record<string, string> = {
  node_modules: 'devicon-plain:nodejs',
  '.git': 'devicon-plain:git',
  '.gitlab': 'devicon-plain:gitlab'
}

/**
 * Icon for a file, given its name or any path ending in it. `ext` may be passed
 * when the caller already knows it (the explorer's tree nodes carry one);
 * otherwise it is taken off the name.
 */
export function fileIcon(nameOrPath: string, ext?: string): string {
  const name = (nameOrPath.split(/[/\\]/).pop() ?? nameOrPath).toLowerCase()
  if (nameIconMap[name]) return nameIconMap[name]
  const extension = (ext ?? name.split('.').slice(1).pop() ?? '').toLowerCase()
  return extIconMap[extension] ?? 'i-lucide-file'
}

/**
 * Icon for a directory row, given its name. A plain folder with children gets
 * none, so UTree draws its own open/closed folder pair; an empty folder has no
 * chevron to toggle and keeps a static one.
 */
export function directoryIcon(name: string, hasChildren = false): string | undefined {
  return dirIconMap[name] ?? (hasChildren ? undefined : 'i-lucide-folder')
}
