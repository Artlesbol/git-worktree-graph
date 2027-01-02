import type { PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { graph, send } from "./shared/graph";
import { openGraph } from "./server/session";

export default function contribute(server: PluginServerContext) {
  const sessions = new Map<string, Awaited<ReturnType<typeof openGraph>>>();
  server.handle(graph, async ({ workspaceId }, { account, paseo, push, signal }) => {
    if (account.id !== "owner") throw new Error("Only the daemon owner can browse Git history.");
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    if (!workspace?.workspaceDirectory) throw new Error("Workspace unavailable. Select another workspace.");
    const session = randomUUID();
    const view = await openGraph(workspace.workspaceDirectory, value => {
      if (signal.aborted) return;
      if (Buffer.byteLength(JSON.stringify(value)) > 3_900_000) {
        value = { v: 1, type: "error", message: "Graph exceeds the frame limit. Narrow the branch filter." };
      }
      push({ kind: "message", value });
    }, signal);
    sessions.set(session, view);
    push({ kind: "connected", session });
    return () => {
      sessions.delete(session);
      view.close();
    };
  });
  server.handle(send, async ({ session, message }, { account }) => {
    const view = sessions.get(session);
    if (account.id !== "owner" || !view) throw new Error("Graph session unavailable. Reopen the workspace.");
    await view.receive(message);
    return true;
  });
  return () => {
    for (const view of sessions.values()) view.close();
    sessions.clear();
  };
}
