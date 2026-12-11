/// <reference types="vite/client" />
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../../preload/index.d.ts" />

declare const __APP_VERSION__: string

declare module 'path-browserify' {
  export function resolve(...pathSegments: string[]): string
  export function normalize(path: string): string
  export function isAbsolute(path: string): boolean
  export function join(...paths: string[]): string
  export function relative(from: string, to: string): string
  export function dirname(path: string): string
  export function basename(path: string, ext?: string): string
  export function extname(path: string): string
  export const sep: '/'
  export const delimiter: ':'
  const pathBrowserify: {
    resolve: typeof resolve
    normalize: typeof normalize
    isAbsolute: typeof isAbsolute
    join: typeof join
    relative: typeof relative
    dirname: typeof dirname
    basename: typeof basename
    extname: typeof extname
    sep: typeof sep
    delimiter: typeof delimiter
  }
  export default pathBrowserify
}

declare module 'markdown-it-task-lists' {
  import type MarkdownIt from 'markdown-it'
  interface TaskListsOptions {
    enabled?: boolean
    label?: boolean
    labelAfter?: boolean
  }
  const taskLists: MarkdownIt.PluginWithOptions<TaskListsOptions>
  export default taskLists
}
