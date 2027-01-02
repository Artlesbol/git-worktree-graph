import { IdlePool } from "./server/pool";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { ByteLru } from "./server/generated/protocol/memoryCache";
import { graph, send, getDocument, type Snapshot } from "./shared/graph";
import { openGraph } from "./server/session";

export default function contribute(server: PluginServerContext) {
  type View = Awaited<ReturnType<typeof openGraph>>;
  const sessions = new Map<string, { workspaceId: string; view: View }>();
  // A detail tab outlives its source graph. Never put file contents in persisted tab params.
  const documents = new ByteLru<{ workspaceId: string; snapshot: Snapshot }>(16 * 1024 * 1024, 32);
  const idle = new IdlePool<View>(4, 10 * 60_000);
  let stopped = false;
  server.handle(graph, async ({ workspaceId, initialRoot }, { account, paseo, push, signal }) => {
    if (account.id !== "owner") throw new Error("Only the daemon owner can browse Git history.");
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    if (!workspace?.workspaceDirectory) throw new Error("Workspace unavailable. Select another workspace.");
    const session = randomUUID();
    const key = JSON.stringify([workspaceId, workspace.workspaceDirectory]);
    const cached = idle.take(key);
    const view = cached ?? await openGraph(workspace.workspaceDirectory, signal, initialRoot);
    if (signal.aborted || stopped) return view.close();
    view.attach(value => {
      if (signal.aborted) return;
      if (Buffer.byteLength(JSON.stringify(value)) > 3_900_000) {
        value = { v: 1, type: "error", message: "Graph exceeds the frame limit. Narrow the branch filter." };
      }
      push({ kind: "message", value });
    });
    sessions.set(session, { workspaceId, view });
    push({ kind: "connected", session, cached: !!cached });
    return () => {
      sessions.delete(session);
      view.detach();
      if (!stopped) idle.retain(key, view);
    };
  });
  server.handle(send, async ({ session, message }, { account }) => {
    const entry = sessions.get(session);
    if (account.id !== "owner" || !entry) throw new Error("Graph session unavailable. Reopen the workspace.");
    const result = await entry.view.receive(message);
    if (!result) return true as const;
    if (result.kind === "file") return { path: result.path };
    const token = randomUUID();
    documents.set(token, { workspaceId: entry.workspaceId, snapshot: result });
    return { token };
  });
  server.handle(getDocument, ({ token, workspaceId }, { account }) => {
    const doc = documents.get(token);
    if (account.id !== "owner" || !doc || doc.workspaceId !== workspaceId) {
      throw new Error("Snapshot unavailable. Reopen the file from Git Worktree Graph.");
    }
    return doc.snapshot;
  });
  return () => {
    stopped = true;
    idle.clear();
    for (const { view } of sessions.values()) view.close();
    sessions.clear();
  };
}
