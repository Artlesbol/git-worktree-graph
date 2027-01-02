import { useRpc, useSubscription, useTabState, useWorkspaceLayout } from "@getpaseo/plugin/client";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { HtmlFrame, type HtmlFrameHandle } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { z } from "zod";
import { graph, send } from "../shared/graph";
import { documentFor } from "./theme";

const location = z.object({
  repositoryRoot: z.string().max(8192),
  top: z.number().nonnegative(),
  selection: z.object({
    hash: z.string().regex(/^[0-9a-f]{40,64}$/),
    worktreePath: z.string().optional(),
    commitWorktreePath: z.string().optional(),
  }).nullable(),
});

export function GraphPanel({ workspaceId, theme, tab }: PluginWorkspacePanelProps) {
  return <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
    <Graph key={tab.id} tab={tab} workspaceId={workspaceId} theme={theme} />
  </View>;
}

function Graph({ workspaceId, theme, tab }: Pick<PluginWorkspacePanelProps, "workspaceId" | "theme" | "tab">) {
  const [position, save] = useTabState(tab, location, { repositoryRoot: "", top: 0, selection: null });
  const initialRoot = useRef(position.repositoryRoot).current;
  const ref = useRef<HtmlFrameHandle>(null);
  const [session, connected] = useState("");
  const [error, fail] = useState("");
  const command = useRpc(send);
  const layout = useWorkspaceLayout(workspaceId);
  const dispatch = async (message: unknown) => {
    const result = await command({ session, message });
    if (result === true) return;
    if ("path" in result) layout.open({ panelId: "paseo/file", params: { path: result.path } });
    else layout.open({ panelId: "document", params: { token: result.token } });
  };
  const html = useMemo(() => documentFor(theme), [theme]);
  const stream = useSubscription(graph, { workspaceId, initialRoot }, event => {
    if (event.kind === "connected") connected(event.session);
    else {
      const value = event.value;
      if (value && typeof value === "object" && "type" in value && value.type === "state") {
        ref.current?.postMessage({ ...value, position });
      } else ref.current?.postMessage(value);
    }
  });
  const problem = stream.status === "error" ? stream.error.message
    : stream.status === "closed" ? "Connection closed. Reopen the workspace." : error;
  return <>
    {!!problem && <Text selectable style={{ color: theme.colors.statusDanger, padding: 14 }}>{problem}</Text>}
    {!session && !problem && <Text style={{ color: theme.colors.foregroundMuted, padding: 14 }}>Finding Git repositories…</Text>}
    {!!session && <HtmlFrame key={session} ref={ref} fill html={html}
      onError={e => fail(e.message)}
      onMessage={message => {
        const parsed = location.safeParse(message);
        if (parsed.success) save(parsed.data);
        else void dispatch(message).catch(e => fail(String(e)));
      }} />}
  </>;
}
