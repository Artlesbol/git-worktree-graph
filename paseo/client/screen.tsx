import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { HtmlFrame, type HtmlFrameHandle } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { graph, send } from "../shared/graph";
import { documentFor } from "./theme";

export function GraphPanel({ workspaceId, theme }: PluginWorkspacePanelProps) {
  return <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
    <Graph key={workspaceId} workspaceId={workspaceId} theme={theme} />
  </View>;
}

function Graph({ workspaceId, theme }: { workspaceId: string; theme: PluginWorkspacePanelProps["theme"] }) {
  const ref = useRef<HtmlFrameHandle>(null);
  const [session, connected] = useState("");
  const [error, fail] = useState("");
  const command = useRpc(send);
  const html = useMemo(() => documentFor(theme), [theme]);
  const stream = useSubscription(graph, { workspaceId }, event => {
    if (event.kind === "connected") connected(event.session);
    else ref.current?.postMessage(event.value);
  });
  const problem = stream.status === "error" ? stream.error.message
    : stream.status === "closed" ? "Connection closed. Reopen the workspace." : error;
  return <>
    {!!problem && <Text selectable style={{ color: theme.colors.statusDanger, padding: 14 }}>{problem}</Text>}
    {!session && !problem && <Text style={{ color: theme.colors.foregroundMuted, padding: 14 }}>Finding Git repositories…</Text>}
    {!!session && <HtmlFrame key={session} ref={ref} fill html={html}
      onError={e => fail(e.message)}
      onMessage={message => void command({ session, message }).catch(e => fail(String(e)))} />}
  </>;
}
