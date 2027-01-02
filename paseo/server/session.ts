import { readdir, stat } from "node:fs/promises";
import { GitRunner, RepoStore, workspaceGitMarkers } from "./generated/core";
import { MetadataWatcher } from "./generated/core/watchers";
import { GraphSession } from "./generated/protocol/graphSession";
import { HostMessage, PROTOCOL_VERSION } from "./generated/protocol/messages";

// Only probe direct children of plain workspaces. Git discovers nested repos
// and linked checkouts inside each clone, including ignored worktree folders.
async function markers(folder: string) {
  const entries = await readdir(folder, { withFileTypes: true });
  return workspaceGitMarkers(folder, entries.filter(d => d.isDirectory()).map(d => d.name), async () => []);
}

export async function openGraph(directory: string, post: (message: HostMessage) => void, signal: AbortSignal) {
  if (!(await stat(directory)).isDirectory()) throw new Error("Workspace directory unavailable");
  const runner = new GitRunner({ signal });
  const store = new RepoStore(runner, directory, true, undefined, markers);
  await store.refresh();
  const firstWithHistory = store.repositories.find(repo => repo.branches.length > 0);
  if (firstWithHistory && !store.snapshot?.branches.length) store.selectRepository(firstWithHistory.root);
  signal.throwIfAborted();
  const session = new GraphSession(store, runner, post);
  const unsubscribe = store.onDidChange(() => session.refresh());
  const watcher = new MetadataWatcher(store, () => {
    void store.refresh({ reuseDiscovery: true }).catch(error =>
      post({ v: PROTOCOL_VERSION, type: "error", message: String(error) }));
  });
  return {
    receive: (raw: unknown) => session.onMessage(raw),
    close() {
      unsubscribe();
      watcher.dispose();
      session.dispose();
    },
  };
}
