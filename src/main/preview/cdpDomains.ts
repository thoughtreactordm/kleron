// ---------------------------------------------------------------------------
// cdpDomains — who owns which CDP domain on one preview session (WS18-10 E5).
// ---------------------------------------------------------------------------
//
// Readback, Insights, the picker and the inspector all enable CDP domains on
// the same debugger. Without ownership, one consumer's `Network.disable` blinds
// another (closing the Insights panel used to turn off the agent's network
// capture). Each consumer claims a domain under its own owner name; the domain
// is only enabled on the first claim and only disabled when the last owner
// lets go. Claims outlive a debugger attach, so the manager re-enables every
// claimed domain on each (re-)attach.
//
// Electron-free so the refcount rules are unit tested (cdpDomains.test.ts);
// PreviewSessionManager holds one per session and does the CDP sends.

export class CdpDomainRefs {
  // Insertion order is enable order: a re-arm must send DOM before CSS.
  private readonly owners = new Map<string, Set<string>>()

  /** Claim `domain` for `owner`. True when this is the domain's first owner. */
  acquire(domain: string, owner: string): boolean {
    let set = this.owners.get(domain)
    if (!set) {
      set = new Set()
      this.owners.set(domain, set)
    }
    const first = set.size === 0
    set.add(owner)
    return first
  }

  /** Drop `owner`'s claim. True when that released the domain's last owner. */
  release(domain: string, owner: string): boolean {
    const set = this.owners.get(domain)
    if (!set?.delete(owner)) return false
    if (set.size > 0) return false
    this.owners.delete(domain)
    return true
  }

  /** Domains with at least one owner, in first-claim order. */
  domains(): string[] {
    return [...this.owners.keys()]
  }
}
