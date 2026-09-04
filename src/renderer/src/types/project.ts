export interface Project {
  path: string // absolute path to the project root folder
  name: string // basename of path, used as display name
}

export interface RecentProject extends Project {
  lastOpened: string // ISO 8601 string
}

/** A recently-opened `.kleron-workspace.json`; `path` is the workspace file. */
export interface RecentWorkspace {
  path: string // absolute path to the .kleron-workspace.json file
  name: string // display name (the workspace name)
  lastOpened: string // ISO 8601 string
}
