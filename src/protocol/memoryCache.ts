const MIB = 1024 * 1024;
export const DEFAULT_CACHE_BUDGET_MIB = 3;

export function cacheBudgets(mib: number) {
  const value = Number.isFinite(mib) ? Math.min(16, Math.max(1, mib)) : DEFAULT_CACHE_BUDGET_MIB;
  const total = Math.floor(value * MIB);
  const previews = Math.floor(total / 6);
  const pages = previews;
  return { fileLists: total - previews - pages, previews, pages };
}

/** A bounded LRU counted in serialized UTF-8 bytes, independent of runtime object overhead. */
export class ByteLru<T> {
  private readonly entries = new Map<string, { value: T; bytes: number }>();
  private used = 0;

  constructor(private budget: number, private readonly limit: number) {}

  peek(key: string): T | undefined {
    return this.entries.get(key)?.value;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
    this.delete(key);
    if (bytes > this.budget) return;
    this.entries.set(key, { value, bytes });
    this.used += bytes;
    this.trim();
  }

  delete(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.used -= entry.bytes;
    this.entries.delete(key);
  }

  resize(budget: number): void {
    this.budget = budget;
    this.trim();
  }

  private trim(): void {
    while (this.used > this.budget || this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }
}
