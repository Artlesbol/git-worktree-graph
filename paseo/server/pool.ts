// A disconnected tab can reclaim its graph while the next tab mounts.
// Never share a live selection or message stream between connected clients.
export class IdlePool<T extends { close(): void }> {
  private readonly idle = new Map<string, { view: T; timer: NodeJS.Timeout }>();

  constructor(private readonly capacity: number, private readonly ttl: number) {}

  take(key: string) {
    const entry = this.idle.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.idle.delete(key);
    return entry.view;
  }

  retain(key: string, view: T) {
    this.take(key)?.close();
    const timer = setTimeout(() => this.take(key)?.close(), this.ttl);
    timer.unref();
    this.idle.set(key, { view, timer });
    if (this.idle.size > this.capacity) this.take(this.idle.keys().next().value!)?.close();
  }

  clear() {
    for (const key of this.idle.keys()) this.take(key)?.close();
  }
}
