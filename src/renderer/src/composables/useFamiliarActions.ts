// ---------------------------------------------------------------------------
// FamiliarPanel decisions (spec-familiar §5.10, D14): approve and deny an
// approval, resume and discard a stopped run, approve, pause and resume a
// mandate. Each one runs once at a time, reports a failure with what to do
// next, and confirms the outcome. Main does the work; approvals never wait on
// the agent's tool call, so these return as soon as main has recorded them.
// ---------------------------------------------------------------------------

import { ref } from 'vue'
import { errorMessage } from '@shared/errorStrategy'
import type { Approval, Mandate, Run } from '@shared/familiar/types'
import FamiliarDiscardModal from '@renderer/components/panels/familiar/FamiliarDiscardModal.vue'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { notifyError } from '@renderer/utils/notifyError'

/** Keys of decisions in flight, shared by every tab that shows the same item. */
const pending = ref(new Set<string>())

export function useFamiliarActions(): {
  isBusy: (key: string) => boolean
  approve: (approval: Approval) => Promise<void>
  deny: (approval: Approval) => Promise<void>
  resumeRun: (run: Run) => Promise<void>
  discardRun: (run: Run) => Promise<void>
  approveMandate: (mandate: Mandate) => Promise<void>
  pauseMandate: (mandate: Mandate) => Promise<void>
  resumeMandate: (mandate: Mandate) => Promise<void>
} {
  const familiar = useFamiliarStore()
  const toast = useToast()
  const overlay = useOverlay()

  const isBusy = (key: string): boolean => pending.value.has(key)

  /** Run `fn` once per key; on failure say what failed, why, and `remedy`. */
  async function act(
    key: string,
    failed: string,
    remedy: string,
    fn: () => Promise<unknown>
  ): Promise<boolean> {
    if (pending.value.has(key)) return false
    pending.value.add(key)
    try {
      await fn()
      return true
    } catch (error) {
      notifyError({ title: failed, error, description: `${errorMessage(error)} ${remedy}` })
      return false
    } finally {
      pending.value.delete(key)
    }
  }

  async function approve(approval: Approval): Promise<void> {
    const ok = await act(
      `approval:${approval.id}`,
      "Couldn't approve the request",
      'Refresh the inbox; if the run ended, assign its card again.',
      () => familiar.approve(approval.id)
    )
    if (ok) toast.add({ title: 'Approved', description: approval.summary, color: 'success' })
  }

  async function deny(approval: Approval): Promise<void> {
    const ok = await act(
      `approval:${approval.id}`,
      "Couldn't deny the request",
      'Refresh the inbox and try again.',
      () => familiar.deny(approval.id)
    )
    if (ok) toast.add({ title: 'Denied', description: approval.summary, color: 'neutral' })
  }

  async function resumeRun(run: Run): Promise<void> {
    const ok = await act(
      `run:${run.id}`,
      "Couldn't resume the run",
      'Check the run in the Runs tab, or discard it.',
      () => familiar.resumeRun(run.id)
    )
    if (ok) toast.add({ title: 'Resume queued', color: 'success', icon: 'i-lucide-play' })
  }

  async function discardRun(run: Run): Promise<void> {
    const confirmed = await overlay
      .create(FamiliarDiscardModal, {
        destroyOnClose: true,
        props: { branch: run.recovery?.branch, commits: run.recovery?.commits?.length ?? 0 }
      })
      .open()
    if (confirmed !== true) return
    const ok = await act(
      `run:${run.id}`,
      "Couldn't discard the run",
      'Wait for any Familiar run on this project to finish, then try again.',
      () => familiar.discardRun(run.id)
    )
    if (ok) toast.add({ title: 'Run discarded', color: 'neutral', icon: 'i-lucide-trash-2' })
  }

  async function approveMandate(mandate: Mandate): Promise<void> {
    const ok = await act(
      `mandate:${mandate.id}`,
      `Couldn't approve "${mandate.name}"`,
      'Fix the mandate and approve it again.',
      () => familiar.approveMandate(mandate.id)
    )
    if (ok) toast.add({ title: 'Mandate approved', description: mandate.name, color: 'success' })
  }

  async function pauseMandate(mandate: Mandate): Promise<void> {
    await act(
      `mandate:${mandate.id}`,
      `Couldn't pause "${mandate.name}"`,
      'Refresh the Mandates tab and try again.',
      () => familiar.pauseMandates([mandate.id])
    )
  }

  async function resumeMandate(mandate: Mandate): Promise<void> {
    await act(
      `mandate:${mandate.id}`,
      `Couldn't resume "${mandate.name}"`,
      'Pause the other mandate first, or approve this one again.',
      () => familiar.resumeMandates([mandate.id])
    )
  }

  return {
    isBusy,
    approve,
    deny,
    resumeRun,
    discardRun,
    approveMandate,
    pauseMandate,
    resumeMandate
  }
}
