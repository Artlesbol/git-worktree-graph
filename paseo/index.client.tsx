import type { PluginClientContext } from "@getpaseo/plugin/client";
import { logo } from "./client/logo.generated";
import { GraphPanel } from "./client/screen";

export default function contribute(client: PluginClientContext) {
  return client.addWorkspacePanel({
    id: "graph",
    title: "Git Worktree Graph",
    icon: logo,
    locations: ["workspace"],
    Component: GraphPanel,
  });
}
