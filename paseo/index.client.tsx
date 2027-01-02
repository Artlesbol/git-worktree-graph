import { DocumentPanel } from "./client/document";
import { documentParams } from "./shared/graph";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { logo } from "./client/logo.generated";
import { GraphPanel } from "./client/screen";

export default function contribute(client: PluginClientContext) {
  const graph = client.addWorkspacePanel({
    id: "graph",
    title: "Git Worktree Graph",
    icon: logo,
    locations: ["workspace"],
    Component: GraphPanel,
  });
  const document = client.addWorkspacePanel({
    id: "document",
    title: "Git file",
    icon: logo,
    locations: ["workspace"],
    params: documentParams,
    identity: params => params.token,
    Component: DocumentPanel,
  });
  return () => { document(); graph(); };
}
