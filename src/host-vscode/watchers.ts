import * as fs from "node:fs";
import * as vscode from "vscode";
import { RepoStore } from "../core";

/**
 * Watches git metadata (outside possibly-ignored working trees) with node fs.watch,
 * debounced, and re-targets itself after each full refresh.
 */
export class MetadataWatcher implements vscode.Disposable {
  private watchers = new Map<string, fs.FSWatcher>();
  private timer: NodeJS.Timeout | undefined;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly store: RepoStore,
    private readonly onTrigger: () => void,
    private readonly debounceMs = 300,
  ) {
    this.unsubscribe = store.onDidChange((c) => {
      if (c.scope === "all") {
        this.retarget();
      }
    });
    this.retarget();
  }

  private retarget(): void {
    const wanted = new Set(this.store.watchTargets());
    for (const [target, w] of this.watchers) {
      if (!wanted.has(target)) {
        w.close();
        this.watchers.delete(target);
      }
    }
    for (const target of wanted) {
      if (this.watchers.has(target) || !fs.existsSync(target)) {
        continue;
      }
      try {
        const w = fs.watch(target, { recursive: fs.statSync(target).isDirectory() }, () =>
          this.trigger(),
        );
        w.on("error", () => undefined);
        this.watchers.set(target, w);
      } catch {
        /* unsupported on this platform/path; manual refresh still works */
      }
    }
  }

  private trigger(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.onTrigger(), this.debounceMs);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.unsubscribe();
    for (const w of this.watchers.values()) {
      w.close();
    }
    this.watchers.clear();
  }
}
