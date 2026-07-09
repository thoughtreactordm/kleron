/** Lucide icon for a background task, chosen from its CLI `task_type`. The set
 *  is open (only `local_bash` is confirmed), so this falls back gracefully. */
export function backgroundTaskIcon(taskType?: string): string {
  if (taskType === 'local_bash') return 'i-lucide-terminal'
  if (taskType === 'delegate') return 'i-lucide-users'
  if (taskType?.includes('agent') || taskType?.includes('task')) return 'i-lucide-bot'
  return 'i-lucide-clock'
}
