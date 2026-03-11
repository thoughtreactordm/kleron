export interface FileNode {
  name: string
  path: string
  type: 'file' | 'directory'
  children?: FileNode[]  // undefined until expanded; empty array means expanded but empty
  ext?: string           // file extension without dot, e.g. 'ts', 'vue'
}
