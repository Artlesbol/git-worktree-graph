import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { GraphScreen } from "./client/screen";

const id = "graph";
const title = "Git Worktree Graph";

function GraphItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="GitGraph" label={title} active={currentScreen?.screenId === id}
    onPress={() => openScreen({ screenId: id })} />;
}

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({ id, title, Component: GraphScreen });
  const removeItem = client.addSidebarHeaderItem({ id, title, Component: GraphItem });
  return () => { removeItem(); removeScreen(); };
}
