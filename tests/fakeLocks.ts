/** Sperrverwaltung im Speicher – wie navigator.locks, von mehreren „Tabs“ geteilt */
export class FakeLocks {
  static held = new Map<string, () => void>();
  static waiting = new Map<string, (() => void)[]>();
  async request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => Promise<void> | void) {
    if (FakeLocks.held.has(name)) {
      if (options.ifAvailable) return cb(null);
      await new Promise<void>((resolve, reject) => {
        const q = FakeLocks.waiting.get(name) ?? [];
        q.push(resolve);
        FakeLocks.waiting.set(name, q);
        options.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    let free!: () => void;
    const released = new Promise<void>((r) => (free = r));
    FakeLocks.held.set(name, free);
    try {
      await cb({ name });
    } finally {
      FakeLocks.held.delete(name);
      FakeLocks.waiting.get(name)?.shift()?.();
    }
    void released;
  }
  async query() {
    return { held: [...FakeLocks.held.keys()].map((name) => ({ name })) };
  }
}
