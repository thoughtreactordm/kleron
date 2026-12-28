/** Tabler icon for a background task, chosen from its CLI `task_type`. The set
 *  is open (only `local_bash` is confirmed), so this falls back gracefully. */
export function backgroundTaskIcon(taskType?: string): string {
  if (taskType === 'local_bash') return 'i-tabler-terminal-2'
  if (taskType === 'delegate') return 'i-tabler-users'
  if (taskType?.includes('agent') || taskType?.includes('task')) return 'i-tabler-robot'
  return 'i-tabler-clock'
}
