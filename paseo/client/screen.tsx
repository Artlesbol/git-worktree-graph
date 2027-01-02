import { useRpc, useSubscription, useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import type { PluginScreenProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { HtmlFrame, type HtmlFrameHandle } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { graph, send } from "../shared/graph";
import { documentFor } from "./theme";
import { lastWorkspace } from "./web";

type Theme = PluginScreenProps["theme"];
type RowProps = { item: WorkspaceRef; theme: Theme; select(id: string): void };

function WorkspaceRow({ item, theme: { colors: c }, select }: RowProps) {
  const workspace = useWorkspace(item);
  if (!workspace) return null;
  return (
    <Pressable accessibilityRole="button" onPress={() => select(item.id)}
      style={({ pressed }) => ({ backgroundColor: pressed ? c.surface2 : c.surface1,
        borderRadius: 9, padding: 13, marginBottom: 6, gap: 4 })}>
      <Text style={{ color: c.foreground, fontWeight: "600" }}>
        {workspace.title || workspace.name}
        {workspace.branch && <Text style={{ color: c.accent }}>   {workspace.branch}</Text>}
      </Text>
      <Text numberOfLines={1} ellipsizeMode="middle" style={{ color: c.foregroundMuted, fontSize: 12 }}>
        {workspace.directory}
      </Text>
    </Pressable>
  );
}

function Picker({ theme, host, select }: Pick<PluginScreenProps, "theme" | "host"> & Pick<RowProps, "select">) {
  const c = theme.colors;
  const [query, search] = useState("");
  const term = query.trim().toLowerCase();
  const groups = useWorkspaces({
    hosts: [host.id],
    where: w => [w.title, w.name, w.directory, w.branch, w.projectDisplayName]
      .some(value => value?.toLowerCase().includes(term)),
    orderBy: "name",
    groupBy: w => ({ key: w.projectId ?? "other", title: w.projectDisplayName ?? "Other workspaces" }),
  });
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{
      width: "100%", maxWidth: 780, alignSelf: "center", padding: 22,
    }}>
      <Text style={{ color: c.foreground, fontSize: 21, fontWeight: "600" }}>Choose a workspace</Text>
      <TextInput accessibilityLabel="Search workspaces" value={query} onChangeText={search}
        placeholder="Search projects, branches or paths" placeholderTextColor={c.foregroundMuted}
        style={{ color: c.foreground, borderColor: c.border, borderWidth: 1, borderRadius: 8,
          backgroundColor: c.surface1, padding: 11, marginVertical: 16 }} />
      {!groups.length && <Text style={{ color: c.foregroundMuted }}>
        {term ? "No matching workspaces" : "No workspaces available on " + host.label}
      </Text>}
      {groups.map(group => <View key={group.key}>
        <Text style={{ color: c.foregroundMuted, fontWeight: "600", marginVertical: 9 }}>{group.title}</Text>
        {group.items.map(item => <WorkspaceRow key={item.key} {...{ item, theme, select }} />)}
      </View>)}
    </ScrollView>
  );
}

function Graph({ workspaceId, theme }: { workspaceId: string; theme: Theme }) {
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

export function GraphScreen({ theme, host }: PluginScreenProps) {
  const [id, setId] = useState(() => lastWorkspace(host.id));
  const refs = useWorkspaces({ hosts: [host.id], where: w => w.id === id });
  const workspace = useWorkspace(refs[0] ?? "");
  const c = theme.colors;
  return (
    <View style={{ flex: 1, backgroundColor: c.surface0 }}>
      {workspace ? <>
        <Pressable accessibilityRole="button" accessibilityLabel="Switch workspace" onPress={() => setId(null)}
          style={{ padding: 12, flexDirection: "row", gap: 10, alignItems: "center", backgroundColor: c.surface1 }}>
          <Text style={{ color: c.foregroundMuted }}>Workspace</Text>
          <Text numberOfLines={1} style={{ color: c.foreground, fontWeight: "600", flexShrink: 1 }}>
            {workspace.title || workspace.name}
          </Text>
          <Text style={{ color: c.accent }}>Switch ▾</Text>
        </Pressable>
        <Graph key={workspace.ref.key} workspaceId={workspace.id} theme={theme} />
      </> : <Picker theme={theme} host={host} select={value => {
        lastWorkspace(host.id, value);
        setId(value);
      }} />}
    </View>
  );
}
