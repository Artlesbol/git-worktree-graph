import { ByteLru } from "./generated/protocol/memoryCache";
import { readdir, stat } from "node:fs/promises";
import { GitRunner, RepoStore, workspaceGitMarkers } from "./generated/core";
import { MetadataWatcher } from "./generated/core/watchers";
import { GraphSession } from "./generated/protocol/graphSession";
import { HostMessage, PROTOCOL_VERSION, parseWebviewMessage } from "./generated/protocol/messages";

// Only probe direct children of plain workspaces. Git discovers nested repos
// and linked checkouts inside each clone, including ignored worktree folders.
async function markers(folder: string) {
  const entries = await readdir(folder, { withFileTypes: true });
  return workspaceGitMarkers(folder, entries.filter(d => d.isDirectory()).map(d => d.name), async () => []);
}

export async function openGraph(directory: string, opening: AbortSignal, initialRoot?: string) {
  if (!(await stat(directory)).isDirectory()) throw new Error("Workspace directory unavailable");
  const lifetime = new AbortController();
  const cancel = () => lifetime.abort();
  opening.addEventListener("abort", cancel, { once: true });
  const runner = new GitRunner({ signal: lifetime.signal });
  const store = new RepoStore(runner, directory, true, undefined, markers);
  try {
    opening.throwIfAborted();
    await store.refresh();
    opening.throwIfAborted();
  } finally {
    opening.removeEventListener("abort", cancel);
  }
  const firstWithHistory = store.repositories.find(repo => repo.branches.length > 0);
  if (firstWithHistory && !store.snapshot?.branches.length) store.selectRepository(firstWithHistory.root);
  if (initialRoot) store.selectRepository(initialRoot);
  let deliver: ((message: HostMessage) => void) | undefined;
  const session = new GraphSession(store, runner, message => deliver?.(message),
    undefined, undefined, {}, new ByteLru(4 * 1024 * 1024, 12));
  const checked = new Map(store.repositories.map(repo => [repo.root, Date.now()]));
  const dirty = new Set<string>();
  const update = (force = false) => {
    const root = store.snapshot?.root;
    if (!root) return;
    if (force) dirty.add(root);
    if (!deliver || (!dirty.has(root) && Date.now() - (checked.get(root) ?? 0) < 30_000)) return;
    dirty.delete(root);
    checked.set(root, Date.now());
    void store.refreshRepository(root).catch(error => {
      dirty.add(root);
      deliver?.({ v: PROTOCOL_VERSION, type: "error", message: String(error) });
    });
  };
  const unsubscribe = store.onDidChange(() => session.refresh());
  const watcher = new MetadataWatcher(store, () => update(true), 300, true);
  return {
    attach(post: (message: HostMessage) => void) { deliver = post; },
    detach() { deliver = undefined; },
    async receive(raw: unknown) {
      const msg = parseWebviewMessage(raw);
      if (!msg) return;
      if (msg.type === "openChangedFile" || msg.type === "openFileDiff") {
        return session.document(msg.target, directory, msg.type === "openFileDiff");
      }
      const before = store.snapshot;
      await session.onMessage(raw);
      if (msg.type === "ready" || before !== store.snapshot) update();
    },
    close() {
      deliver = undefined;
      unsubscribe();
      watcher.dispose();
      session.dispose();
      lifetime.abort();
    },
  };
}
