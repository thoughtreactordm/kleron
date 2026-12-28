// Which consumer owns which CDP domain on one preview session. A domain is enabled on its first
// claim and disabled only when its last owner releases it, so one consumer's `Network.disable`
// cannot blind another. Claims survive re-attach.

export class CdpDomainRefs {
  // Insertion order is enable order: a re-arm must send DOM before CSS.
  private readonly owners = new Map<string, Set<string>>()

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

  release(domain: string, owner: string): boolean {
    const set = this.owners.get(domain)
    if (!set?.delete(owner)) return false
    if (set.size > 0) return false
    this.owners.delete(domain)
    return true
  }

  domains(): string[] {
    return [...this.owners.keys()]
  }
}
