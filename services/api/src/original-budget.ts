/** Uploads from distinct visitors use separate book queues but draw on one disk.
 * Serialize the check through the write: each admitted original is visible to the
 * next check. Reads, OCR and local (non-shared) writes do not take this turn. */
export class OriginalBudget {
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly ownMax: number, private readonly allMax: number,
    private readonly bytes: (visitor: string) => Promise<number>,
    private readonly visitors: () => Promise<string[]>) {}

  async write(visitor: string, size: number, store: () => Promise<void>): Promise<"saved" | "visitor-full" | "all-full"> {
    const run = this.pending.then(async () => {
      let used = size + await this.bytes(visitor);
      if (used > this.ownMax) return "visitor-full" as const;
      for (const other of await this.visitors()) {
        if (other === visitor) continue;
        used += await this.bytes(other);
        if (used > this.allMax) return "all-full" as const;
      }
      if (used > this.allMax) return "all-full" as const;
      await store();
      return "saved" as const;
    });
    this.pending = run.then(() => {}, () => {});
    return run;
  }
}
