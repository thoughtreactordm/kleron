import { usageColor } from '@shared/providerUsage'

// Literal class names, so Tailwind keeps them. Below the warning level the
// percent stays in the default text colour.
const TEXT_CLASS: Record<'success' | 'warning' | 'error', string> = {
  success: '',
  warning: 'text-warning',
  error: 'text-error'
}

/** Text colour class for a plan-usage percent (HUD chip, bottom bar, popover). */
export function usageTextClass(percentUsed: number): string {
  return TEXT_CLASS[usageColor(percentUsed)]
}
