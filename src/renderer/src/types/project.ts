export interface Project {
  path: string   // absolute path to the project root folder
  name: string   // basename of path, used as display name
}

export interface RecentProject extends Project {
  lastOpenedAt: string  // ISO 8601 string
}
