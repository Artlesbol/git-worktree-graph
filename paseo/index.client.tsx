import type { PluginClientContext } from "@getpaseo/plugin/client";
import { GraphPanel } from "./client/screen";

export default function contribute(client: PluginClientContext) {
  return client.addWorkspacePanel({
    id: "graph",
    title: "Git Worktree Graph",
    icon: "GitGraph",
    locations: ["workspace"],
    Component: GraphPanel,
  });
}
